import { stayAwake } from './awake'
import { askOllama } from './ollama'
import { ownFor, keyOf } from './own'
import { askPaste, PASTE } from './paste'
import type { Ask } from '../../worker/prompts'
import type { Kind } from './types'
import { hearQuota, setQuota, setProviders, type Quota } from './quota'

/** Everything the app needs from a server. Swap this file to move to another provider. */
export interface RemoteRow { kind: Kind; id: string; rev: number; data: any }
export interface PushItem { kind: Kind; id: string; base: number; data: any }
export interface PushResult { kind: Kind; id: string; rev: number; conflict?: boolean; data?: any }
export interface WebResult { title: string; url: string; snippet: string; domain: string }
export interface WebSearchAnswer { query: string; provider: 'brave' | 'ddg' | 'fallback'; results: WebResult[] }
export interface User { id: string; email: string; owner?: boolean }
import { ApiError } from './apierror'
export { ApiError }

const ROOT = '/api/'
const TOKEN = 'akademiq-token'
const PART = 20 * 1024 * 1024
let token = ''
try { token = localStorage.getItem(TOKEN) ?? '' } catch { /* private mode */ }
let expired = () => {}

async function call(path: string, init: RequestInit = {}): Promise<Response> {
  const sent = token
  const res = await fetch(ROOT + path, { ...init, headers: { ...(sent ? { Authorization: `Bearer ${sent}` } : {}), ...init.headers } })
  if (res.ok) return res
  const { error, retryAt, why } = (await res.json().catch(() => ({}))) as { error?: string; retryAt?: number; why?: string }
  if (error === 'signin' && sent && sent === token) { keep(''); expired() }
  throw new ApiError(why === 'setup' ? why : error ?? 'server', res.status, retryAt, why)
}
/** Sends a part of a file. Only this older way of asking says how much has left the device. */
function put(path: string, body: Blob, sent: (bytes: number) => void): Promise<void> {
  const used = token
  return new Promise((yes, no) => {
    const x = new XMLHttpRequest()
    x.open('PUT', ROOT + path)
    if (used) x.setRequestHeader('Authorization', `Bearer ${used}`)
    x.setRequestHeader('Content-Type', 'application/octet-stream')
    x.upload.onprogress = e => sent(e.loaded)
    x.onerror = x.onabort = x.ontimeout = () => no(new TypeError('The connection broke'))
    x.onload = () => {
      if (x.status >= 200 && x.status < 300) { sent(body.size); yes(); return }
      let d: { error?: string; retryAt?: number } = {}
      try { d = JSON.parse(x.responseText) } catch { /* not from akademiq */ }
      if (d.error === 'signin' && used && used === token) { keep(''); expired() }
      no(new ApiError(d.error ?? 'server', x.status, d.retryAt))
    }
    x.send(body)
  })
}
const post = async (path: string, body: unknown, method = 'POST') => (await call(path, { method, body: JSON.stringify(body), headers: { 'Content-Type': 'application/json' } })).json()
function keep(t: string) { token = t; if (!t) setQuota(null); try { if (t) localStorage.setItem(TOKEN, t); else localStorage.removeItem(TOKEN) } catch { /* private mode */ } }

/** The password itself never leaves the device: only this slow, one-way result of it does. */
async function stretch(email: string, password: string): Promise<string> {
  const enc = new TextEncoder()
  const base = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFKC')), 'PBKDF2', false, ['deriveBits'])
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: enc.encode(`akademiq.app|${email.trim().toLowerCase()}`), iterations: 600_000 }, base, 256)
  return [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('')
}

/**
 * Notices a connection that is dead without saying so, for example after the tablet slept. While the AI works, the server
 * sends a space every 8 seconds. If those came and then stop, nothing will come any more. It counts ticks instead of
 * looking at the clock, because ticks stand still while the device sleeps.
 */
const TICK = 5000, SILENT = 9, LONGEST = 156
export function watched(tick = TICK) {
  const stop = new AbortController()
  let quiet = 0, all = 0, beats = 0
  const timer = setInterval(() => { if (++all > LONGEST || (++quiet >= SILENT && beats > 1)) stop.abort() }, tick)
  return {
    signal: stop.signal, end: () => clearInterval(timer),
    async read(res: Response): Promise<string> {
      if (!res.body) return res.text()
      const reader = res.body.getReader(), dec = new TextDecoder(), dead = new Promise<never>((_, no) => stop.signal.addEventListener('abort', () => no(new TypeError('The connection broke'))))
      dead.catch(() => {})
      for (let out = ''; ;) { const { done, value } = await Promise.race([reader.read(), dead]).catch(e => { void reader.cancel().catch(() => {}); throw e }); if (done) return out + dec.decode(); quiet = 0; beats++; out += dec.decode(value, { stream: true }) }
    },
  }
}

export const backend = {
  signedIn: () => !!token,
  onExpired(fn: () => void) { expired = fn },
  async signIn(email: string, password: string): Promise<User> { const r = await post('login', { email, key: await stretch(email, password) }); keep(r.token); return r.user },
  async signUp(email: string, password: string, invite: string): Promise<{ user: User; recovery: string }> { const r = await post('signup', { email, invite, key: await stretch(email, password) }); keep(r.token); return r },
  async recover(email: string, recovery: string, password: string): Promise<{ user: User; recovery: string }> { const r = await post('recover', { email, recovery, key: await stretch(email, password) }); keep(r.token); return r },
  async changePassword(email: string, old: string, next: string): Promise<string> { return (await post('password', { old: await stretch(email, old), key: await stretch(email, next) })).recovery },
  async deleteAccount(email: string, password: string) { await post('account', { key: await stretch(email, password) }, 'DELETE'); keep('') },
  async invite(): Promise<string> { return `https://akademiq.app/#/invite/${(await post('invites', {})).code}` },
  async signOut() { await post('logout', {}).catch(() => {}); keep('') },

  /** What this account may store, and what it uses. */
  async limits(): Promise<{ limit: { courses: number; bytes: number }; used: { courses: number; bytes: number }; ai?: Omit<Quota, 'day'>; providers?: import('./quota').Providers }> { const r = await (await call('limits')).json(); if (r.ai) setQuota(r.ai); if (r.providers) setProviders(r.providers); return r },

  /** The cloud models that one can choose from. `until`: it is busy or used up until then. */
  async models(): Promise<{ id: string; until?: number }[]> { return (await call('models')).json() },

  async pull(since: number): Promise<RemoteRow[]> { return (await call(`records?since=${since}`)).json() },
  async push(batch: PushItem[]): Promise<PushResult[]> { return post('records', batch) },
  /** Large files travel in parts, so that a dropped connection costs little. */
  async upload(sha: string, blob: Blob, sent?: (bytes: number) => void): Promise<number> {
    const parts = Math.max(1, Math.ceil(blob.size / PART))
    for (let i = 0; i < parts; i++) await put(`files/${sha}/${i}`, blob.slice(i * PART, (i + 1) * PART), n => sent?.(Math.min(blob.size, i * PART + n)))
    return parts
  },
  async download(sha: string, parts: number, mime: string): Promise<Blob> {
    const out: Blob[] = []
    for (let i = 0; i < parts; i++) out.push(await (await call(`files/${sha}/${i}`)).blob())
    return new Blob(out, { type: mime })
  },
  async removeFile(sha: string) { await call(`files/${sha}`, { method: 'DELETE' }) },
  async ai(ask: object, images: string[]): Promise<any> {
    const { model, ...rest } = ask as Ask
    const own = model === PASTE ? PASTE : ownFor(rest.mode, model)
    if (own === PASTE) return askPaste(rest as Ask, images)
    if (own?.startsWith('ollama:')) { const done = stayAwake(); try { return await askOllama(own.slice(7), rest as Ask, images) } finally { done() } }
    if (!token) throw new ApiError('signin', 401)
    const line = watched(), done = stayAwake()
    try {
    const res = await call('ai', { signal: line.signal, method: 'POST', body: [JSON.stringify({ v: 3, ...(own ? { ...rest, own } : ask) }), ...images].join('\n'), headers: { 'Content-Type': 'text/plain', ...(own ? { 'X-Own-Key': keyOf(own) } : {}) } }).catch(e => { if (e instanceof ApiError && e.message === 'daily') void backend.limits().catch(() => {}); throw e })
    hearQuota(res.headers.get('X-AI-Used'))
    const r = JSON.parse(await line.read(res)) as any
    // A request without an answer was not counted after all.
    if (r.used) hearQuota(r.used)
    if (r.error) throw new ApiError(r.why === 'setup' ? r.why : r.error, 502, r.retryAt, r.why)
    return r
    } catch (e) { throw line.signal.aborted ? new TypeError('The connection broke') : e } finally { line.end(); done() }
  },
  /** The models that a key can use. Throws if it is wrong. */
  async ownModels(provider: string, key: string): Promise<{ id: string; name: string }[]> { return (await (await call('own', { method: 'POST', body: JSON.stringify({ provider }), headers: { 'Content-Type': 'application/json', 'X-Own-Key': key } })).json()).models },
  /** Open sources about a topic. */
  async sources(q: string, lang: 'de' | 'en', /** Also textbooks and courses, not only articles. */ wide = false): Promise<{ title: string; url: string; text: string }[]> { return (await call(`sources?lang=${lang}&q=${encodeURIComponent(q)}${wide ? '&wide=1' : ''}`)).json() },
  /** Searches the whole web. No AI is involved. */
  async websearch(q: string, lang = 'en'): Promise<WebSearchAnswer> { return (await call(`websearch?lang=${encodeURIComponent(lang)}&q=${encodeURIComponent(q)}`)).json() },
  /** A public website or PDF, as it is. */
  async page(url: string): Promise<Blob> { return (await call('page', { method: 'POST', body: JSON.stringify({ url }), headers: { 'Content-Type': 'application/json' } })).blob() },
  /** The same for finding files of a course: also says where the page really was. `render`: after its scripts have run. */
  async website(url: string, render = false): Promise<{ url: string; html: string }> { const r = await call('page', { method: 'POST', body: JSON.stringify({ url, render }), headers: { 'Content-Type': 'application/json' } }); return { url: r.headers.get('X-Page-Url') ?? url, html: await r.text() } },
  /** A file that a page links to. */
  async webfile(url: string): Promise<Blob> { return (await call('page', { method: 'POST', body: JSON.stringify({ url, file: true }), headers: { 'Content-Type': 'application/json' } })).blob() },
  async arxivTitle(id: string): Promise<string> { return (await (await call(`arxiv?id=${encodeURIComponent(id)}`)).json()).title ?? '' },
  async arxiv(id: string): Promise<{ title: string; blob: Blob }> {
    const [title, pdf] = await Promise.all([this.arxivTitle(id).catch(() => ''), call(`arxiv/pdf?id=${encodeURIComponent(id)}`)])
    return { title, blob: new Blob([await pdf.arrayBuffer()], { type: 'application/pdf' }) }
  },
  /** What YouTube says about a public video. */
  async video(id: string): Promise<{ id: string; title: string; channel: string; seconds: number }> { return (await call(`video?id=${encodeURIComponent(id)}`)).json() },
  async admin(): Promise<any> { return (await call('admin')).json() },
  async adminModels(): Promise<{ models: { id: string; name: string }[]; openrouterToday: any }> { return (await call('admin/models')).json() },
  async adminSet(what: 'settings' | 'user' | 'test', body: object): Promise<any> { return post(`admin/${what}`, body) },
}
