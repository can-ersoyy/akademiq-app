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
  set({ state: 'loading', progress: 0, note: '' })
  // Asked first, because some browsers give more room to a site that may keep its data.
  await navigator.storage?.persist?.().catch(() => false)
  const room = await navigator.storage?.estimate?.().catch(() => null), free = room?.quota ? room.quota - (room.usage ?? 0) : Infinity
  // Courses and handwriting live in the same storage, so a model may never fill it up. Parts of an earlier download count as used.
  if (free < (MODELS[size].gb + 0.3) * 1e9 && !(await parts())) { set({ state: 'off', note: `The browser gives this website only ${(free / 1e9).toFixed(1)} GB more, and ${(MODELS[size].gb + 0.3).toFixed(1)} GB are needed. This is a limit of the browser, not the free space of your device. A private window has the least.` }); return }
  try { await wake(size); localStorage.setItem(KEY, size); set({ size }); rest() } catch (e) {
    const why = (e as Error).message
    if (why === 'stopped') return
    const full = /quota/i.test(why)
    if (full) await clear()
    set({ note: why === 'unsupported' ? 'The browser on this device cannot run it.' : full ? 'The browser ran out of room for this website. The download was removed again, your courses are untouched.' : !navigator.onLine ? 'You are offline. The download needs the internet once.' : /exceeds limit|f16|GPU|WebGPU|adapter|device/i.test(why) ? `The graphics chip of this device cannot run it. Details: ${why.slice(0, 220)}` : `It could not be started. Try again: finished parts are kept. Details: ${why.slice(0, 220)}` })
  }
}
/** Removes the model. The library keeps it in caches of its own, apart from the courses. */
export async function turnOff(note = '') {
  localStorage.removeItem(KEY); localStorage.removeItem(TRY); set({ size: null, note }); sleep()
  await clear()
}
const mine = async () => (await caches.keys()).filter(c => c.startsWith('webllm/'))
async function clear() { for (const c of await mine()) await caches.delete(c) }
const parts = async () => { for (const c of await mine()) if ((await (await caches.open(c)).keys()).length) return true; return false }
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
