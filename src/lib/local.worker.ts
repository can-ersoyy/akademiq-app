import { MLCEngine, prebuiltAppConfig } from '@mlc-ai/web-llm'
import { fitPrompt, NARROW } from './fit'
import { loopWatch } from './loop'

// Runs a small language model on the graphics chip of this device. Only this file knows the library.
let engine: MLCEngine | null = null, model = '', room: number = NARROW
const say = (m: object) => (self as unknown as Worker).postMessage(m)

type Limits = Record<'maxBufferSize' | 'maxStorageBufferBindingSize' | 'maxComputeWorkgroupStorageSize' | 'maxStorageBuffersPerShaderStage', number>
/** What the library needs, checked before hundreds of megabytes are loaded for nothing. true: the chip can do more than the least, so a larger window is worth a try. */
async function checkChip(): Promise<boolean> {
  const a = await (navigator as unknown as { gpu?: { requestAdapter(o: object): Promise<{ limits: Limits } | null> } }).gpu?.requestAdapter({ powerPreference: 'high-performance' })
  if (!a) throw new Error('no WebGPU adapter')
  const need: Limits = { maxBufferSize: 2 ** 28, maxStorageBufferBindingSize: 2 ** 27, maxComputeWorkgroupStorageSize: 32768, maxStorageBuffersPerShaderStage: 10 }
  for (const [k, n] of Object.entries(need) as [keyof Limits, number][]) if (a.limits[k] < n) throw new Error(`WebGPU ${k} is ${a.limits[k]}, needed ${n}`)
  return a.limits.maxBufferSize > need.maxBufferSize && a.limits.maxStorageBufferBindingSize > need.maxStorageBufferBindingSize
}
async function start(model: string, window: number): Promise<MLCEngine> {
  const e = new MLCEngine({ initProgressCallback: p => say({ starting: p.progress }) })
  try { await e.reload(model, { context_window_size: window }); return e } catch (x) { await e.unload().catch(() => {}); throw x }
}

/** Loads the files into the caches where the library looks for them. The library itself only counts whole files, up to 127 MB each. */
async function download(model: string) {
  const rec = prebuiltAppConfig.model_list.find(m => m.model_id === model)
  if (!rec) throw new Error(`unknown model ${model}`)
  const base = `${rec.model}/resolve/main/`, weights = await caches.open('webllm/model'), list = new URL('tensor-cache.json', base).href
  const manifest = await ((await weights.match(list)) ?? (await fetch(list))).json() as { records: { dataPath: string; nbytes: number }[] }
  const files = [{ cache: 'webllm/wasm', url: rec.model_lib, size: 6e6 }, { cache: 'webllm/model', url: new URL('tokenizer.json', base).href, size: 12.8e6 }, ...manifest.records.map(r => ({ cache: 'webllm/model', url: new URL(r.dataPath, base).href, size: r.nbytes }))]
  const got = files.map(() => 0), of = files.reduce((n, f) => n + f.size, 0)
  let told = 0
  const tell = (now = false) => { if (now || Date.now() - told > 250) { told = Date.now(); say({ got: Math.min(of, got.reduce((a, b) => a + b, 0)), of }) } }
  const one = async (i: number) => {
    const f = files[i], cache = await caches.open(f.cache)
    if (!(await cache.match(f.url))) for (let attempt = 1; ; attempt++) {
      const stop = new AbortController()
      let timer = 0
      const alive = () => { clearTimeout(timer); timer = self.setTimeout(() => stop.abort(new Error('the connection stopped')), 30_000) }
      got[i] = 0; alive()
      try {
        const res = await fetch(f.url, { signal: stop.signal })
        if (!res.ok || !res.body) throw new Error(`${res.status} for ${f.url.split('/').pop()}`)
        // Stored only when complete: an interrupted stream makes put() fail.
        await cache.put(f.url, new Response(res.body.pipeThrough(new TransformStream<Uint8Array, Uint8Array>({ transform(c, out) { got[i] += c.length; alive(); tell(); out.enqueue(c) } })), { headers: { 'Content-Type': 'application/octet-stream' } }))
        break
      } catch (e) {
        if (attempt >= 4 || /quota/i.test(String(e))) throw e
        await new Promise(r => setTimeout(r, attempt * 2000))
      } finally { clearTimeout(timer) }
    }
    got[i] = f.size; tell(true)
  }
  let next = 0
  await Promise.all([0, 1, 2].map(async () => { while (next < files.length) await one(next++) }))
}

self.onmessage = async (e: MessageEvent<{ load?: string; /** The largest window to try, in tokens. */ window?: number; ask?: number; system?: string; user?: string; max?: number; /** The answer must have this form. */ schema?: object; whole?: boolean; /** Watch for loops. */ guard?: boolean; /** A second try after a loop. */ again?: boolean }>) => {
  const m = e.data
  try {
    if (m.load) {
      model = m.load; const strong = await checkChip(); await download(m.load)
      say({ starting: 0 })
      room = strong ? m.window ?? NARROW : NARROW
      try { engine = await start(m.load, room) } catch (e) {
        if (room <= NARROW) throw e
        console.warn('akademiq local, smaller window', e)
        room = NARROW; engine = await start(m.load, room)
      }
      say({ ready: true, window: room })
    }
    if (m.ask !== undefined && engine) {
      const e = engine, q = await fitPrompt({ system: m.system!, user: m.user!, max: m.max ?? 400, whole: m.whole }, room, async t => (await e.tokenize(t)).length)
      await e.resetChat()
      const parts = await e.chat.completions.create({ stream: true, messages: [{ role: 'system', content: q.system }, { role: 'user', content: q.user }], max_tokens: q.max,
        ...(m.schema ? { temperature: 0, ...(m.again ? { repetition_penalty: 1.1 } : {}), response_format: { type: 'json_object' as const, schema: JSON.stringify(m.schema) } } : { temperature: 0.2, top_p: 0.9, repetition_penalty: m.again ? 1.2 : 1.1 }),
        ...(/Qwen/.test(model) ? { extra_body: { enable_thinking: false } } : {}) })
      const loops = loopWatch()
      let answer = '', loop = false
      // Read to its end after the interruption too, because only then the engine is free for the next question.
      for await (const p of parts) { const t = p.choices[0]?.delta.content ?? ''; answer += t; if (m.guard && !loop && loops(t)) { loop = true; await e.interruptGenerate() } }
      say(loop ? { ask: m.ask, loop } : { ask: m.ask, answer })
    }
  } catch (x) { say({ ask: m.ask, error: x instanceof Error ? x.message || x.name : String(x) }) }
}
