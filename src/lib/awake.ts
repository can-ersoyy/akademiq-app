/*
 * Keeps the screen on while something is running that stops when the phone or tablet goes to sleep: every kind of AI
 * work, and imports. The browser takes the lock away whenever the app is not visible, so it is asked for again.
 */
interface Lock { released: boolean; release(): Promise<void>; addEventListener(t: 'release', f: () => void): void }
const LINGER = 4000
const busy = new Set<object>()
let lock: Lock | null = null, asking = false, later: ReturnType<typeof setTimeout> | undefined
const visible = () => typeof document !== 'undefined' && document.visibilityState === 'visible'

async function take() {
  const w = (globalThis.navigator as { wakeLock?: { request(t: 'screen'): Promise<Lock> } } | undefined)?.wakeLock
  if (!w || lock || asking || !busy.size || !visible()) return
  asking = true
  try {
    const l = lock = await w.request('screen')
    l.addEventListener('release', () => { if (lock === l) lock = null })
    if (l.released) lock = null
    // Everything ended while the browser was still answering.
    if (!busy.size) drop()
  } catch { /* Not now, for example to save power. The next tap or return to the app asks again. */ } finally { asking = false }
}
/** Steps follow each other closely, so the lock stays a moment longer instead of coming and going. */
function drop() { clearTimeout(later); later = setTimeout(() => { if (busy.size) return; const l = lock; lock = null; void l?.release().catch(() => {}) }, LINGER) }

/** Keeps the screen on until the returned function is called. */
export function stayAwake(): () => void {
  const me = {}
  busy.add(me); void take()
  return () => { if (busy.delete(me) && !busy.size) drop() }
}
/** Keeps the screen on while this runs. */
export async function awakeFor<T>(job: () => Promise<T>): Promise<T> { const done = stayAwake(); try { return await job() } finally { done() } }

if (typeof document !== 'undefined') for (const e of ['visibilitychange', 'pointerdown']) document.addEventListener(e, () => void take(), { passive: true })
