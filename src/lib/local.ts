import { Capacitor } from '@capacitor/core'

/*
 * Experiment: a small AI that runs on this device. It explains terms without internet and without using up
 * requests. Everything else needs to read images, which small models cannot do well enough.
 * The choice belongs to the device and is never synced.
 */
export const MODELS = {
  small: { name: 'Small', id: 'Qwen3.5-0.8B', gb: 0.5, about: 'For most tablets. Knows less and makes more mistakes.' },
  larger: { name: 'Larger', id: 'Qwen3.5-2B', gb: 1.1, about: 'Better answers. Needs a newer device with 8 GB of memory or more.' },
} as const
export type Size = keyof typeof MODELS
export interface Local { size: Size | null; state: 'off' | 'loading' | 'ready' | 'asleep'; progress: number; note: string }

const KEY = 'akademiq-local', TRY = 'akademiq-local-try'
const saved = (typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY)) as Size | null
let now: Local = { size: saved && MODELS[saved] ? saved : null, state: saved ? 'asleep' : 'off', progress: 0, note: '' }
const subs = new Set<() => void>()
export const localState = () => now
export const onLocal = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
const set = (c: Partial<Local>) => { now = { ...now, ...c }; subs.forEach(f => f()) }

type Gpu = { requestAdapter(): Promise<{ features: { has(n: string): boolean } } | null> }
/** Half precision needs less memory, but not every graphics chip has it. null: this device cannot do it. */
async function precision(): Promise<'f16' | 'f32' | null> {
  const gpu = (navigator as { gpu?: Gpu }).gpu
  if (!gpu || Capacitor.isNativePlatform()) return null
  const a = await gpu.requestAdapter().catch(() => null)
  return a ? (a.features.has('shader-f16') ? 'f16' : 'f32') : null
}
export const canRun = async () => (await precision()) !== null

let worker: Worker | null = null, loading: Promise<void> | null = null, n = 0, idle = 0
const waiting = new Map<number, { ok: (t: string) => void; no: (e: Error) => void }>()
function sleep() {
  worker?.terminate(); worker = null; loading = null; clearTimeout(idle)
  for (const w of waiting.values()) w.no(new Error('stopped')); waiting.clear()
  set({ state: now.size ? 'asleep' : 'off', progress: 0 })
}
function wake(size: Size): Promise<void> {
  return loading ??= (async () => {
    set({ state: 'loading', progress: 0, note: '' })
    const p = await precision()
    if (!p) throw new Error('unsupported')
    // If the browser is killed for lack of memory, this mark is still there next time.
    localStorage.setItem(TRY, '1')
    const w = worker = new Worker(new URL('./local.worker.ts', import.meta.url), { type: 'module', name: 'local' })
    await new Promise<void>((ok, no) => {
      w.onerror = () => no(new Error('worker'))
      w.onmessage = (e: MessageEvent<{ ready?: boolean; progress?: number; ask?: number; answer?: string; error?: string }>) => {
        const m = e.data
        if (m.progress !== undefined) set({ progress: m.progress })
        else if (m.ready) ok()
        else if (m.ask !== undefined) { const x = waiting.get(m.ask); waiting.delete(m.ask); if (m.error !== undefined) x?.no(new Error(m.error)); else x?.ok(m.answer ?? '') }
        else no(new Error(m.error))
      }
      w.postMessage({ load: `${MODELS[size].id}-q4${p}_1-MLC` })
    })
    localStorage.removeItem(TRY)
    set({ state: 'ready', progress: 1 })
  })().catch(e => { localStorage.removeItem(TRY); console.warn('akademiq local', e); sleep(); throw e })
}

/** Downloads the model once and turns it on. */
export async function turnOn(size: Size): Promise<void> {
  sleep()
  const room = await navigator.storage?.estimate?.().catch(() => null)
  // Courses and handwriting live in the same storage, so a model may never fill it up.
  if (room?.quota && room.quota - (room.usage ?? 0) < (MODELS[size].gb * 2 + 1) * 1e9) { set({ note: 'There is not enough free space on this device.' }); return }
  await navigator.storage?.persist?.().catch(() => false)
  try { await wake(size); localStorage.setItem(KEY, size); set({ size }); rest() } catch (e) {
    if ((e as Error).message === 'stopped') return
    set({ note: (e as Error).message === 'unsupported' ? 'The browser on this device cannot run it.' : navigator.onLine ? 'It could not be started. The device may have too little memory, or the download was interrupted.' : 'You are offline. The download needs the internet once.' })
  }
}
/** Removes the model. The library keeps it in caches of its own, apart from the courses. */
export async function turnOff(note = '') {
  localStorage.removeItem(KEY); localStorage.removeItem(TRY); set({ size: null, note }); sleep()
  for (const c of await caches.keys()) if (c.startsWith('webllm/')) await caches.delete(c)
}
// Frees the memory when nothing was asked for a while.
function rest() { clearTimeout(idle); idle = window.setTimeout(sleep, 180_000) }

/** Asks the model on this device. null: it is off, failed or took too long, so the large AI should answer. */
export async function askLocal(system: string, user: string): Promise<{ text: string; model: string } | null> {
  const size = now.size
  if (!size) return null
  if (localStorage.getItem(TRY) && !loading) { await turnOff('It was turned off because the browser stopped while it started. This device may have too little memory.'); return null }
  let late = 0
  try {
    const text = await Promise.race([
      wake(size).then(() => new Promise<string>((ok, no) => { const id = ++n; waiting.set(id, { ok, no }); worker!.postMessage({ ask: id, system, user }) })),
      new Promise<string>((_, no) => { late = window.setTimeout(() => no(new Error('slow')), 90_000) }),
    ])
    rest()
    const t = text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim()
    return t.length > 20 ? { text: t, model: `device:${MODELS[size].id}` } : null
  } catch (e) { console.warn('akademiq local', e); sleep(); return null } finally { clearTimeout(late) }
}
