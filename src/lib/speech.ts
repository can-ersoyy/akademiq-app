/*
 * Experiment: speech recognition on this device, a tiny Whisper. It hears what is said without sending it to
 * any provider, and works offline. Like the AI of the settings, the choice belongs to this device only.
 */
export const SPEECH = { tiny: { name: 'Whisper tiny', id: 'onnx-community/whisper-tiny', mb: 65, about: 'Writes down what is said. Works offline, nothing leaves the device.' } } as const
export type SpeechSize = keyof typeof SPEECH

export interface Speech { size: SpeechSize | null; state: 'off' | 'loading' | 'ready' | 'asleep'; /** From 0 to 1, of the download. */ progress: number; got: number; of: number; note: string }

const PICK = 'akademiq-speech', KEY = 'akademiq-speech-on'
export type SpeechChoice = 'browser' | 'device'
let now: Speech = { size: null, state: 'off', progress: 0, got: 0, of: 0, note: '' }
try {
  if (localStorage.getItem(KEY) === SPEECH.tiny.id) { now.size = 'tiny'; now.state = 'asleep' }
} catch { /* private mode */ }
export const speechChoice = (): SpeechChoice => (typeof localStorage === 'undefined' ? 'browser' : (localStorage.getItem(PICK) as SpeechChoice | null) ?? (now.size ? 'device' : 'browser'))
export function chooseSpeech(c: SpeechChoice) { try { localStorage.setItem(PICK, c) } catch { /* private mode */ } }

const subs = new Set<() => void>()
export const speechState = () => now
export const onSpeech = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
const set = (c: Partial<Speech>) => { now = { ...now, ...c }; subs.forEach(f => f()) }
/** The model is here and can hear something at once. */
export const speechReady = () => now.state === 'ready'

let worker: Worker | null = null, n = 0, idle = 0
const waiting = new Map<number, { ok: (t: string) => void; no: (e: Error) => void }>()
let starting: Promise<void> | null = null, abort: ((e: Error) => void) | null = null
const drop = () => { abort?.(new Error('stopped')); abort = null; starting = null; worker?.terminate(); worker = null; for (const w of waiting.values()) w.no(new Error('stopped')); waiting.clear() }

// Frees the memory when nothing was heard for a while. It starts again when it is asked.
function rest() { clearTimeout(idle); idle = window.setTimeout(() => { drop(); set({ state: 'asleep', progress: 0 }) }, 180_000) }

/** Downloads the model once and turns it on. */
export function turnOnSpeech(): Promise<void> {
  if (now.state === 'ready') return Promise.resolve()
  // Asked again while it loads: the same start goes on.
  if (starting) return starting
  const p: Promise<void> = start().finally(() => { if (starting === p) starting = null })
  return (starting = p)
}
async function start(): Promise<void> {
  clearTimeout(idle); drop()
  set({ state: 'loading', progress: 0, got: 0, of: 0, note: '' })
  const w = worker = new Worker(new URL('./speech.worker.ts', import.meta.url), { type: 'module', name: 'speech' })
  try {
    await new Promise<void>((ok, no) => {
      abort = no
      w.onerror = () => no(new Error('worker'))
      w.onmessage = (e: MessageEvent<{ ready?: boolean; got?: number; of?: number; ask?: number; answer?: string; error?: string }>) => {
        const m = e.data
        if (m.got !== undefined) set({ progress: m.got / m.of!, got: Math.round(m.got / 1e5) / 10, of: Math.round(m.of! / 1e6) })
        else if (m.ready) ok()
        else if (m.ask !== undefined) { const x = waiting.get(m.ask); waiting.delete(m.ask); if (m.error !== undefined) x?.no(new Error(m.error)); else x?.ok(m.answer ?? '') }
        else no(new Error(m.error))
      }
      w.postMessage({ load: true })
    })
    try { localStorage.setItem(KEY, SPEECH.tiny.id) } catch { /* private mode */ }
    set({ size: 'tiny', state: 'ready', progress: 1 }); rest()
  } catch (e) {
    // Turned off or started anew meanwhile.
    if (worker !== w) return
    drop(); set({ state: 'off', note: `It could not be turned on. Finished parts are kept. Details: ${(e as Error).message.slice(0, 200)}` })
  }
}

/** Takes the model away again. */
export function turnOffSpeech(note = '') {
  try { localStorage.removeItem(KEY) } catch { /* private mode */ }
  clearTimeout(idle); drop(); set({ size: null, state: 'off', progress: 0, note })
  void caches.keys().then(ks => Promise.all(ks.filter(c => /transformers/i.test(c)).map(c => caches.delete(c)))).catch(() => {})
}

/** Writes down what was said. The sound is 16 kHz, one channel. */
export async function transcribe(audio: Float32Array, lang?: string): Promise<string> {
  if (!now.size) throw new Error('speech')
  // A worker that still loads ignores what it is asked, so the start is waited for.
  if (!worker || starting) await turnOnSpeech()
  if (!worker || now.state !== 'ready') throw new Error('speech')
  clearTimeout(idle)
  const id = ++n
  return await new Promise<string>((ok, no) => {
    const timer = window.setTimeout(() => { waiting.delete(id); no(new Error('speech')) }, 180_000 + audio.length / 16 * 3)
    waiting.set(id, { ok: t => { clearTimeout(timer); rest(); ok(t) }, no: e => { clearTimeout(timer); no(e) } })
    worker!.postMessage({ ask: id, audio, lang })
  }).catch(e => { drop(); set({ state: 'asleep', progress: 0 }); throw e })
}
