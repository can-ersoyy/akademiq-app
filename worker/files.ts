import type { User } from './auth'
import { HttpError, json } from './http'
import { readSettings } from './settings'

const PART = 25 * 1024 * 1024
/** R2 is free up to 10 GB. Stopping before that means it can never cost anything. */
const ALL = 9 * 1024 ** 3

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
  const size = Number(req.headers.get('Content-Length'))
  if (!req.body || !Number.isSafeInteger(size) || size <= 0 || size > PART) throw new HttpError(413, 'size')
  // Reserve the space first, in one statement, so parallel uploads cannot slip past the limit.
  const own = (await env.DB.prepare('SELECT storage_mb FROM users WHERE id = ?').bind(user.id).first<{ storage_mb: number | null }>())?.storage_mb ?? (await readSettings(env)).storageMb
  const ok = await env.DB.prepare(`INSERT INTO files (user_id, sha, part, size)
      SELECT ?1, ?2, ?3, ?4 WHERE (SELECT coalesce(sum(size), 0) FROM files) + ?4 <= ?5 AND (SELECT coalesce(sum(size), 0) FROM files WHERE user_id = ?1) + ?4 <= ?6
      ON CONFLICT DO UPDATE SET size = excluded.size RETURNING size`).bind(user.id, sha, Number(part), size, ALL, own * 1024 ** 2).first()
  if (!ok) throw new HttpError(507, 'full')
  try { await env.FILES.put(key, req.body) } catch (e) {
    await env.DB.prepare('DELETE FROM files WHERE user_id = ? AND sha = ? AND part = ?').bind(user.id, sha, Number(part)).run()
    throw e
  }
  return json({})
}
