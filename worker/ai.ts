import type { User } from './auth'
import { HttpError, json, readBytes, readText } from './http'
import { clean } from '../src/lib/answers'
import { hasCode, piecesOf, structured, WRITING, type Ask, type Mode } from './prompts'
import { readLoose } from './json'
import { shapeOf, wrapped, type Shape } from './shapes'
export { clean, readJson } from '../src/lib/answers'
export { WRITING } from './prompts'
import { readSettings, learnCap, type Level, type Settings } from './settings'

/*
 * The body is one line of JSON, followed by one base64 JPEG per line. The images are passed on as bytes
 * and never decoded, which keeps requests within the computing time of the free Workers plan.
 */
export const MODES: Mode[] = ['check', 'hint', 'solve', 'plan', 'sort', 'pages', 'lesson', 'typeset', 'outline', 'practice', 'quiz', 'steps', 'notebook', 'fingerprint', 'split', 'explain', 'simplify', 'rework', 'repair', 'extras', 'draw', 'adapt', 'translate', 'chat', 'watch']
type Part = { text: string } | { image: Uint8Array }
export interface Clip { id: string; from: number; to: number }
/** Only a checked id and whole seconds go into the address. */
export const goodClip = (v: unknown): v is Clip => { const c = v as Clip | undefined; return !!c && typeof c.id === 'string' && /^[\w-]{11}$/.test(c.id) && Number.isInteger(c.from) && Number.isInteger(c.to) && c.from >= 0 && c.to > c.from && c.to - c.from <= 1200 && c.to <= 6 * 3600 }
interface Answer { text: string; model: string; cut: boolean; /** Why it stopped, if it did not simply finish. */ why?: string; tin: number; tout: number }
/** no: this model will not or cannot do it. setup: a wrong key or a model that is gone. The others may work later. */
type Kind = 'no' | 'setup' | 'limit' | 'overload' | 'slow' | 'other'
class Failed extends Error { constructor(message: string, public kind: Kind = 'other', public rest = 0) { super(message) }
  /** The whole answer of the provider, when it refused: what it says about the quota. */
  raw?: string }
const HOUR = 3_600_000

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

/** How long an overloaded model rests: seconds at first, longer each time it happens again, never the same for all. */
export const overloadRest = (times: number, random = Math.random()) => Math.min(180, 6 * 2.5 ** (times - 1)) * (0.8 + 0.4 * random) * 1000
export function kindOf(status: number, body: string): Kind {
  if (status === 429) return 'limit'
  if (status === 503 || status === 529) return 'overload'
  if (status === 408 || status === 504 || status === 524) return 'slow'
  // A text model that gets pictures, or a filter, says so with the same codes as a wrong key.
  if ((status === 404 && /image input|support images?|vision/i.test(body)) || (status === 403 && /moderation|flagged/i.test(body))) return 'no'
  if ([401, 402, 403, 404, 410].includes(status) || (status === 400 && /api[_ ]key|location is not supported|billing/i.test(body))) return 'setup'
  return status >= 400 && status < 500 ? 'no' : 'other'
}

const jpeg = (p: Part[], text: (t: string) => string, open: string, close: string) => new Blob(p.flatMap((x, i): (string | Uint8Array)[] => [i ? ',' : '', ...('text' in x ? [text(x.text)] : [open, x.image, close])]))

async function send(url: string, headers: Record<string, string>, body: Blob, wait: number): Promise<string> {
  let res: Response
  try { res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body, signal: AbortSignal.timeout(wait) }) } catch (e) { throw e instanceof Error && e.name === 'TimeoutError' ? new Failed(`no answer within ${wait / 1000} s`, 'slow') : new Failed('connection failed') }
  const text = await res.text()
  if (!res.ok) {
    const why = /"message":\s*"((?:[^"\\]|\\.)*)"/.exec(text)?.[1].replace(/\\n/g, ' ') ?? text
    const f = new Failed(`${res.status}: ${why.slice(0, 300)}`, kindOf(res.status, text), res.status === 429 ? restAfter(text) : 0)
    if (res.status === 429) f.raw = text
    throw f
  }
  return text
}

/** Models of Cloudflare Workers AI that have a short name here. Others are written in full: workersai:@cf/... */
const WORKERS: Record<string, string> = { 'gemma-4-26b-a4b-it': '@cf/google/gemma-4-26b-a4b-it' }
/** Pictures for Workers AI have to be turned into text, which costs computing time. More than this goes to another model. */
const WORKERS_IMAGES = 3_000_000
/** False: its key or binding is missing, so there is no point in asking. */
export const usable = (env: Env, id: string) => (id.startsWith('gemini:') ? !!env.GEMINI_API_KEY : id.startsWith('openrouter:') ? !!env.OPENROUTER_API_KEY : id.startsWith('workersai:') && !!env.AI)

function workersError(e: unknown): Failed {
  const m = (e instanceof Error ? e.message : String(e)).slice(0, 300), code = Number(/\b([345]0\d\d)\b/.exec(m)?.[1] ?? 0)
  if (e instanceof Error && e.name === 'TimeoutError') return new Failed('no answer in time', 'slow')
  if (code === 3036 || /daily free allocation/i.test(m)) { const d = new Date(); return new Failed(m, 'limit', Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1, 0, 5)) }
  if (code === 3040 || /capacity/i.test(m)) return new Failed(m, 'overload')
  if (code === 3007 || code === 3008) return new Failed(m, 'slow')
  if ([5016, 5018, 3023, 3041, 5035, 5007, 3042, 5028, 5019].includes(code) || /run remotely/.test(m)) return new Failed(m, 'setup')
  return new Failed(m, [3003, 3006, 5004, 5005, 5006].includes(code) ? 'no' : 'other')
}

/** A video that is private or gone is refused with the same codes as a wrong key. That must not put the model to rest for everyone. */
export const aboutVideo = (e: unknown) => (e instanceof Failed && e.kind === 'setup' && /^40[034]/.test(e.message) && !/api[_ ]key|location is not supported|billing|models?\//i.test(e.message) ? new Failed(e.message, 'no') : e)

/** Thinking levels that a model did not accept, as long as this instance lives. */
const refusedLevels = new Set<string>()

export async function run(env: Env, id: string, p: Part[], asJson: boolean, wait: number, think?: Level, deep = false, clip?: Clip, shape?: Shape): Promise<Answer> {
  const at = id.indexOf(':'), provider = id.slice(0, at), model = id.slice(at + 1)
  if (provider === 'gemini') {
    if (!env.GEMINI_API_KEY) throw new Failed('no Gemini key set', 'setup')
    // Boards and slides change slowly but have to be readable: few pictures, in high resolution. Both are left out if a model does not take them.
    const film = (fine: boolean) => (clip ? JSON.stringify({ fileData: { fileUri: `https://www.youtube.com/watch?v=${clip.id}`, mimeType: 'video/*' }, videoMetadata: { startOffset: `${clip.from}s`, endOffset: `${clip.to}s`, ...(fine ? { fps: 0.25 } : {}) } }) + ',' : '')
    const request = (level?: Level, fine = true) => send(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, { 'x-goog-api-key': env.GEMINI_API_KEY! },
      new Blob(['{"contents":[{"role":"user","parts":[', film(fine), jpeg(p, t => JSON.stringify({ text: t }), '{"inlineData":{"mimeType":"image/jpeg","data":"', '"}}'), `]}],"generationConfig":${JSON.stringify({ ...(shape ? { responseFormat: { text: { mimeType: 'APPLICATION_JSON', schema: shape.schema } } } : asJson ? { responseMimeType: 'application/json' } : {}), ...(clip && fine ? { mediaResolution: 'MEDIA_RESOLUTION_HIGH' } : {}), ...(level ? { thinkingConfig: { thinkingLevel: level } } : {}) })}}`]), wait)
    const ask = (level?: Level) => (clip ? request(level).catch(e => { if (!(e instanceof Failed) || e.kind !== 'no' || !e.message.startsWith('400')) throw e; return request(level, false) }).catch(e => { throw aboutVideo(e) }) : request(level))
    const level = think && !refusedLevels.has(`${model} ${think}`) ? think : undefined
    // Not every model knows every level. Then the same request goes out without it.
    const answer = await ask(level).catch(async e => { if (!level || !(e instanceof Failed) || e.kind !== 'no' || !e.message.startsWith('400')) throw e; const r = await ask(); refusedLevels.add(`${model} ${level}`); return r })
    const d = JSON.parse(answer) as { promptFeedback?: { blockReason?: string }; candidates?: { finishReason?: string; content?: { parts?: { text?: string; thought?: boolean }[] } }[]; usageMetadata?: Record<string, number> }
    const c = d.candidates?.[0], text = (c?.content?.parts ?? []).filter(x => !x.thought).map(x => x.text ?? '').join(''), why = c?.finishReason ?? d.promptFeedback?.blockReason
    if (!text) throw new Failed(`empty answer${why ? ` (${why})` : ''}`, /RECITATION|SAFETY|PROHIBITED|BLOCKLIST|SPII|LANGUAGE/.test(why ?? '') || d.promptFeedback?.blockReason ? 'no' : 'other')
    return { text, model, cut: !!why && why !== 'STOP', why: why === 'STOP' ? undefined : why, tin: d.usageMetadata?.promptTokenCount ?? 0, tout: (d.usageMetadata?.candidatesTokenCount ?? 0) + (d.usageMetadata?.thoughtsTokenCount ?? 0) }
  }
  const format = shape ? `,"response_format":${JSON.stringify(wrapped(shape))}` : ''
  type Chat = { model?: string; error?: { message?: string }; response?: string; choices?: { finish_reason?: string | null; message?: { content?: string | null } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } }
  const read = (d: Chat): Answer => {
    const c = d.choices?.[0], text = c?.message?.content ?? d.response, why = c?.finish_reason ?? undefined
    if (!text) throw new Failed(d.error?.message ?? `empty answer${why ? ` (${why})` : ''}`, why === 'content_filter' ? 'no' : 'other')
    return { text, model: d.model ?? model, cut: !!why && why !== 'stop', why: why === 'stop' ? undefined : why, tin: d.usage?.prompt_tokens ?? 0, tout: d.usage?.completion_tokens ?? 0 }
  }
  if (provider === 'workersai') {
    if (!env.AI) throw new Failed('the Workers AI binding is missing', 'setup')
    if (p.reduce((n, x) => n + ('image' in x ? x.image.byteLength : 0), 0) > WORKERS_IMAGES) throw new Failed('too many pictures for this model', 'no')
    const name: string = WORKERS[model] ?? model, dec = new TextDecoder()
    const messages = [{ role: 'user', content: p.map(x => ('text' in x ? { type: 'text', text: x.text } : { type: 'image_url', image_url: { url: 'data:image/jpeg;base64,' + dec.decode(x.image) } })) }]
    const ask = (more: object) => env.AI!.run(name, { messages, ...more }, { signal: AbortSignal.timeout(wait) }).catch((e: unknown) => { throw workersError(e) })
    // Its thinking is on by default and counts as output, so it is only used where it is worth it.
    const d = await ask({ max_completion_tokens: 16_000, ...(shape ? { response_format: { type: 'json_schema', json_schema: shape.schema } } : {}), chat_template_kwargs: { enable_thinking: think ? think === 'medium' || think === 'high' : deep } }).catch(e => { if (e instanceof Failed && e.kind === 'no' && !shape) return ask({}); throw e })
    return { ...read(d as Chat), model }
  }
  if (provider === 'anthropic') {
    if (!env.ANTHROPIC_API_KEY) throw new Failed('no key', 'setup')
    const parts = jpeg(p, t => JSON.stringify({ type: 'text', text: t }), '{"type":"image","source":{"type":"base64","media_type":"image/jpeg","data":"', '"}}')
    const d = JSON.parse(await send('https://api.anthropic.com/v1/messages', { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' }, new Blob([`{"model":${JSON.stringify(model)},"max_tokens":16000,"messages":[{"role":"user","content":[`, parts, `]}]${shape ? `,"output_config":${JSON.stringify({ format: { type: 'json_schema', schema: shape.schema } })}` : ''}}`]), wait)) as { model?: string; stop_reason?: string; content?: { type: string; text?: string }[]; usage?: { input_tokens?: number; output_tokens?: number } }
    const text = (d.content ?? []).filter(c => c.type === 'text').map(c => c.text ?? '').join(''), why = d.stop_reason ?? ''
    if (why === 'refusal' || !text) throw new Failed(`empty answer (${why})`, why === 'refusal' ? 'no' : 'other')
    return { text, model: d.model ?? model, cut: why === 'max_tokens', why: why === 'max_tokens' ? 'MAX_TOKENS' : undefined, tin: d.usage?.input_tokens ?? 0, tout: d.usage?.output_tokens ?? 0 }
  }
  if (provider === 'openai') {
    if (!env.OPENAI_API_KEY) throw new Failed('no key', 'setup')
    const parts = jpeg(p, t => JSON.stringify({ type: 'text', text: t }), '{"type":"image_url","image_url":{"url":"data:image/jpeg;base64,', '"}}')
    return read(JSON.parse(await send('https://api.openai.com/v1/chat/completions', { Authorization: `Bearer ${env.OPENAI_API_KEY}` }, new Blob([`{"model":${JSON.stringify(model)},"messages":[{"role":"user","content":[`, parts, `]}]${format}}`]), wait)) as Chat)
  }
  if (provider !== 'openrouter') throw new Failed('unknown provider', 'setup')
  if (!env.OPENROUTER_API_KEY) throw new Failed('no OpenRouter key set', 'setup')
  const parts = jpeg(p, t => JSON.stringify({ type: 'text', text: t }), '{"type":"image_url","image_url":{"url":"data:image/jpeg;base64,', '"}}')
  return read(JSON.parse(await send('https://openrouter.ai/api/v1/chat/completions', { Authorization: `Bearer ${env.OPENROUTER_API_KEY}`, 'X-Title': 'akademiq' }, new Blob([`{"model":${JSON.stringify(model)},"messages":[{"role":"user","content":[`, parts, `]}]${format}}`]), wait)) as Chat)
}

/** Models that did not accept a schema, or did not keep to it, as long as this instance lives. They get the task in words. */
const noSchema = new Set<string>()
/**
 * Asks a model for one task. The answer comes as fields of a schema and is checked here. Only its content goes on, in
 * the form in which courses are stored. A model that cannot do this is asked once more in words, as before.
 */
export async function answerOf(env: Env, id: string, a: Ask, images: Uint8Array[], wait: number, think?: Level, deep = false): Promise<Answer> {
  const shape = shapeOf(a), clip = a.mode === 'watch' ? a.video as Clip | undefined : undefined, key = `${id} ${shape?.name}`, t0 = Date.now()
  if (shape && !noSchema.has(key)) {
    // Gemini and the paid APIs enforce the schema. Others may only see it as advice, so there it is part of the task too.
    const loose = /^(?:openrouter|workersai):/.test(id), words = structured(a, shape) + (loose ? `\nThe schema:\n${JSON.stringify(shape.schema)}` : '')
    try {
      const r = await run(env, id, piecesOf(a, images, undefined, words), false, wait, think, deep, clip, shape), got = readLoose(r.text)
      // Some answer in the old form all the same. That can still be read.
      if (!got) { if (/^\W*={2,}|^\W*[A-Z]+\s*\d*\s*\||^NONE\b/m.test(r.text)) return r; throw new Failed('the answer was not in the schema', 'other') }
      const whole = got.whole && !r.cut, text = got.value && typeof got.value === 'object' && !Array.isArray(got.value) ? shape.write(got.value as Record<string, unknown>, whole).trim() : ''
      if (!text) throw new Failed('the answer was empty', 'other')
      return { ...r, text, cut: !whole, why: whole ? undefined : r.why ?? 'MAX_TOKENS' }
    } catch (e) {
      const schema = e instanceof Failed && ((e.kind === 'no' && /^(?:400|422|5\d{3}|\D)/.test(e.message)) || /^the answer was/.test(e.message))
      if (!schema) throw e
      noSchema.add(key)
      console.warn(JSON.stringify({ event: 'no schema', key, error: e.message.slice(0, 200) }))
      // A long answer that was no use has already taken its time. The next model may do better.
      if (Date.now() - t0 > wait / 3) throw new Failed(e.message, 'other')
    }
  }
  return run(env, id, piecesOf(a, images), a.mode === 'check', wait, think, deep, clip)
}

/** Splits the body into its first line and the images, without copying them. */
function open(body: Uint8Array): { head: string; images: Uint8Array[] } {
  const images: Uint8Array[] = []
  let at = body.indexOf(10)
  const head = new TextDecoder().decode(at < 0 ? body : body.subarray(0, at))
  while (at >= 0) { const next = body.indexOf(10, at + 1); images.push(body.subarray(at + 1, next < 0 ? undefined : next)); at = next }
  return { head, images }
}

/*
 * Requests with a key of the person. It comes with every request, is used for this one and forgotten: it is never saved,
 * and because providers repeat parts of a key in their errors, nothing about these requests is written to the log.
 */
const OWN = { gemini: 'GEMINI_API_KEY', openrouter: 'OPENROUTER_API_KEY', openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY' } as const
export type OwnProvider = keyof typeof OWN
function ownEnv(req: Request, provider: string): Env {
  const key = req.headers.get('X-Own-Key') ?? ''
  if (!Object.hasOwn(OWN, provider) || !/^[\x21-\x7e]{10,400}$/.test(key)) throw new HttpError(400, 'ownkey')
  return { [OWN[provider as OwnProvider]]: key } as unknown as Env
}
/** What went wrong, in words that the app knows. */
export function ownError(e: unknown, now = Date.now()): { error: string; retryAt?: number; why?: string } {
  const f = e instanceof Failed ? e : new Failed('')
  if (/^402|insufficient_quota|credit balance|billing|payment/i.test(f.message) || /insufficient_quota/.test(f.raw ?? '')) return { error: 'owncredit' }
  if (/^40[13]|^400: .*api[_ ]key/i.test(f.message)) return { error: 'ownkey' }
  if (/^404/.test(f.message)) return { error: 'model' }
  if (f.kind === 'no') return { error: 'refused' }
  return { error: 'busy', retryAt: f.rest || now + 30_000, why: f.kind === 'slow' ? 'slow' : 'own' }
}
async function withOwnKey(req: Request, a: Ask, images: Uint8Array[], ctx: ExecutionContext): Promise<Response> {
  const id = String(a.own)
  if (!/^[a-z]+:[\w.\-/:]{1,160}$/.test(id) || (a.mode === 'watch' && !id.startsWith('gemini:'))) throw new HttpError(400, 'model')
  const env = ownEnv(req, id.slice(0, id.indexOf(':')))
  const work = async (): Promise<object> => {
    try {
      const r = await answerOf(env, id, a, images, WRITING.has(a.mode) ? 420_000 : 150_000)
      return a.mode === 'check' ? { ...clean(r.text, a.exam ? Number(a.points) : 5, a.labels), model: r.model } : { text: r.text.slice(0, 400_000), model: r.model, cut: r.cut, why: r.why }
    } catch (e) { return ownError(e) }
  }
  return alive(work(), {}, ctx)
}
/** Long answers: sends a space now and then, so that no connection on the way gives up waiting. */
function alive(work: Promise<object>, headers: Record<string, string>, ctx: ExecutionContext): Response {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>()
  const out = writable.getWriter(), enc = new TextEncoder()
  const beat = setInterval(() => { out.write(enc.encode(' ')).catch(() => {}) }, 8000)
  ctx.waitUntil(work.then(async r => { clearInterval(beat); await out.write(enc.encode(JSON.stringify(r))); await out.close() }).catch(() => clearInterval(beat)))
  return new Response(readable, { headers: { 'Content-Type': 'application/json', ...headers } })
}
/** The models that a key of the person can use. This is also how a key is checked. */
export async function ownModels(req: Request): Promise<Response> {
  if (req.method !== 'POST') throw new HttpError(405, 'method')
  let provider = ''
  try { provider = String((JSON.parse(await readText(req, 1000)) as { provider?: unknown }).provider) } catch { throw new HttpError(400, 'request') }
  const env = ownEnv(req, provider), wait = AbortSignal.timeout(20_000)
  const get = async <T>(url: string, headers: Record<string, string>): Promise<T> => {
    const r = await fetch(url, { headers, signal: wait }).catch(() => { throw new HttpError(502, 'busy') })
    if (!r.ok) { const text = await r.text(); throw new HttpError([400, 401, 403].includes(r.status) ? 400 : 502, [400, 401, 403].includes(r.status) ? 'ownkey' : /quota|credit|billing/i.test(text) ? 'owncredit' : 'busy') }
    return r.json<T>()
  }
  let list: { id: string; name: string }[] = []
  if (provider === 'gemini') list = readGemini(await get('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', { 'x-goog-api-key': env.GEMINI_API_KEY! }))
  if (provider === 'anthropic') list = ((await get<{ data?: { id: string; display_name?: string }[] }>('https://api.anthropic.com/v1/models?limit=100', { 'x-api-key': env.ANTHROPIC_API_KEY!, 'anthropic-version': '2023-06-01' })).data ?? []).map(m => ({ id: m.id, name: m.display_name ?? m.id }))
  if (provider === 'openai') list = ((await get<{ data?: { id: string }[] }>('https://api.openai.com/v1/models', { Authorization: `Bearer ${env.OPENAI_API_KEY}` })).data ?? []).filter(m => /^(?:gpt-|o\d|chatgpt-)/.test(m.id) && !/audio|realtime|image|tts|transcribe|search|instruct|codex|embedding|moderation|-pro\b|gpt-3/.test(m.id)).map(m => ({ id: m.id, name: m.id })).sort((x, y) => y.id.localeCompare(x.id, 'en', { numeric: true }))
  if (provider === 'openrouter') {
    // The list is public, so the key is checked on its own.
    await get('https://openrouter.ai/api/v1/key', { Authorization: `Bearer ${env.OPENROUTER_API_KEY}` })
    list = ((await get<{ data?: { id: string; name: string; architecture?: { input_modalities?: string[]; output_modalities?: string[] } }[] }>('https://openrouter.ai/api/v1/models', {})).data ?? []).filter(m => m.architecture?.input_modalities?.includes('image') && (m.architecture.output_modalities ?? ['text']).includes('text')).map(m => ({ id: m.id, name: m.name })).sort((x, y) => x.name.localeCompare(y.name))
  }
  return json({ models: list.map(m => ({ id: `${provider}:${m.id}`, name: m.name })) })
}
type GeminiList = { models?: { name: string; displayName?: string; supportedGenerationMethods?: string[] }[] }
/** Those that can read and write text. */
export const readGemini = (d: GeminiList) => (d.models ?? []).filter(m => m.supportedGenerationMethods?.includes('generateContent') && !/(tts|image|audio|live|embedding|robotics|computer|transcribe|veo|lyria)/i.test(m.name)).map(m => ({ id: m.name.replace(/^models\//, ''), name: m.displayName ?? m.name }))

/** Every model that the owner put on a list, those for writing first. People can choose among them. */
export const offered = (env: Env, set: Settings) => [...new Set([...(set.routes?.lesson ?? []), ...set.write, ...set.check, ...Object.values(set.routes ?? {}).flat()])].filter(m => usable(env, m))
export async function models(env: Env): Promise<Response> {
  const now = Date.now(), [set, rest] = await Promise.all([readSettings(env), env.DB.prepare("SELECT replace(model, '#write', '') m, max(until) t FROM ai_rest WHERE until > ? GROUP BY m").bind(now).all<{ m: string; t: number }>()]), until = new Map(rest.results.map(r => [r.m, r.t]))
  return json(offered(env, set).map(id => ({ id, ...(until.has(id) ? { until: until.get(id) } : {}) })))
}

export async function ai(req: Request, env: Env, user: User, ctx: ExecutionContext): Promise<Response> {
  if (req.method !== 'POST') throw new HttpError(405, 'method')
  const { head, images } = open(await readBytes(req, 20_000_000))
  let a: Ask & { problem?: number; solution?: number; work?: number }
  try { a = JSON.parse(head) as typeof a } catch { throw new HttpError(400, 'request') }
  if (a && !a.labels && Number.isInteger(a.problem)) {
    // Apps installed before version 2 send counts instead of labels.
    const names = (n: number | undefined, name: string) => Array.from({ length: Math.min(30, n ?? 0) }, () => name)
    a.labels = [...names(a.problem, 'PROBLEM STATEMENT'), ...names(a.solution, 'OFFICIAL SOLUTION'), ...names(a.work, "STUDENT'S WORK (check this)")]
    a.hasSolution = !!a.solution
  }
  if (!a || typeof a !== 'object' || !MODES.includes(a.mode) || typeof a.title !== 'string' || !Array.isArray(a.labels) || a.labels.length !== images.length || images.length > 64 || images.some(i => i.includes(34) || i.includes(92))) throw new HttpError(400, 'request')
  if (a.exam && !(Number(a.points) > 0 && Number(a.points) <= 1000)) throw new HttpError(400, 'request')
  if (a.mode === 'chat' && (typeof a.question !== 'string' || !a.question.trim())) throw new HttpError(400, 'request')
  if (a.mode === 'rework' && (typeof a.context !== 'string' || !a.context.trim() || (a.fix === 'own' && (typeof a.question !== 'string' || !a.question.trim())))) throw new HttpError(400, 'request')
  if (a.mode === 'repair' && (typeof a.context !== 'string' || !a.context.trim())) throw new HttpError(400, 'request')
  if (a.mode === 'watch' && !goodClip(a.video)) throw new HttpError(400, 'request')
  if (a.mode === 'check' && !a.labels.some(l => /WORK/.test(l)) && !(typeof a.typed === 'string' && a.typed.trim()) && !hasCode(a)) throw new HttpError(400, 'empty')

  if (a.own !== undefined) return withOwnKey(req, a, images, ctx)

  // Apps from before version 3 wait as a whole when they hear "busy", so for them one refusal still ends a request.
  const now = Date.now(), writing = WRITING.has(a.mode), modern = (a.v ?? 0) >= 3
  const [set, limits, resting] = await Promise.all([
    readSettings(env),
    env.DB.prepare('SELECT owner, checks_limit c, writes_limit w FROM users WHERE id = ?').bind(user.id).first<{ owner: number; c: number | null; w: number | null }>(),
    env.DB.prepare('SELECT model, until, note FROM ai_rest').all<{ model: string; until: number; note: string }>(),
  ])
  if (a.model !== undefined && !offered(env, set).includes(a.model)) throw new HttpError(400, 'model')
  const own = set.routes?.[a.mode], models = a.model ? [a.model] : (own?.length ? own : writing ? set.write : set.check).filter(m => usable(env, m) && (a.mode !== 'watch' || m.startsWith('gemini:')))
  if (!models.length) throw new HttpError(503, 'nokey')
  // Writing a course can wait, a question cannot: what writing overloads or slows down rests for writing only.
  const rows = new Map(resting.results.map(r => [r.model, r])), FOR_WRITING = '#write'
  const rowsOf = (m: string) => [rows.get(m), writing ? rows.get(m + FOR_WRITING) : undefined].filter(r => !!r)
  const restOf = (m: string) => Math.max(0, ...rowsOf(m).map(r => r.until).filter(u => u > now))
  const isSetup = (m: string) => rowsOf(m).some(r => r.until > now && r.note.startsWith('setup: ')), overloaded = (note: string) => Number(/^(\d+)x /.exec(note)?.[1] ?? 0)
  let ready = models.filter(m => !restOf(m))
  // Somebody is waiting for this answer, so models that were only overloaded are asked anyway.
  if (!ready.length && !writing) ready = models.filter(m => rowsOf(m).every(r => r.until <= now || overloaded(r.note)))
  if (!ready.length) return json({ error: 'busy', retryAt: Math.min(...models.map(restOf)), why: models.every(isSetup) ? 'setup' : 'rest' }, 503)

  const column = writing ? 'writes' : 'used', day = new Date(now).toISOString().slice(0, 10)
  const most = (writing ? limits?.w : limits?.c) ?? (limits?.owner ? Infinity : writing ? set.writesPerDay : set.checksPerDay)
  // Counts in one step and only up to the limit, so that parallel requests can neither pass it nor lose one.
  const used = most > 0 ? await env.DB.prepare(`INSERT INTO ai_usage (user_id, day, used, writes) VALUES (?1, ?2, ?3, ?4) ON CONFLICT DO UPDATE SET ${column} = ${column} + 1 WHERE ${column} < ?5 RETURNING ${column} n`).bind(user.id, day, writing ? 0 : 1, writing ? 1 : 0, most === Infinity ? 1e15 : most).first<{ n: number }>() : null
  if (!used) return json({ error: 'daily', retryAt: Date.parse(new Date(now + 86_400_000).toISOString().slice(0, 10)) + 60_000 }, 429)
  const count = (n: number) => `${writing ? 'writes' : 'checks'};${n};${most === Infinity ? '' : most}`

  const work = async (): Promise<object> => {
    const until = Date.now() + (writing ? 420_000 : 150_000), log: D1PreparedStatement[] = []
    const note = (m: string, ok: boolean, text: string, t0: number, r?: Answer) => log.push(env.DB.prepare('INSERT INTO ai_log (at, user_id, mode, model, ok, note, tokens_in, tokens_out, ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)').bind(Date.now(), user.id, a.mode, m, ok ? 1 : 0, text.slice(0, 400), r?.tin ?? 0, r?.tout ?? 0, Date.now() - t0))
    const reply = (r: Answer) => ({ text: r.text.slice(0, 400_000), model: r.model, cut: r.cut, why: r.why })
    let answer: object | null = null, half: Answer | null = null
    const failed = new Map<string, Failed>(), restUntil = new Map<string, number>()
    for (const m of ready) {
      if (Date.now() > until) break
      const t0 = Date.now()
      try {
        const r = await answerOf(env, m, a, images, writing ? 240_000 : 80_000, set.thinking?.[a.mode], ['check', 'solve', 'practice', 'quiz', 'steps', 'notebook'].includes(a.mode))
        if (a.mode !== 'check' && r.cut && !/^(MAX_TOKENS|length)$/.test(r.why ?? '')) {
          // A filter stopped it in the middle. Another model may get to the end. Until then this is kept.
          note(m, false, `stopped in the middle (${r.why})`, t0, r)
          if (!half || r.text.length > half.text.length) half = r
          continue
        }
        answer = a.mode === 'check' ? { ...clean(r.text, a.exam ? Number(a.points) : 5, a.labels), model: r.model } : reply(r)
        note(m, true, r.cut ? 'answer was cut off' : '', t0, r)
        for (const x of rowsOf(m)) if (overloaded(x.note)) log.push(env.DB.prepare('DELETE FROM ai_rest WHERE model = ?').bind(x.model))
        break
      } catch (e) {
        const f = e instanceof Failed ? e : new Failed(e instanceof Error ? e.message : String(e))
        note(m, false, f.message, t0)
        failed.set(m, f)
        // The refusal of a daily limit names the real cap of the model: remember it, so that the bars of the quota are exact from then on.
        if (f.raw && m.startsWith('gemini:') && /PerDay/i.test(f.raw)) { const v = Number(/quotaValue\\?"?\s*:\s*\\?"?(\d+)/i.exec(f.raw)?.[1]); if (v > 0) await learnCap(env, m, v).catch(() => {}) }
        const times = f.kind === 'overload' ? 1 + Math.max(0, ...rowsOf(m).filter(r => r.until > now - 600_000).map(r => overloaded(r.note))) : 0
        const rest = f.kind === 'setup' ? Date.now() + HOUR : times ? Date.now() + overloadRest(times) : f.rest
        if (!rest) continue
        restUntil.set(m, rest)
        // A daily limit or a wrong key is the same for everyone.
        const shared = !writing || f.kind === 'setup' || rest > Date.now() + 700_000
        log.push(env.DB.prepare('INSERT OR REPLACE INTO ai_rest (model, until, note) VALUES (?, ?, ?)').bind(shared ? m : m + FOR_WRITING, Math.round(rest), `${f.kind === 'setup' ? 'setup: ' : times ? `${times}x ` : ''}${f.message.slice(0, 300)}`))
      }
    }
    log.push(env.DB.prepare('DELETE FROM ai_log WHERE at < ?').bind(now - 31 * 86_400_000))
    // An answer must not get lost because the log could not be written.
    await env.DB.batch(log).catch(e => console.error(JSON.stringify({ event: 'ai log', error: String(e) })))
    if (answer) return answer
    if (half) return reply(half)
    const kinds = models.map(m => failed.get(m)?.kind ?? (isSetup(m) ? 'setup' : 'waiting')), able = kinds.filter(k => k !== 'setup')
    if (able.length && (modern ? able.every(k => k === 'no') : able.includes('no'))) return { error: 'refused' }
    const back = Math.min(...models.map(m => restUntil.get(m) ?? (restOf(m) || Date.now() + 60_000)))
    return { error: 'busy', retryAt: modern ? back : Math.max(back, Date.now() + 60_000), why: !able.length ? 'setup' : kinds.includes('slow') ? 'slow' : undefined }
  }
  /** A request that got no answer does not count. Older apps repeat one part of a course without end, and there the count is what stops them. */
  const settled = async (): Promise<{ error?: string; used?: string }> => {
    const r: { error?: string; used?: string } = await work().catch(e => { console.error(JSON.stringify({ event: 'ai', error: String(e) })); return { error: 'server' } })
    if (r.error && (modern || !writing)) {
      const left = await env.DB.prepare(`UPDATE ai_usage SET ${column} = ${column} - 1 WHERE user_id = ? AND day = ? AND ${column} > 0 RETURNING ${column} n`).bind(user.id, day).first<{ n: number }>().catch(() => null)
      if (left) r.used = count(left.n)
    }
    return r
  }

  if (!a.v) { const r = await settled(); return json(r, r.error ? 502 : 200) }
  return alive(settled(), { 'X-AI-Used': count(used.n) }, ctx)
}
