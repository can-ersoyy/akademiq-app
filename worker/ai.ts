import type { User } from './auth'
import { HttpError, json, readBytes } from './http'
import { prompt, type Ask, type Mode } from './prompts'
import { readSettings } from './settings'

/*
 * The body is one line of JSON, followed by one base64 JPEG per line. The images are passed on as bytes
 * and never decoded, which keeps requests within the computing time of the free Workers plan.
 */
const MODES: Mode[] = ['check', 'hint', 'solve', 'plan', 'sort', 'lesson', 'typeset', 'outline', 'practice', 'split', 'explain', 'extras', 'draw', 'translate', 'chat']
const WRITING = new Set<Mode>(['plan', 'sort', 'lesson', 'typeset', 'outline', 'practice', 'split', 'extras', 'translate'])
type Part = { text: string } | { image: Uint8Array }
interface Answer { text: string; model: string; cut: boolean; tin: number; tout: number }
class Failed extends Error { constructor(message: string, public rest = 0) { super(message) } }

/** How long a model should rest after "too many requests". */
export function restAfter(body: string, now = Date.now()): number {
  if (/PerDay|per day|free-models-per-day/i.test(body)) {
    // Daily limits of Gemini reset at midnight Pacific time, those of OpenRouter at midnight UTC.
    const d = new Date(now), hour = /free-models-per-day/i.test(body) ? 0 : 8
    const next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), hour, 5)
    return next > now ? next : next + 86_400_000
  }
  const s = /"retryDelay":\s*"(\d+)/.exec(body)
  return now + Math.min(600, Math.max(20, Number(s?.[1] ?? 60) + 2)) * 1000
}

const jpeg = (p: Part[], text: (t: string) => string, open: string, close: string) => new Blob(p.flatMap((x, i): (string | Uint8Array)[] => [i ? ',' : '', ...('text' in x ? [text(x.text)] : [open, x.image, close])]))

async function send(url: string, headers: Record<string, string>, body: Blob, wait: number): Promise<string> {
  let res: Response
  try { res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body, signal: AbortSignal.timeout(wait) }) } catch (e) { throw new Failed(e instanceof Error && e.name === 'TimeoutError' ? `no answer within ${wait / 1000} s` : 'connection failed') }
  const text = await res.text()
  if (!res.ok) {
    const why = /"message":\s*"((?:[^"\\]|\\.)*)"/.exec(text)?.[1].replace(/\\n/g, ' ') ?? text
    throw new Failed(`${res.status}: ${why.slice(0, 300)}`, res.status === 429 ? restAfter(text) : res.status === 503 ? Date.now() + 60_000 : 0)
  }
  return text
}

export async function run(env: Env, id: string, p: Part[], asJson: boolean, wait: number): Promise<Answer> {
  const at = id.indexOf(':'), provider = id.slice(0, at), model = id.slice(at + 1)
  if (provider === 'gemini') {
    if (!env.GEMINI_API_KEY) throw new Failed('no Gemini key set')
    const parts = jpeg(p, t => JSON.stringify({ text: t }), '{"inlineData":{"mimeType":"image/jpeg","data":"', '"}}')
    const body = new Blob(['{"contents":[{"role":"user","parts":[', parts, `]}],"generationConfig":${asJson ? '{"responseMimeType":"application/json"}' : '{}'}}`])
    const d = JSON.parse(await send(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, { 'x-goog-api-key': env.GEMINI_API_KEY }, body, wait)) as { candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[]; usageMetadata?: Record<string, number> }
    const c = d.candidates?.[0], text = (c?.content?.parts ?? []).filter(x => !x.thought).map(x => x.text ?? '').join('')
    if (!text) throw new Failed(`empty answer${c?.finishReason ? ` (${c.finishReason})` : ''}`)
    return { text, model, cut: c?.finishReason === 'MAX_TOKENS', tin: d.usageMetadata?.promptTokenCount ?? 0, tout: (d.usageMetadata?.candidatesTokenCount ?? 0) + (d.usageMetadata?.thoughtsTokenCount ?? 0) }
  }
  if (provider !== 'openrouter') throw new Failed('unknown provider')
  if (!env.OPENROUTER_API_KEY) throw new Failed('no OpenRouter key set')
  const parts = jpeg(p, t => JSON.stringify({ type: 'text', text: t }), '{"type":"image_url","image_url":{"url":"data:image/jpeg;base64,', '"}}')
  const d = JSON.parse(await send('https://openrouter.ai/api/v1/chat/completions', { Authorization: `Bearer ${env.OPENROUTER_API_KEY}`, 'X-Title': 'akademiq' }, new Blob([`{"model":${JSON.stringify(model)},"messages":[{"role":"user","content":[`, parts, ']}]}']), wait)) as { model?: string; error?: { message?: string }; choices?: { finish_reason?: string; message?: { content?: string } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } }
  const text = d.choices?.[0]?.message?.content
  if (!text) throw new Failed(d.error?.message ?? 'empty answer')
  return { text, model: d.model ?? model, cut: d.choices?.[0]?.finish_reason === 'length', tin: d.usage?.prompt_tokens ?? 0, tout: d.usage?.completion_tokens ?? 0 }
}

/** Models often leave LaTeX backslashes unescaped in JSON, so repair those before giving up. */
export function readJson(text: string): Record<string, unknown> {
  const body = text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)
  // "\frac" and "\theta" are valid JSON escapes by accident: protect LaTeX commands before parsing.
  const fixed = body.replace(/\\\\|\\(?=(?:[bfnrt][a-zA-Z]{2,}))|\\(?!["\\/bfnrtu])/g, m => (m === '\\\\' ? m : '\\\\'))
  try { return JSON.parse(fixed) as Record<string, unknown> } catch { return JSON.parse(body) as Record<string, unknown> }
}

export function clean(text: string, max = 5) {
  const raw = readJson(text)
  const str = (v: unknown) => (typeof v === 'string' ? v : '').slice(0, 3000)
  const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
  const score = typeof raw.score === 'number' || typeof raw.score === 'string' ? Number(raw.score) : NaN
  if (!Number.isFinite(score)) throw new Failed('no score in the answer')
  return {
    score: Math.round(Math.min(max, Math.max(0, score)) * 2) / 2, summary: str(raw.summary),
    good: arr(raw.good).map(str).filter(Boolean).slice(0, 6),
    wrong: arr(raw.wrong).map(w => { const o = (w ?? {}) as { what?: unknown; fix?: unknown }; return { what: str(o.what), fix: str(o.fix) } }).filter(w => w.what).slice(0, 12),
  }
}

/** Splits the body into its first line and the images, without copying them. */
function open(body: Uint8Array): { head: string; images: Uint8Array[] } {
  const images: Uint8Array[] = []
  let at = body.indexOf(10)
  const head = new TextDecoder().decode(at < 0 ? body : body.subarray(0, at))
  while (at >= 0) { const next = body.indexOf(10, at + 1); images.push(body.subarray(at + 1, next < 0 ? undefined : next)); at = next }
  return { head, images }
}

export async function ai(req: Request, env: Env, user: User, ctx: ExecutionContext): Promise<Response> {
  if (req.method !== 'POST') throw new HttpError(405, 'method')
  const { head, images } = open(await readBytes(req, 20_000_000))
  let a: Ask & { problem?: number; solution?: number; work?: number }
  try { a = JSON.parse(head) as typeof a } catch { throw new HttpError(400, 'request') }
  if (!a.labels && Number.isInteger(a.problem)) {
    // Apps installed before version 2 send counts instead of labels.
    const names = (n: number | undefined, name: string) => Array.from({ length: Math.min(30, n ?? 0) }, () => name)
    a.labels = [...names(a.problem, 'PROBLEM STATEMENT'), ...names(a.solution, 'OFFICIAL SOLUTION'), ...names(a.work, "STUDENT'S WORK (check this)")]
    a.hasSolution = !!a.solution
  }
  if (!MODES.includes(a.mode) || typeof a.title !== 'string' || !Array.isArray(a.labels) || a.labels.length !== images.length || images.length > 64 || images.some(i => i.includes(34) || i.includes(92))) throw new HttpError(400, 'request')
  if (a.exam && !(Number(a.points) > 0 && Number(a.points) <= 1000)) throw new HttpError(400, 'request')
  if (a.mode === 'chat' && (typeof a.question !== 'string' || !a.question.trim())) throw new HttpError(400, 'request')
  if (a.mode === 'check' && !a.labels.some(l => /WORK/.test(l))) throw new HttpError(400, 'empty')
  if (!env.GEMINI_API_KEY && !env.OPENROUTER_API_KEY) throw new HttpError(503, 'nokey')

  const now = Date.now(), writing = WRITING.has(a.mode)
  const [set, limits, resting] = await Promise.all([
    readSettings(env),
    env.DB.prepare('SELECT owner, checks_limit c, writes_limit w FROM users WHERE id = ?').bind(user.id).first<{ owner: number; c: number | null; w: number | null }>(),
    env.DB.prepare('SELECT model, until FROM ai_rest WHERE until > ?').bind(now).all<{ model: string; until: number }>(),
  ])
  const models = writing ? set.write : set.check
  const rest = new Map(resting.results.map(r => [r.model, r.until]))
  const ready = models.filter(m => !rest.has(m))
  if (!ready.length) return json({ error: 'busy', retryAt: Math.min(...models.map(m => rest.get(m) ?? now + 60_000)) }, 503)

  const column = writing ? 'writes' : 'used'
  const used = await env.DB.prepare(`INSERT INTO ai_usage (user_id, day, used, writes) VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO UPDATE SET ${column} = ${column} + 1 RETURNING ${column} n`).bind(user.id, new Date(now).toISOString().slice(0, 10), writing ? 0 : 1, writing ? 1 : 0).first<{ n: number }>()
  const most = (writing ? limits?.w : limits?.c) ?? (limits?.owner ? Infinity : writing ? set.writesPerDay : set.checksPerDay)
  if ((used?.n ?? 0) > most) return json({ error: 'daily', retryAt: Date.parse(new Date(now + 86_400_000).toISOString().slice(0, 10)) + 60_000 }, 429)

  const p: Part[] = [{ text: prompt(a) }, { text: `Title: ${a.title.slice(0, 300)}${a.points ? ` (${a.points} points in the original)` : ''}` }]
  if (a.context) p.push({ text: `MATERIAL:\n"""\n${String(a.context).slice(0, writing ? 160_000 : a.mode === 'chat' ? 90_000 : 20_000)}\n"""` })
  if (a.mode === 'hint' && Array.isArray(a.earlier) && a.earlier.length) p.push({ text: `MATERIAL: hints the student already has, oldest first:\n${a.earlier.slice(-6).map((h, i) => `${i + 1}. ${String(h).slice(0, 800)}`).join('\n')}` })
  images.forEach((image, i) => p.push({ text: `IMAGE ${i + 1}: ${String(a.labels[i]).slice(0, 80)}` }, { image }))
  if (a.mode === 'chat') p.push({ text: `THE QUESTION OF THE STUDENT, answer this:\n${String(a.question ?? '').slice(0, 5000)}` })

  const work = async (): Promise<object> => {
    const until = Date.now() + (writing ? 420_000 : 150_000), log: D1PreparedStatement[] = []
    const note = (m: string, ok: boolean, text: string, t0: number, r?: Answer) => log.push(env.DB.prepare('INSERT INTO ai_log (at, user_id, mode, model, ok, note, tokens_in, tokens_out, ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(Date.now(), user.id, a.mode, m, ok ? 1 : 0, text.slice(0, 400), r?.tin ?? 0, r?.tout ?? 0, Date.now() - t0))
    let answer: object | null = null, retryAt = 0, refused = false
    for (const m of ready) {
      if (Date.now() > until) break
      const t0 = Date.now()
      try {
        const r = await run(env, m, p, a.mode === 'check', writing ? 240_000 : 80_000)
        answer = a.mode === 'check' ? { ...clean(r.text, a.exam ? Number(a.points) : 5), model: r.model } : { text: r.text.slice(0, 400_000), model: r.model, cut: r.cut }
        note(m, true, r.cut ? 'answer was cut off' : '', t0, r)
        break
      } catch (e) {
        note(m, false, e instanceof Error ? e.message : String(e), t0)
        // A model that will not or cannot do this will not do it a minute later either.
        if (e instanceof Failed && /RECITATION|SAFETY|PROHIBITED|BLOCKLIST|^4(?!29|08)\d\d/.test(e.message)) refused = true
        if (e instanceof Failed && e.rest) { retryAt = retryAt ? Math.min(retryAt, e.rest) : e.rest; log.push(env.DB.prepare('INSERT OR REPLACE INTO ai_rest (model, until, note) VALUES (?, ?, ?)').bind(m, e.rest, e.message.slice(0, 300))) }
      }
    }
    log.push(env.DB.prepare('DELETE FROM ai_log WHERE at < ?').bind(now - 31 * 86_400_000))
    await env.DB.batch(log)
    return answer ?? (refused ? { error: 'refused' } : null) ?? { error: 'busy', retryAt: retryAt || Date.now() + 60_000 }
  }

  if (!a.v) { const r = await work() as { error?: string }; return json(r, r.error ? 502 : 200) }
  // Long answers: send a space now and then, so that no connection on the way gives up waiting.
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
  const out = writable.getWriter(), enc = new TextEncoder()
  const beat = setInterval(() => { out.write(enc.encode(' ')).catch(() => {}) }, 8000)
  ctx.waitUntil(work().catch(e => { console.error(JSON.stringify({ event: 'ai', error: String(e) })); return { error: 'server' } }).then(async r => { clearInterval(beat); await out.write(enc.encode(JSON.stringify(r))); await out.close() }).catch(() => clearInterval(beat)))
  return new Response(readable, { headers: { 'Content-Type': 'application/json', 'X-AI-Used': `${writing ? 'writes' : 'checks'};${used?.n ?? 0};${most === Infinity ? '' : most}` } })
}
