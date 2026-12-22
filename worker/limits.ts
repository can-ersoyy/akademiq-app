import { readSettings } from './settings'

/** R2 is free up to 10 GB. Stopping before that means it can never cost anything. */
export const ALL_BYTES = 9 * 1024 ** 3
export interface Limits { courses: number; bytes: number }

/** Own limits of the account first, then the general ones. The owner has no general limits. */
export async function limitsOf(env: Env, userId: string): Promise<Limits> {
  const [u, s] = await Promise.all([env.DB.prepare('SELECT owner, courses_limit c, storage_mb m FROM users WHERE id = ?').bind(userId).first<{ owner: number; c: number | null; m: number | null }>(), readSettings(env)])
  return { courses: u?.c ?? (u?.owner ? 1000 : s.courses), bytes: (u?.m ?? (u?.owner ? 9216 : s.storageMb)) * 1024 ** 2 }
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
