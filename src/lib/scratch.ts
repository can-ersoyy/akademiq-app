import type { Seat } from './seat'

/*
 * The scratchpad: a small sheet for side calculations, beside the text and the questions of a course. Every course has
 * one. It is ordinary ink with a key of its own, so it is saved and synced like all writing, but belongs to no problem.
 */
export const scratchKey = (courseId: string) => `s:${courseId}:0`
/** Half as wide as a page of the desk, so that writing has a normal size in a small window. */
export const SHEET = { w: 500, h: 1800 }

/** Pages that have paper of their own, or where something else fills the screen. */
const WITHOUT = ['p', 'f', 'a', 'x', 'split', 'chapters', 'link']
/** The course whose scratchpad can be opened at this address, or ''. */
export function scratchOf(route: string): string {
  const [, a, courseId, b] = route.split('/').map(s => { try { return decodeURIComponent(s) } catch { return s } })
  return a === 'c' && courseId && !WITHOUT.includes(b) ? courseId : ''
}

interface State { open: boolean; /** Where the bubble of aka sits. The one of the scratchpad is under it. */ seat: Seat | null }
let now: State = { open: false, seat: null }
const subs = new Set<() => void>()
const set = (s: Partial<State>) => { now = { ...now, ...s }; subs.forEach(f => f()) }
export const scratchState = () => now
export const onScratch = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const openScratch = (open: boolean) => { if (open !== now.open) set({ open }) }
export const tellSeat = (seat: Seat) => { if (seat.x !== now.seat?.x || seat.y !== now.seat?.y) set({ seat }) }
