import { readSettings, learnedCaps } from './settings'

/** R2 is free up to 10 GB. Stopping before that means it can never cost anything. */
export const ALL_BYTES = 9 * 1024 ** 3
export interface Limits { courses: number; bytes: number }
export interface Providers { openrouter: { used: number; limit: number; remaining: number } | null; gemini: { model: string; used: number; cap?: number }[] }

/** What the keys of the server have left. OpenRouter says so itself; Gemini does not, so what this server asked for today is counted, in the days of the west coast of America, where the daily limits of Gemini turn over. A cap that the model itself named when it ran out is exact; one copied from AI Studio is a promise of the owner. */
export async function providerUsage(env: Env, now: number): Promise<Providers> {
  const free = await freeOfOpenrouter(env, now)
  const pt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }), today = pt.format(now), gemini = new Map<string, number>()
  if (env.GEMINI_API_KEY) {
    const logs = await env.DB.prepare('SELECT at, model FROM ai_log WHERE ok = 1 AND at > ?').bind(now - 33 * 3600_000).all<{ at: number; model: string }>()
    for (const l of logs.results) if (l.model.startsWith('gemini:') && pt.format(l.at) === today) gemini.set(l.model, (gemini.get(l.model) ?? 0) + 1)
  }
  const [set, learned] = await Promise.all([readSettings(env), learnedCaps(env)])
  const names = [...new Set([...gemini.keys(), ...Object.keys(set.gemini ?? {}), ...Object.keys(learned)])]
  return { openrouter: free, gemini: names.map(model => { const cap = set.gemini?.[model] ?? learned[model]; return { model, used: gemini.get(model) ?? 0, ...(cap ? { cap, exact: !set.gemini?.[model] } : {}) } }) }
}

/** The budget for free models that OpenRouter gives to this key, kept for a minute, so that it is not asked on every page. */
let orCache: { at: number; free: Providers['openrouter'] } | null = null
async function freeOfOpenrouter(env: Env, now: number): Promise<Providers['openrouter']> {
  if (!env.OPENROUTER_API_KEY) return null
  if (orCache && now - orCache.at < 60_000) return orCache.free
  const r = await fetch('https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${env.OPENROUTER_API_KEY}` }, signal: AbortSignal.timeout(15_000) }).catch(() => null)
  const body = r?.ok ? await r.json<{ data?: { free_model_daily_requests?: { used?: number; limit?: number; remaining?: number } } }>().catch(() => undefined) : undefined
  const f = body?.data?.free_model_daily_requests
  const out = f && Number.isFinite(f.used) && Number.isFinite(f.limit) ? { used: f.used!, limit: f.limit!, remaining: Number.isFinite(f.remaining) ? f.remaining! : Math.max(0, f.limit! - f.used!) } : null
  orCache = { at: now, free: out }
  return out
}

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
