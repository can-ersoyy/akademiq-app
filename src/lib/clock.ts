import * as db from './db'
import { newId } from '../pen/ink'

/** Without a touch, key or pen for this long, the time no longer counts as studying. */
const IDLE = 4 * 60_000
const STEP = 10_000

const pad = (n: number) => String(n).padStart(2, '0')
export const dayOf = (t: number | Date) => { const d = new Date(t); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` }

let own = ''
/** Each device counts for itself, so that syncing never has to choose between two counts. */
export function device() {
  if (own) return own
  try { own = localStorage.getItem('akademiq-device') ?? '' } catch { /* not allowed here */ }
  if (!own) { own = newId(); try { localStorage.setItem('akademiq-device', own) } catch { /* only for this start */ } }
  return own
}

/** Counts how long something is on screen and being used, and hands over the seconds now and then. Returns the way to stop. */
export function countUse(give: (seconds: number) => void, often = 300): () => void {
  let used = Date.now(), last = Date.now(), waiting = 0
  const account = db.account()
  const touch = () => { used = Date.now() }
  const save = () => {
    const seconds = Math.round(waiting / 1000)
    if (seconds < 5 || db.account() !== account) return
    waiting = 0
    give(seconds)
  }
  const tick = () => {
    const now = Date.now()
    // The upper limit keeps sleep out of the count.
    if (document.visibilityState === 'visible' && now - used < IDLE) waiting += Math.min(now - last, STEP * 2)
    last = now
    if (waiting >= often * 1000) save()
  }
  const hide = () => { if (document.visibilityState === 'hidden') { waiting += Math.min(Date.now() - last, STEP); save() } last = Date.now() }
  const events = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchmove'] as const
  for (const e of events) addEventListener(e, touch, { capture: true, passive: true })
  document.addEventListener('visibilitychange', hide)
  const every = setInterval(tick, STEP)
  return () => { tick(); save(); clearInterval(every); for (const e of events) removeEventListener(e, touch, { capture: true }); document.removeEventListener('visibilitychange', hide) }
}

/** Counts the time spent in a course. */
export const countTime = (courseId: string) => countUse(seconds => {
  const day = dayOf(Date.now()), id = `${day}:${courseId}:${device()}`
  void db.update('time', id, t => ({ id, courseId, day, seconds: (t?.seconds ?? 0) + seconds })).catch(() => {})
}, 60)
