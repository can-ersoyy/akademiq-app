import { readSettings } from './settings'

/** R2 is free up to 10 GB. Stopping before that means it can never cost anything. */
export const ALL_BYTES = 9 * 1024 ** 3
export interface Limits { courses: number; bytes: number }

/** Own limits of the account first, then the general ones. The owner has no general limits. */
export async function limitsOf(env: Env, userId: string): Promise<Limits> {
  const [u, s] = await Promise.all([env.DB.prepare('SELECT owner, courses_limit c, storage_mb m FROM users WHERE id = ?').bind(userId).first<{ owner: number; c: number | null; m: number | null }>(), readSettings(env)])
  return { courses: u?.c ?? (u?.owner ? 1000 : s.courses), bytes: (u?.m ?? (u?.owner ? 9216 : s.storageMb)) * 1024 ** 2 }
}
/** Cloud AI requests of today. The owner has no general limit here either: null. */
export async function aiToday(env: Env, userId: string) {
  const [u, s, d] = await Promise.all([
    env.DB.prepare('SELECT owner, checks_limit c, writes_limit w FROM users WHERE id = ?').bind(userId).first<{ owner: number; c: number | null; w: number | null }>(), readSettings(env),
    env.DB.prepare('SELECT used, writes FROM ai_usage WHERE user_id = ? AND day = ?').bind(userId, new Date().toISOString().slice(0, 10)).first<{ used: number; writes: number }>()])
  return { checks: { used: d?.used ?? 0, limit: u?.c ?? (u?.owner ? null : s.checksPerDay) }, writes: { used: d?.writes ?? 0, limit: u?.w ?? (u?.owner ? null : s.writesPerDay) } }
}
export async function usageOf(env: Env, userId: string): Promise<Limits> {
  const [c, f] = await env.DB.batch<{ n: number }>([
    env.DB.prepare("SELECT count(*) n FROM records WHERE user_id = ? AND kind = 'course' AND coalesce(data ->> '$.deleted', 0) = 0").bind(userId),
    env.DB.prepare('SELECT coalesce(sum(size), 0) n FROM files WHERE user_id = ?').bind(userId),
  ])
  return { courses: c.results[0].n, bytes: f.results[0].n }
}
/** True if saving this batch would leave the account with more courses than allowed, and more than it has now. */
export async function tooManyCourses(env: Env, userId: string, batch: string): Promise<boolean> {
  if (!batch.includes('"kind":"course"')) return false
  const row = await env.DB.prepare(`WITH new AS (SELECT j.value ->> '$.id' id, coalesce(j.value ->> '$.data.deleted', 0) gone FROM json_each(?2) j WHERE j.value ->> '$.kind' = 'course'),
      old AS (SELECT id FROM records WHERE user_id = ?1 AND kind = 'course' AND coalesce(data ->> '$.deleted', 0) = 0)
    SELECT (SELECT count(*) FROM old) had, (SELECT count(*) FROM (SELECT id FROM old WHERE id NOT IN (SELECT id FROM new WHERE gone) UNION SELECT id FROM new WHERE NOT gone)) will`).bind(userId, batch).first<{ had: number; will: number }>()
  return !!row && row.will > row.had && row.will > (await limitsOf(env, userId)).courses
}
