import type { User } from './auth'
import { run } from './ai'
import { HttpError, json, readText } from './http'
import { readSettings, type Settings } from './settings'

const whole = (v: unknown, max: number) => { const n = Number(v); if (!Number.isInteger(n) || n < 0 || n > max) throw new HttpError(400, 'request'); return n }

/** The admin panel. It shows amounts, never the content of other people's courses. */
export async function admin(req: Request, env: Env, user: User, [what]: string[]): Promise<Response> {
  if (!user.owner) throw new HttpError(403, 'owner')
  const now = Date.now()
  if (req.method === 'GET' && !what) {
    const day = new Date(now).toISOString().slice(0, 10), month = now - 30 * 86_400_000
    const [users, models, errors, rest, total] = await env.DB.batch([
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
    ])
    return json({ settings: await readSettings(env), users: users.results, models: models.results, errors: errors.results, rest: rest.results, bytes: (total.results[0] as { bytes: number }).bytes, keys: { gemini: !!env.GEMINI_API_KEY, openrouter: !!env.OPENROUTER_API_KEY } })
  }
  if (req.method === 'GET' && what === 'models') {
    // What the two providers offer to these keys right now.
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
    return json({ models: out, openrouterToday: quota })
  }
  if (req.method !== 'POST') throw new HttpError(405, 'method')
  let b: Record<string, unknown>
  try { b = JSON.parse(await readText(req, 20_000)) as Record<string, unknown> } catch { throw new HttpError(400, 'request') }
  if (what === 'settings') {
    const list = (v: unknown) => { if (!Array.isArray(v) || !v.length || v.length > 12 || v.some(m => typeof m !== 'string' || !/^(gemini|openrouter):[\w.\-/:]{1,120}$/.test(m))) throw new HttpError(400, 'models'); return [...new Set(v as string[])] }
    const s: Settings = { check: list(b.check), write: list(b.write), checksPerDay: whole(b.checksPerDay, 5000), writesPerDay: whole(b.writesPerDay, 5000), storageMb: whole(b.storageMb, 9000), courses: whole(b.courses, 1000) }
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
    if (!/^(gemini|openrouter):[\w.\-/:]{1,120}$/.test(id)) throw new HttpError(400, 'models')
    try {
      const r = await run(env, id, [{ text: 'Answer with the single word: ready' }], false, 45_000)
      await env.DB.prepare('DELETE FROM ai_rest WHERE model = ?').bind(id).run()
      return json({ ok: true, ms: Date.now() - t0, model: r.model })
    } catch (e) { return json({ ok: false, note: e instanceof Error ? e.message : String(e) }) }
  }
  throw new HttpError(404, 'notfound')
}
