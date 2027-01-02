import type { User } from './auth'
import { HttpError, json, readText } from './http'
import { tooManyCourses } from './limits'

const MAX_BATCH = 1_900_000 // a D1 value can be 2 MB at most
interface Row { kind: string; id: string; rev: number; data: string }

/** Joins stored JSON as text, which spares the Worker from parsing it. */
const rows = (list: Row[], extra = '') => list.map(r => `{"kind":${JSON.stringify(r.kind)},"id":${JSON.stringify(r.id)},"rev":${r.rev}${extra},"data":${r.data}}`)
const raw = (parts: string[]) => new Response(`[${parts.join(',')}]`, { headers: { 'Content-Type': 'application/json' } })

export async function records(req: Request, env: Env, user: User, url: URL): Promise<Response> {
  if (req.method === 'GET') {
    const since = Number(url.searchParams.get('since') ?? 0)
    if (!Number.isSafeInteger(since)) throw new HttpError(400, 'request')
    // About 1 MB per answer, but always at least one record.
    const { results } = await env.DB.prepare(`SELECT kind, id, rev, data FROM (
        SELECT kind, id, rev, data, sum(length(data)) OVER (ORDER BY rev) - length(data) AS before
        FROM (SELECT kind, id, rev, data FROM records WHERE user_id = ?1 AND rev > ?2 ORDER BY rev LIMIT 200)
      ) WHERE before < 1000000 ORDER BY rev`).bind(user.id, since).all<Row>()
    return raw(rows(results))
  }
  if (req.method !== 'POST') throw new HttpError(405, 'method')
  const batch = await readText(req, MAX_BATCH)
  if (!batch.startsWith('[')) throw new HttpError(400, 'request')
  if (await tooManyCourses(env, user.id, batch)) throw new HttpError(403, 'courses')
  try {
    // One transaction: reserve revisions, write what is up to date, return what is not.
    const [, saved, stale] = await env.DB.batch<Row>([
      env.DB.prepare('UPDATE users SET rev = rev + json_array_length(?2) WHERE id = ?1').bind(user.id, batch),
      env.DB.prepare(`INSERT INTO records (user_id, kind, id, data, rev, base)
        SELECT ?1, j.value ->> '$.kind', j.value ->> '$.id', j.value -> '$.data', (SELECT rev FROM users WHERE id = ?1) - j.key, coalesce(j.value ->> '$.base', 0)
        FROM json_each(?2) j WHERE true
        ON CONFLICT (user_id, kind, id) DO UPDATE SET data = excluded.data, rev = excluded.rev, base = excluded.base WHERE records.rev = excluded.base
        RETURNING kind, id, rev`).bind(user.id, batch),
      // CROSS JOIN makes SQLite look up each sent record by its key, instead of reading all of the user's records.
      env.DB.prepare(`SELECT r.kind, r.id, r.rev, r.data FROM json_each(?2) j
        CROSS JOIN records r ON r.user_id = ?1 AND r.kind = j.value ->> '$.kind' AND r.id = j.value ->> '$.id'
        WHERE r.rev <= (SELECT rev FROM users WHERE id = ?1) - json_array_length(?2)`).bind(user.id, batch),
    ])
    return raw([...saved.results.map(r => JSON.stringify(r)), ...rows(stale.results, ',"conflict":true')])
  } catch (e) {
    const m = e instanceof Error ? e.message : ''
    if (/constraint|malformed|json/i.test(m)) return json({ error: 'request' }, 400)
    throw e
  }
}
