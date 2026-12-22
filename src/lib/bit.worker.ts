import { checkModelFit, checkWebGPU, createEngine } from 'bitgpu'
import { createChat, type Chat, type ChatSendOptions } from 'bitgpu/chat'
import { chatOptions, engineOptions, preset, type PresetId } from 'bitgpu/models'
import { openModelCache } from 'bitgpu/cache'

// Runs models whose weights are only 1 or 2 bits each, so they need far less memory. Speaks the same language as local.worker.ts.
let chat: Chat | null = null
const say = (m: object) => (self as unknown as Worker).postMessage(m)
// Room for a problem and its solution. A larger window only takes memory.
const SIZE = { maxSeqLen: 2048, kvCache: 'q8' } as const

self.onmessage = async (e: MessageEvent<{ load?: PresetId; ask?: number; system?: string; user?: string; max?: number; schema?: object }>) => {
  const m = e.data
  try {
    if (m.load) {
      const p = preset(m.load), can = await checkWebGPU(), fit = checkModelFit(can, p, SIZE)
      if (!can.available) throw new Error(`WebGPU: ${can.reason}`)
      if (fit.fits === 'no') throw new Error(`WebGPU: ${fit.reason}`)
      let told = 0
      const cache = await openModelCache({ namespace: p.id, onProgress: c => { if (c.url === p.urls.data && (Date.now() - told > 250 || c.loaded === c.total)) { told = Date.now(); say({ got: c.loaded, of: c.total || p.downloadBytes }) } } })
      const own = (kind: string) => new URL(`/models/${p.id}.${kind}?v=0.32.0`, self.location.origin).href
      const engine = await createEngine({ ...engineOptions(p), manifestUrl: own('json'), auxUrl: own('aux.bin'), ...cache.fetchers, ...SIZE, onProgress: s => { if (s.phase === 'pipelines') say({ starting: 0.5 }) } })
      chat = await createChat(engine, { ...chatOptions(p), ...cache.fetchers })
      say({ ready: true })
    }
    if (m.ask !== undefined && chat) {
      const r = await chat.send([{ role: 'system', content: m.system! }, { role: 'user', content: m.user! }], { maxTokens: m.max ?? 400, ...(m.schema ? { temperature: 0 } : { temperature: 0.3, repetitionPenalty: 1.05 }), ...(m.schema ? { format: { json: { schema: m.schema } } as ChatSendOptions['format'] } : {}) })
      say({ ask: m.ask, answer: r.text })
    }
  } catch (x) { say({ ask: m.ask, error: x instanceof Error ? x.message || x.name : String(x) }) }
}
