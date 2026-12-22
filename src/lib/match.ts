import type { FileRec } from './types'

/*
 * Makes sure that a text belongs to the problem under which it is saved. AI models like to use the number
 * that is printed on the sheet, so problems are asked for by codes that no sheet uses, and every answer
 * is compared with the words that the PDF has at that place.
 */
export const CODE = 701

const words = (s: string) => new Set(s.replace(/\\(?:begin|end)\{[^}]*\}|\\[a-zA-Z]+|!\[[^\]]*\]\([^)]*\)/g, ' ').toLowerCase().replace(/([a-zäöüß])-\s*\n\s*([a-zäöüß])/g, '$1$2').match(/[a-zäöüß]{4,}/g) ?? [])
/** 0: no words in common, 1: the same words. */
export function likeness(a: string, b: string): number {
  const x = words(a), y = words(b)
  if (!x.size || !y.size) return 0
  let n = 0
  for (const w of x) if (y.has(w)) n++
  return n / Math.sqrt(x.size * y.size)
}
/** True if the text clearly belongs to another place than `own`. Scans have no words, so there it stays false. */
export function misplaced(text: string, places: string[], own: number): boolean {
  if (words(text).size < 5) return false
  const mine = likeness(text, places[own] ?? ''), other = Math.max(0, ...places.filter((_, i) => i !== own).map(p => likeness(text, p)))
  return other >= 0.5 && other - mine >= 0.2
}
/** Finds the block of each wanted problem. `places` are the words at each wanted problem. */
export function assign<T extends { text: string }>(blocks: Map<number, T>, places: string[]): (T | undefined)[] {
  const out = places.map((_, i) => blocks.get(CODE + i)), free = [...blocks].filter(([n]) => n < CODE || n >= CODE + places.length).map(([, b]) => b)
  if (places.length === 1 && !out[0] && free.length === 1) return free
  for (const b of free) {
    const scores = places.map((p, i) => (out[i] ? 0 : likeness(b.text, p))), best = scores.indexOf(Math.max(...scores))
    if (scores[best] >= 0.5 && !misplaced(b.text, places, best)) out[best] = b
  }
  return out
}

/** Where a problem lies on the sheet. When its borders are moved, its text has to be written again. */
export function areaOf(f: FileRec, index: number): string {
  return index < 0 || !f.markers[index] ? 'all' : [f.markers[index], f.markers[index + 1]].map(m => (m ? `${m.page}:${m.y.toFixed(2)}` : 'end')).join('-')
}
