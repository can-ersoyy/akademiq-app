import { checkModelFit, checkWebGPU, createEngine } from 'bitgpu'
import { createChat, type Chat, type ChatSendOptions } from 'bitgpu/chat'
import { chatOptions, engineOptions, preset, type PresetId } from 'bitgpu/models'
import { openModelCache } from 'bitgpu/cache'
import { fitPrompt, NARROW } from './fit'
import { loopWatch } from './loop'

// Runs models whose weights are only 1 or 2 bits each, so they need far less memory. Speaks the same language as local.worker.ts.
let chat: Chat | null = null, room: number = NARROW, usual: ChatSendOptions = {}
const say = (m: object) => (self as unknown as Worker).postMessage(m)
/** How a model likes to be sampled. The older ones say nothing about repetitions, and repeat themselves without a penalty. */
function sampling(id: PresetId): ChatSendOptions {
  const { nonThinking, default: base } = preset(id).sampling, s = nonThinking ?? base
  return s.presencePenalty || (s.repetitionPenalty ?? 1) > 1 ? s : { ...s, repetitionPenalty: 1.1 }
}

self.onmessage = async (e: MessageEvent<{ load?: PresetId; /** The largest window to try, in tokens. */ window?: number; ask?: number; system?: string; user?: string; max?: number; schema?: object; whole?: boolean; /** Watch for loops. */ guard?: boolean; /** A second try after a loop. */ again?: boolean }>) => {
  const m = e.data
  try {
    if (m.load) {
      const p = preset(m.load), can = await checkWebGPU()
      if (!can.available) throw new Error(`WebGPU: ${can.reason}`)
      const sizes = [...new Set([m.window ?? NARROW, NARROW])].map(maxSeqLen => ({ maxSeqLen, kvCache: 'q8' as const })), fits = sizes.map(s => checkModelFit(can, p, s)), open = sizes.filter((_, i) => fits[i].fits !== 'no')
      if (!open.length) throw new Error(`WebGPU: ${fits.at(-1)!.reason}`)
      let told = 0
      const cache = await openModelCache({ namespace: p.id, onProgress: c => { if (c.url === p.urls.data && (Date.now() - told > 250 || c.loaded === c.total)) { told = Date.now(); say({ got: c.loaded, of: c.total || p.downloadBytes }) } } })
      const own = (kind: string) => new URL(`/models/${p.id}.${kind}?v=0.32.0`, self.location.origin).href
      const start = (size: (typeof sizes)[number]) => createEngine({ ...engineOptions(p), manifestUrl: own('json'), auxUrl: own('aux.bin'), ...cache.fetchers, ...size, onProgress: s => { if (s.phase === 'pipelines') say({ starting: 0.5 }) } })
      // The download is kept, so a second start with less memory costs little.
      const engine = await start(open[0]).catch(e => { if (open.length < 2) throw e; console.warn('akademiq local, smaller window', e); return start(open[1]) })
      room = engine.capabilities.maxSeqLen; usual = sampling(m.load)
      chat = await createChat(engine, { ...chatOptions(p), ...cache.fetchers })
      say({ ready: true, window: room })
    }
    if (m.ask !== undefined && chat) {
      const c = chat, q = await fitPrompt({ system: m.system!, user: m.user!, max: m.max ?? 400, whole: m.whole }, room, t => c.countTokens([{ role: 'user', content: t }]))
      const stop = new AbortController(), loops = loopWatch()
      const how: ChatSendOptions = m.schema ? { temperature: 0, ...(m.again ? { repetitionPenalty: 1.1 } : {}), format: { json: { schema: m.schema } } as ChatSendOptions['format'] }
        : { ...usual, ...(m.again ? { repetitionPenalty: (usual.repetitionPenalty ?? 1) + 0.1, penaltyLastN: 256 } : {}) }
      const r = await c.send([{ role: 'system', content: q.system }, { role: 'user', content: q.user }], { ...how, maxTokens: q.max, signal: stop.signal, onText: t => { if (m.guard && loops(t)) stop.abort() } }).catch(e => { if (stop.signal.aborted) return null; throw e })
      say(stop.signal.aborted ? { ask: m.ask, loop: true } : { ask: m.ask, answer: r!.text })
    }
  } catch (x) { say({ ask: m.ask, error: x instanceof Error ? x.message || x.name : String(x) }) }
}
