import { CreateMLCEngine, prebuiltAppConfig, type MLCEngine } from '@mlc-ai/web-llm'

// Runs a small language model on the graphics chip of this device. Only this file knows the library.
let engine: MLCEngine | null = null, model = ''
const say = (m: object) => (self as unknown as Worker).postMessage(m)

type Limits = Record<'maxBufferSize' | 'maxStorageBufferBindingSize' | 'maxComputeWorkgroupStorageSize' | 'maxStorageBuffersPerShaderStage', number>
/** What the library needs, checked before hundreds of megabytes are loaded for nothing. */
async function checkChip() {
  const a = await (navigator as unknown as { gpu?: { requestAdapter(o: object): Promise<{ limits: Limits } | null> } }).gpu?.requestAdapter({ powerPreference: 'high-performance' })
  if (!a) throw new Error('no WebGPU adapter')
  const need: Limits = { maxBufferSize: 2 ** 28, maxStorageBufferBindingSize: 2 ** 27, maxComputeWorkgroupStorageSize: 32768, maxStorageBuffersPerShaderStage: 10 }
  for (const [k, n] of Object.entries(need) as [keyof Limits, number][]) if (a.limits[k] < n) throw new Error(`WebGPU ${k} is ${a.limits[k]}, needed ${n}`)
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

self.onmessage = async (e: MessageEvent<{ load?: string; ask?: number; system?: string; user?: string; max?: number; /** The answer must have this form. */ schema?: object }>) => {
  const m = e.data
  try {
    if (m.load) {
      model = m.load; await checkChip(); await download(m.load)
      say({ starting: 0 })
      engine = await CreateMLCEngine(m.load, { initProgressCallback: p => say({ starting: p.progress }) }, { context_window_size: 2048 })
      say({ ready: true })
    }
    if (m.ask !== undefined && engine) {
      await engine.resetChat()
      const r = await engine.chat.completions.create({ messages: [{ role: 'system', content: m.system! }, { role: 'user', content: m.user! }], temperature: m.schema ? 0 : 0.2, max_tokens: m.max ?? 400, ...(m.schema ? { response_format: { type: 'json_object' as const, schema: JSON.stringify(m.schema) } } : {}), ...(/Qwen/.test(model) ? { extra_body: { enable_thinking: false } } : {}) })
      say({ ask: m.ask, answer: r.choices[0]?.message.content ?? '' })
    }
  } catch (x) { say({ ask: m.ask, error: x instanceof Error ? x.message || x.name : String(x) }) }
}
