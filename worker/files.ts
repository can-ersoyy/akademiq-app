import type { User } from './auth'
import { HttpError, json } from './http'
import { ALL_BYTES, limitsOf } from './limits'

const PART = 25 * 1024 * 1024

export async function files(req: Request, env: Env, user: User, [sha, part]: string[]): Promise<Response> {
  if (!env.FILES) throw new HttpError(503, 'nofiles')
  if (!/^[0-9a-f]{64}$/.test(sha ?? '')) throw new HttpError(400, 'request')
  if (req.method === 'DELETE') {
    const { results } = await env.DB.prepare('DELETE FROM files WHERE user_id = ? AND sha = ? RETURNING part').bind(user.id, sha).all<{ part: number }>()
    if (results.length) await env.FILES.delete(results.map(r => `${user.id}/${sha}/${r.part}`))
    return json({})
  }
  if (!/^\d{1,2}$/.test(part ?? '')) throw new HttpError(400, 'request')
  const key = `${user.id}/${sha}/${Number(part)}`
  if (req.method === 'GET') {
    const o = await env.FILES.get(key)
    if (!o) throw new HttpError(404, 'nofile')
    return new Response(o.body, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Length': String(o.size), 'Cache-Control': 'private, no-store' } })
  }
  if (req.method !== 'PUT') throw new HttpError(405, 'method')
  // An empty file, such as an `__init__.py` in a zip, is a file too. It has no body, but says its length of 0.
  const length = req.headers.get('Content-Length'), size = Number(length)
  if (length === null || !Number.isSafeInteger(size) || size < 0 || size > PART || (size > 0 && !req.body)) throw new HttpError(413, 'size')
  // Reserve the space first, in one statement, so parallel uploads cannot slip past the limit.
  const own = (await limitsOf(env, user.id)).bytes
  const ok = await env.DB.prepare(`INSERT INTO files (user_id, sha, part, size)
      SELECT ?1, ?2, ?3, ?4 WHERE (SELECT coalesce(sum(size), 0) FROM files) + ?4 <= ?5 AND (SELECT coalesce(sum(size), 0) FROM files WHERE user_id = ?1 AND NOT (sha = ?2 AND part = ?3)) + ?4 <= ?6
      ON CONFLICT DO UPDATE SET size = excluded.size RETURNING size`).bind(user.id, sha, Number(part), size, ALL_BYTES, own).first()
  if (!ok) throw new HttpError(507, 'full')
  try { await env.FILES.put(key, req.body ?? new Uint8Array()) } catch (e) {
    // What an earlier upload stored is still there and still takes room, so it stays counted.
    const there = await env.FILES.head(key).catch(() => null)
    await (there ? env.DB.prepare('UPDATE files SET size = ?4 WHERE user_id = ?1 AND sha = ?2 AND part = ?3').bind(user.id, sha, Number(part), there.size)
      : env.DB.prepare('DELETE FROM files WHERE user_id = ? AND sha = ? AND part = ?').bind(user.id, sha, Number(part))).run()
    throw e
  }
  return json({})
}
