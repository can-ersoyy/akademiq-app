import { go } from './hooks'

/*
 * Moves between pages the way a browser does it for normal pages: a new page starts at the top, going back returns to
 * the place where it was left, the title of the window follows, and keyboard and screen reader continue at the heading.
 */

/** Written into the entry of the browser history. `n`: how many pages of akademiq are behind it, `from`: the last of them. */
interface Stand { k: string; n: number; from: string }
const PLACES = 'akademiq-places', first = document.title
const hash = () => location.hash.slice(1) || '/'
const read = (): Record<string, number> => { try { return JSON.parse(sessionStorage.getItem(PLACES) ?? '{}') } catch { return {} } }
let places = read(), path = hash(), now: Stand = { k: '', n: 0, from: '' }, stop = () => {}, wait = 0

/** The tabs of a course are one page, and so are the parts of the analytics. */
export function pageOf(route: string): string {
  const [, a, id, b] = route.split('/')
  return a === 'c' && !['p', 'a', 't', 'f', 'x', 'split', 'chapters', 'quiz', 'learn'].includes(b ?? '') ? `/c/${id}` : a === 'analytics' ? '/analytics' : route
}
const stand = () => (history.state as { akademiq?: Stand } | null)?.akademiq

function enter(start: boolean, replaced: boolean) {
  const was = path, old = now, known = stand()
  path = hash()
  now = known ?? { k: Math.random().toString(36).slice(2), n: start ? 0 : replaced ? old.n : old.n + 1, from: start ? '' : replaced ? old.from : was }
  if (!known) history.replaceState({ ...history.state, akademiq: now }, '')
  const same = !start && pageOf(path) === pageOf(was)
  if (known && places[now.k]) restore(places[now.k])
  else { stop(); if (!start && !same) scrollTo(0, 0) }
  if (!same) name(start)
}

/** The page fills up step by step from the database, so this tries again until it is long enough, or somebody moves it. */
function restore(y: number) {
  stop()
  const began = Date.now(), hands = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
  let there = 0
  const every = setInterval(() => {
    if (document.documentElement.scrollHeight - innerHeight >= y - 1) { there ||= Date.now(); if (Math.abs(scrollY - y) > 1) scrollTo(0, y) }
    if (Date.now() - began > 4000 || (there && Date.now() - there > 400)) stop()
  }, 16)
  const end = () => { clearInterval(every); for (const h of hands) removeEventListener(h, end, true); stop = () => {}; busy = false }
  for (const h of hands) addEventListener(h, end, true)
  busy = true; stop = end
}
let busy = false

/** Waits for the heading of the new page. Nobody is pulled out of a field that they are typing in. */
function name(start: boolean) {
  clearTimeout(wait)
  const before = start ? null : document.querySelector('main h1'), began = Date.now()
  const look = () => {
    const h = document.querySelector<HTMLElement>('main h1'), late = Date.now() - began
    if (!h || (h === before && late < 600)) { if (late < 5000) wait = window.setTimeout(look, 40); return }
    const text = h.textContent?.replace(/\s+/g, ' ').trim()
    document.title = h.closest('.lp') ? first : path === '/' || !text ? 'akademiq' : `${text} | akademiq`
    if (start || document.activeElement?.closest('input,textarea,select,[data-dialog]')) return
    h.tabIndex = -1; h.focus({ preventScroll: true })
    // A menu that is just closing can still hold the focus.
    if (document.activeElement !== h && late < 1000) wait = window.setTimeout(look, 60)
  }
  wait = window.setTimeout(look, 0)
}

/** Goes back if the page before is the one that is wanted, so that it opens where it was left. `any`: wherever that was. */
export function back(to: string, any = false) { if (now.n > 0 && (any || pageOf(now.from) === pageOf(to))) history.back(); else go(to) }
/** The page that Back leads to. Empty if it is not a page of akademiq. */
export const cameFrom = () => (now.n > 0 ? now.from : '')

/** Has to run before the pages are drawn, so that it hears of a new address first. */
export function watchPages() {
  history.scrollRestoration = 'manual'
  const keep = () => { if (!busy) places[now.k] = scrollY }
  const save = () => { try { sessionStorage.setItem(PLACES, JSON.stringify(Object.fromEntries(Object.entries(places).slice(-200)))) } catch { /* private mode */ } }
  addEventListener('scroll', keep, { passive: true }); addEventListener('pagehide', save)
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') save() })
  // Replacing an address sends an event of our own, which names no old address.
  addEventListener('hashchange', e => enter(false, !e.oldURL))
  enter(true, false)
}
