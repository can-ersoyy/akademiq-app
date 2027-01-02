import { WRITING, type Mode } from '../../worker/prompts'

/*
 * The AI of the person: keys for providers, and Ollama on the own computer. Everything here stays on this device. It is not
 * synced, not part of a backup, and gone after signing out. A key travels only along with a request that needs it.
 */
export const PROVIDERS = {
  gemini: { name: 'Google Gemini', where: 'aistudio.google.com', url: 'https://aistudio.google.com/apikey' },
  openrouter: { name: 'OpenRouter', where: 'openrouter.ai', url: 'https://openrouter.ai/keys' },
  openai: { name: 'OpenAI', where: 'platform.openai.com', url: 'https://platform.openai.com/api-keys' },
  anthropic: { name: 'Claude (Anthropic)', where: 'platform.claude.com', url: 'https://platform.claude.com/settings/keys' },
} as const
/** The chatbot of the person in another app, by copy and paste (see paste.ts). It can be chosen like every other model. */
export const PASTE = 'paste'
export type Provider = keyof typeof PROVIDERS
export interface OwnModel { id: string; name: string; /** Ollama only: it can see pictures. */ sees?: boolean }
export type Job = 'writes' | 'checks'
export interface Own { keys: Partial<Record<Provider, { key: string; models: OwnModel[] }>>; ollama?: { url: string; ctx: number; models: OwnModel[] }; /** Which model does what. Missing: the free models of akademiq. */ use: Partial<Record<Job, string>> }

const place = () => { let id = 'local'; try { id = (JSON.parse(localStorage.getItem('akademiq-user') ?? 'null') as { id?: string } | null)?.id ?? id } catch { /* not signed in */ } return `akademiq-own:${id}` }
const NONE: Own = { keys: {}, use: {} }
let at = '', now: Own = NONE
const subs = new Set<() => void>()
export function own(): Own {
  if (typeof localStorage === 'undefined') return NONE
  const p = place()
  if (p !== at) { at = p; now = NONE; try { const o = JSON.parse(localStorage.getItem(p) ?? 'null') as Own | null; if (o?.keys && o.use) now = o } catch { /* private mode, or damaged */ } }
  return now
}
export const onOwn = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export function setOwn(change: (o: Own) => Own) {
  const o = change(own()), ids = new Set(modelsOf(o).map(m => m.id))
  // Whatever is no longer there cannot do anything either.
  now = { ...o, use: Object.fromEntries(Object.entries(o.use).filter(([, m]) => m && (m === PASTE || ids.has(m)))) }
  try { localStorage.setItem(at || place(), JSON.stringify(now)) } catch { /* it then lasts until the app is closed */ }
  subs.forEach(f => f())
}
export function forgetOwn() { try { localStorage.removeItem(place()) } catch { /* private mode */ } at = ''; now = NONE; subs.forEach(f => f()) }
export const modelsOf = (o: Own): OwnModel[] => [...Object.values(o.keys).flatMap(k => k?.models ?? []), ...(o.ollama?.models ?? [])]
export const jobOf = (mode: Mode): Job => (WRITING.has(mode) ? 'writes' : 'checks')
/** The own model for a task. undefined: a free one. A model that was picked for this one request goes first, as "own:…". */
export function ownFor(mode: Mode, picked?: string): string | undefined {
  const id = picked ? (picked === PASTE ? PASTE : picked.startsWith('own:') ? picked.slice(4) : undefined) : own().use[jobOf(mode)]
  // Broken formulas are a matter of the app, so nobody is asked to carry them over. A chatbot cannot be given a part of a video either.
  if (id === PASTE && (mode === 'repair' || mode === 'watch' || mode === 'pages')) return undefined
  // Only Gemini can watch videos.
  return id && (mode !== 'watch' || id.startsWith('gemini:')) ? id : undefined
}
export const keyOf = (id: string) => own().keys[id.slice(0, id.indexOf(':')) as Provider]?.key ?? ''
export const nameOfOwn = (id: string) => { if (id === PASTE) return 'my own chatbot (copy and paste)'; const m = modelsOf(own()).find(m => m.id === id); return m ? `${m.name}${id.startsWith('ollama:') ? ' (Ollama)' : ''}` : id.slice(id.indexOf(':') + 1) }
