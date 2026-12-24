import { piecesOf, WRITING, type Ask } from '../../worker/prompts'
import { clean } from './answers'
import { ApiError } from './apierror'
import { own, type OwnModel } from './own'

/*
 * Ollama on the computer of the person. The app talks to it directly, so nothing leaves the computer. It gets the same
 * tasks as the cloud, only as much of the material as fits into its memory.
 */
export const OLLAMA = 'http://localhost:11434'
/** Only addresses that the browser may reach from here: this computer, or a private Tailscale address. */
export function ollamaUrl(s: string): string | null {
  try { const u = new URL(/^https?:\/\//i.test(s.trim()) ? s.trim() : `http://${s.trim()}`); return (u.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(u.hostname)) || (u.protocol === 'https:' && u.hostname.endsWith('.ts.net')) ? u.origin : null } catch { return null }
}
const post = (url: string, body: object, signal?: AbortSignal) => fetch(url, { method: 'POST', body: JSON.stringify(body), signal })

/** The models that are installed, and which of them can see. Throws "ollama" if nothing answers. */
export async function ollamaModels(url: string): Promise<OwnModel[]> {
  const r = await fetch(`${url}/api/tags`, { signal: AbortSignal.timeout(60_000) }).catch(() => { throw new ApiError('ollama', 503) })
  if (!r.ok) throw new ApiError('ollama', 503)
  const names = ((await r.json()) as { models?: { name: string }[] }).models?.map(m => m.name).slice(0, 60) ?? []
  const all = await Promise.all(names.map(async (n): Promise<OwnModel | null> => {
    const can = await post(`${url}/api/show`, { model: n }).then(r => r.json()).then((d: { capabilities?: string[] }) => d.capabilities, () => undefined)
    return can && !can.includes('completion') ? null : { id: `ollama:${n}`, name: n, sees: !!can?.includes('vision') }
  }))
  return all.filter(m => m !== null)
}

const SEE = new Set(['check', 'typeset'])
/** How much goes along. What is too long would push out the beginning, which holds the task itself. */
export function fit(ask: Ask, images: string[], sees: boolean, ctx: number): { text: string; images: string[]; ctx: number } {
  if (images.length && !sees && (SEE.has(ask.mode) || !ask.context)) throw new ApiError('novision', 400)
  const PICTURE = 1100, answer = WRITING.has(ask.mode) ? 5000 : 2500, some = sees ? images.slice(0, SEE.has(ask.mode) ? images.length : Math.max(1, Math.floor(ctx / 4 / PICTURE))) : []
  const a = { ...ask, labels: ask.labels.slice(0, some.length) }, words = (room: number) => piecesOf(a, some, room).flatMap(p => ('text' in p ? [p.text] : [])).join('\n\n')
  // About 3 characters are one token, in formulas even fewer.
  const room = Math.max(1500, Math.floor((ctx - answer - some.length * PICTURE) * 3 - words(0).length)), text = words(room)
  return { text, images: some, ctx: Math.min(ctx, Math.max(4096, Math.ceil((text.length / 3 + some.length * PICTURE + answer) / 2048) * 2048)) }
}

const SILENT = 10 * 60_000
export async function askOllama(model: string, ask: Ask, images: string[]): Promise<Record<string, unknown>> {
  const o = own().ollama
  if (!o) throw new ApiError('ollama', 503)
  const m = o.models.find(x => x.id === `ollama:${model}`), f = fit(ask, images, !!m?.sees, o.ctx), stop = new AbortController()
  let timer = setTimeout(() => stop.abort(), SILENT), text = '', why = ''
  const alive = () => { clearTimeout(timer); timer = setTimeout(() => stop.abort(), SILENT) }
  try {
    const r = await post(`${o.url}/api/chat`, { model, stream: true, messages: [{ role: 'user', content: f.text, ...(f.images.length ? { images: f.images } : {}) }], options: { num_ctx: f.ctx }, ...(ask.mode === 'check' ? { format: 'json' } : {}) }, stop.signal).catch(() => { throw new ApiError('ollama', 503) })
    if (r.status === 404) throw new ApiError('model', 400)
    if (!r.ok || !r.body) throw new ApiError('busy', 502, Date.now() + 30_000, 'own')
    const reader = r.body.getReader(), dec = new TextDecoder()
    let rest = ''
    const line = (l: string) => { if (!l.trim()) return; const d = JSON.parse(l) as { error?: string; message?: { content?: string }; done?: boolean; done_reason?: string }; if (d.error) throw new ApiError('busy', 502, Date.now() + 30_000, 'own'); text += d.message?.content ?? ''; if (d.done) why = d.done_reason ?? 'stop' }
    for (;;) {
      const { done, value } = await reader.read().catch(() => { throw new ApiError('ollama', 503) })
      alive()
      rest += done ? dec.decode() : dec.decode(value, { stream: true })
      const lines = rest.split('\n'); rest = done ? '' : lines.pop()!
      lines.forEach(line)
      if (done) break
    }
  } finally { clearTimeout(timer) }
  // Some models still write their thinking into the answer.
  text = text.replace(/^\s*<think>[\s\S]*?<\/think>/, '').trim()
  if (!text) throw new ApiError('busy', 502, Date.now() + 5000, 'own')
  const name = `${model} (Ollama)`
  if (ask.mode === 'check') { try { return { ...clean(text, ask.exam ? Number(ask.points) : 5, ask.labels), model: name } } catch { throw new ApiError('busy', 502, Date.now() + 5000, 'own') } }
  return { text, model: name, cut: why !== 'stop', ...(why && why !== 'stop' ? { why } : {}) }
}
