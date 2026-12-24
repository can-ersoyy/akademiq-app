// Runs a tiny Whisper on this device: it hears what is said and writes it down. Only this file knows the library.
// The engine comes from this app. Its library would load it from another server, which the rules of the page do not allow.
import engine from '../../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.mjs?url'
import wasm from '../../node_modules/@huggingface/transformers/dist/ort-wasm-simd-threaded.jsep.wasm?url'
let pipe: ((audio: Float32Array, o: object) => Promise<{ text?: string }>) | null = null
const say = (m: object) => (self as unknown as Worker).postMessage(m)

self.onmessage = async (e: MessageEvent<{ load?: boolean; ask?: number; audio?: Float32Array; lang?: string }>) => {
  const m = e.data
  try {
    if (m.load) {
      const { pipeline, env } = await import('@huggingface/transformers')
      env.allowLocalModels = false
      env.backends.onnx.wasm!.wasmPaths = { mjs: new URL(engine, self.location.href).href, wasm: new URL(wasm, self.location.href).href }
      const files = new Map<string, [number, number]>(), sum = (i: 0 | 1) => [...files.values()].reduce((n, f) => n + f[i], 0)
      pipe = (await (pipeline as (kind: string, id: string, o?: object) => Promise<any>)('automatic-speech-recognition', 'onnx-community/whisper-tiny', {
        dtype: 'q8', device: 'wasm',
        progress_callback: (p: { status: string; file?: string; loaded?: number; total?: number }) => { if (p.status === 'progress' && p.total) { files.set(p.file ?? '', [p.loaded ?? 0, p.total]); say({ got: sum(0), of: sum(1) }) } },
      })) as typeof pipe
      say({ ready: true })
    }
    if (m.ask !== undefined && pipe) {
      const r = await pipe(m.audio!, { language: m.lang || undefined, task: 'transcribe', return_timestamps: false,
        // It hears half a minute at a time, so longer recordings are cut into pieces that overlap a little.
        ...(m.audio!.length > 29 * 16000 ? { chunk_length_s: 30, stride_length_s: 5 } : {}) })
      say({ ask: m.ask, answer: (r.text ?? '').trim() })
    }
  } catch (x) { say({ ask: m.ask, error: x instanceof Error ? x.message || x.name : String(x) }) }
}
