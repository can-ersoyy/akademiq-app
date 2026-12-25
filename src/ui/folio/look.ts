import { useSyncExternalStore } from 'react'
import { useLook } from '../../lib/theme'

/*
 * Folio is a third way to build the pages, not only to colour them. Everything that differs in more than CSS asks here,
 * so that the other two designs keep their pages exactly as they are.
 */
export const useFolio = () => useLook().design === 'folio'

const lists = new Map<string, MediaQueryList>()
const media = (q: string) => { if (!lists.has(q)) lists.set(q, matchMedia(q)); return lists.get(q)! }
export const useMedia = (q: string) => useSyncExternalStore(f => { const m = media(q); m.addEventListener('change', f); return () => m.removeEventListener('change', f) }, () => media(q).matches)
/** Wide enough for the spine. Below, its links are in a bar at the bottom. The same numbers are in styles/folio.css. */
export const SPINE = '(min-width:761px)'
/** Wide enough for the contents beside the page. Below, they open in front of it. */
export const DOCK = '(min-width:1100px)'
/** Wide enough for a margin beside the page, without and with the contents. The class `roomy` says so to the styles. */
export const MARGIN = '(min-width:1020px)', MARGIN_BESIDE = '(min-width:1280px)'

/** Three kinds of pages remember on their own if the contents are open. They start closed on the desk, where every bit of width counts, and on the main page, which is a list of all courses itself. */
export type Place = 'home' | 'page' | 'desk'
const KEY = 'akademiq-contents', subs = new Set<() => void>()
const START: Record<Place, boolean> = { home: false, page: true, desk: false }
const read = () => { try { return { ...START, ...JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<typeof START> } } catch { return START } }
let now = read()
export const contentsOpen = (at: Place) => now[at]
export function setContents(at: Place, open: boolean) { now = { ...now, [at]: open }; try { localStorage.setItem(KEY, JSON.stringify(now)) } catch { /* private mode */ } subs.forEach(f => f()) }
const useOpen = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => now)
/** If the contents stand beside the page now. */
export function useDocked(at: Place): boolean { const open = useOpen()[at], room = useMedia(DOCK); return useFolio() && room && open }

/** While something runs that leaving would break off, such as making a course, everything around the page is out of reach. */
let holds = 0
export const hold = () => { holds++; subs.forEach(f => f()); return () => { holds--; subs.forEach(f => f()) } }
export const useHeld = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => holds > 0)
