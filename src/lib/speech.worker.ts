// Runs a tiny Whisper on this device: it hears what is said and writes it down. Only this file knows the library.
let pipe: ((audio: Float32Array, o: object) => Promise<{ text?: string }>) | null = null
const say = (m: object) => (self as unknown as Worker).postMessage(m)

self.onmessage = async (e: MessageEvent<{ load?: boolean; ask?: number; audio?: Float32Array; lang?: string }>) => {
  const m = e.data
  try {
    if (m.load) {
      const { pipeline, env } = await import('@huggingface/transformers')
      env.allowLocalModels = false
      pipe = (await (pipeline as (kind: string, id: string, o?: object) => Promise<any>)('automatic-speech-recognition', 'onnx-community/whisper-tiny', {
        dtype: 'q8', device: 'wasm',
        progress_callback: (p: { status: string; loaded?: number; total?: number }) => { if (p.status === 'progress' && p.total) say({ got: p.loaded, of: p.total }) },
      })) as typeof pipe
      say({ ready: true })
    }
    if (m.ask !== undefined && pipe) {
      const r = await pipe(m.audio!, { language: m.lang || undefined, task: 'transcribe', return_timestamps: false })
      say({ ask: m.ask, answer: (r.text ?? '').trim() })
    }
  } catch (x) { say({ ask: m.ask, error: x instanceof Error ? x.message || x.name : String(x) }) }
}
