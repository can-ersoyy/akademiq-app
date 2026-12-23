import type { User } from './auth'
import { MODES, run } from './ai'
import { HttpError, json, readText } from './http'
import { LEVELS, readSettings, type Level, type Settings } from './settings'
import type { Mode } from './prompts'

const MODEL = /^(?:(?:gemini|openrouter):[\w.\-/:]{1,120}|workersai:[@\w.\-/]{1,120})$/
const whole = (v: unknown, max: number) => { const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > max) throw new HttpError(400, 'request'); return n }

/** The admin panel. It shows amounts, never the content of other people's courses. */
export async function admin(req: Request, env: Env, user: User, [what]: string[]): Promise<Response> {
  if (!user.owner) throw new HttpError(403, 'owner')
  const now = Date.now()
  if (req.method === 'GET' && !what) {
    const day = new Date(now).toISOString().slice(0, 10), month = now - 30 * 86_400_000
    const [users, models, errors, rest, total, logs] = await env.DB.batch([
      env.DB.prepare(`SELECT u.id, u.email, u.owner, u.created, u.blocked, u.checks_limit, u.writes_limit, u.storage_mb, u.courses_limit,
        (SELECT max(used) FROM sessions s WHERE s.user_id = u.id) seen,
        (SELECT coalesce(sum(size), 0) FROM files f WHERE f.user_id = u.id) bytes,
        (SELECT count(*) FROM records r WHERE r.user_id = u.id AND r.kind = 'course' AND coalesce(r.data ->> '$.deleted', 0) = 0) courses,
        coalesce((SELECT used FROM ai_usage a WHERE a.user_id = u.id AND a.day = ?1), 0) checks_today,
        coalesce((SELECT writes FROM ai_usage a WHERE a.user_id = u.id AND a.day = ?1), 0) writes_today,
        (SELECT coalesce(sum(used + writes), 0) FROM ai_usage a WHERE a.user_id = u.id AND a.day >= ?2) month
        FROM users u ORDER BY u.created`).bind(day, new Date(month).toISOString().slice(0, 10)),
      env.DB.prepare('SELECT model, sum(ok) ok, sum(1 - ok) failed, sum(CASE WHEN at > ?1 THEN ok ELSE 0 END) ok_day, sum(CASE WHEN at > ?1 THEN 1 - ok ELSE 0 END) failed_day, sum(tokens_in) tin, sum(tokens_out) tout, avg(CASE WHEN ok THEN ms END) ms FROM ai_log GROUP BY model').bind(now - 86_400_000),
      env.DB.prepare('SELECT at, model, mode, note FROM ai_log WHERE ok = 0 ORDER BY at DESC LIMIT 12'),
      env.DB.prepare('SELECT model, until, note FROM ai_rest WHERE until > ?').bind(now),
      env.DB.prepare('SELECT coalesce(sum(size), 0) bytes FROM files'),
      env.DB.prepare('SELECT at, model, ok FROM ai_log WHERE ok = 1 AND at > ?').bind(now - 33 * 3600_000),
    ])
    // What the keys of the server have left. OpenRouter says so itself; Gemini does not, so what this server asked for today is counted, in the days of the west coast of America, where the daily limits of Gemini turn over.
    const pt = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Los_Angeles' }), today = pt.format(now), gemini = new Map<string, number>()
    for (const l of logs.results as { at: number; model: string; ok: number }[]) if (l.model.startsWith('gemini:') && pt.format(l.at) === today) gemini.set(l.model, (gemini.get(l.model) ?? 0) + 1)
    let openrouter: { used: number; limit: number; remaining: number } | null = null
    if (env.OPENROUTER_API_KEY) {
      const r = await fetch('https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${env.OPENROUTER_API_KEY}` }, signal: AbortSignal.timeout(15_000) }).catch(() => null)
      const free = r?.ok ? await r.json<{ data?: { free_model_daily_requests?: { used?: number; limit?: number; remaining?: number } } }>().catch(() => undefined) : undefined
      const f = free?.data?.free_model_daily_requests
      if (f && Number.isFinite(f.used) && Number.isFinite(f.limit)) openrouter = { used: f.used!, limit: f.limit!, remaining: Number.isFinite(f.remaining) ? f.remaining! : Math.max(0, f.limit! - f.used!) }
    }
    return json({ settings: await readSettings(env), users: users.results, models: models.results, errors: errors.results, rest: rest.results, bytes: (total.results[0] as { bytes: number }).bytes, keys: { gemini: !!env.GEMINI_API_KEY, openrouter: !!env.OPENROUTER_API_KEY, workersai: !!env.AI }, providers: { openrouter, gemini: [...gemini].map(([model, used]) => ({ model, used })) } })
  }
  if (req.method === 'GET' && what === 'models') {
    // What the providers offer to these keys right now.
    const out: { id: string; name: string }[] = []
    let quota: unknown = null
    if (env.GEMINI_API_KEY) {
      const r = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { headers: { 'x-goog-api-key': env.GEMINI_API_KEY }, signal: AbortSignal.timeout(15_000) }).catch(() => null)
      if (r?.ok) for (const m of (await r.json<{ models?: { name: string; displayName?: string; supportedGenerationMethods?: string[] }[] }>()).models ?? []) if (m.supportedGenerationMethods?.includes('generateContent') && !/(tts|image|audio|live|embedding|robotics|computer|transcribe|veo|lyria)/i.test(m.name)) out.push({ id: 'gemini:' + m.name.replace(/^models\//, ''), name: m.displayName ?? m.name })
    }
    if (env.OPENROUTER_API_KEY) {
      const [r, k] = await Promise.all([fetch('https://openrouter.ai/api/v1/models', { signal: AbortSignal.timeout(15_000) }).catch(() => null), fetch('https://openrouter.ai/api/v1/key', { headers: { Authorization: `Bearer ${env.OPENROUTER_API_KEY}` }, signal: AbortSignal.timeout(15_000) }).catch(() => null)])
      out.push({ id: 'openrouter:openrouter/free', name: 'Any free model' })
      if (r?.ok) for (const m of (await r.json<{ data?: { id: string; name: string; architecture?: { input_modalities?: string[] } }[] }>()).data ?? []) if (m.id.endsWith(':free') && m.architecture?.input_modalities?.includes('image')) out.push({ id: 'openrouter:' + m.id, name: m.name })
      if (k?.ok) quota = (await k.json<{ data?: { free_model_daily_requests?: unknown } }>()).data?.free_model_daily_requests ?? null
    }
    // Chosen by hand, because most others cannot read pictures.
    if (env.AI) out.push({ id: 'workersai:gemma-4-26b-a4b-it', name: 'Gemma 4 26B' })
    return json({ models: out, openrouterToday: quota })
  }
  if (req.method !== 'POST') throw new HttpError(405, 'method')
  let b: Record<string, unknown>
  try { b = JSON.parse(await readText(req, 20_000)) as Record<string, unknown> } catch { throw new HttpError(400, 'request') }
  if (what === 'settings') {
    const list = (v: unknown) => { if (!Array.isArray(v) || !v.length || v.length > 12 || v.some(m => typeof m !== 'string' || !MODEL.test(m))) throw new HttpError(400, 'models'); return [...new Set(v as string[])] }
    // Both are optional. An admin page from before they existed does not send them, and must not delete them.
    const old = await readSettings(env), per = <T>(v: unknown, read: (x: unknown) => T): Partial<Record<Mode, T>> => { if (!v || typeof v !== 'object' || Array.isArray(v)) throw new HttpError(400, 'request'); return Object.fromEntries(Object.entries(v).map(([k, x]) => { if (!MODES.includes(k as Mode)) throw new HttpError(400, 'request'); return [k, read(x)] })) as Partial<Record<Mode, T>> }
    const routes = b.routes === undefined ? old.routes : per(b.routes, list), thinking = b.thinking === undefined ? old.thinking : per(b.thinking, x => { if (!LEVELS.includes(x as Level)) throw new HttpError(400, 'request'); return x as Level })
    // The caps of Gemini, copied from AI Studio by hand. They hold the count of this server, not a promise of Google.
    const caps = b.gemini === undefined ? old.gemini : Object.fromEntries(Object.entries(b.gemini as Record<string, unknown>).map(([k, v]) => { if (!MODEL.test(k)) throw new HttpError(400, 'models'); return [k, whole(v, 100000)] }))
    const s: Settings = { check: list(b.check), write: list(b.write), checksPerDay: whole(b.checksPerDay, 5000), writesPerDay: whole(b.writesPerDay, 5000), storageMb: whole(b.storageMb, 9000), courses: whole(b.courses, 1000), ...(routes && Object.keys(routes).length ? { routes } : {}), ...(thinking && Object.keys(thinking).length ? { thinking } : {}), ...(caps && Object.keys(caps).length ? { gemini: caps } : {}) }
    await env.DB.prepare("INSERT OR REPLACE INTO settings (key, value) VALUES ('ai', ?)").bind(JSON.stringify(s)).run()
    return json({ settings: s })
  }
  if (what === 'user') {
    const opt = (v: unknown, max: number) => (v === undefined || v === null || v === '' ? null : whole(v, max)), id = String(b.id)
    if (b.blocked && id === user.id) throw new HttpError(400, 'self')
    await env.DB.prepare('UPDATE users SET checks_limit = ?, writes_limit = ?, storage_mb = ?, courses_limit = ?, blocked = ? WHERE id = ?').bind(opt(b.checks_limit, 5000), opt(b.writes_limit, 5000), opt(b.storage_mb, 9000), opt(b.courses_limit, 1000), b.blocked ? 1 : 0, id).run()
    return json({})
  }
  if (what === 'test') {
    const id = String(b.model), t0 = Date.now()
    if (!MODEL.test(id)) throw new HttpError(400, 'models')
    try {
      const r = await run(env, id, [{ text: 'Answer with the single word: ready' }], false, 45_000)
      await env.DB.prepare('DELETE FROM ai_rest WHERE model IN (?1, ?1 || \'#write\')').bind(id).run()
      return json({ ok: true, ms: Date.now() - t0, model: r.model })
    } catch (e) { return json({ ok: false, note: e instanceof Error ? e.message : String(e) }) }
  }
  throw new HttpError(404, 'notfound')
}
