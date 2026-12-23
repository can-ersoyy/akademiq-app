import { slicesOf, slug, splitProblems, type DocText } from './split'
import type { FileRec, Marker, PageBand, Slice } from './types'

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
  return index < 0 || !f.markers[index] ? 'all' : [f.markers[index], f.markers[index + 1]].map(m => (m && !m.was ? `${m.page}:${m.y.toFixed(2)}` : 'end')).join('-')
}

// A new version of a sheet ------------------------------------------------

/*
 * Everything a person did hangs on the id of a problem. When a lecturer renumbers a sheet, the ids have to
 * follow the problems, so old and new ones are compared by their words. Where that is not sure, nothing is
 * guessed: the new problem starts empty, and the old one stays next to it with its own pages.
 */
export interface Version { sha: string; markers: Marker[]; bands: PageBand[]; /** Missing if the file cannot be read, for example a scan. */ doc: DocText | null }

const HEADING = /^\W*(?:(?:aufgabe|problem|exercise|question|frage|task|übungsaufgabe|uebungsaufgabe|übung|assignment|teil)\s*)?(?:(?:[a-z]{1,4}[.\s]?)?\d+(?:\.\d+)*[a-z]?)?[\s.:)\-–]*/i
/** Text without the number and the points of a problem, because these change when a sheet is renumbered. */
const bare = (s: string) => s.replace(HEADING, '').replace(/[([][^()[\]]*\d\s*(?:points?|credits?|marks?|pts?\.?|punkte?n?|pkt\.?|p\.?|be)\s*[\])]/gi, ' ').replace(/\s+/g, ' ').trim().toLowerCase()
const fullBands = (v: Pick<Version, 'bands'>, pages: number) => Array.from({ length: Math.max(pages, v.bands.length) }, (_, i) => v.bands[i] ?? { top: 0, bottom: 1 })
const at = (doc: DocText, cuts: Slice[]) => bare(cuts.flatMap(s => doc.lines.filter(l => l.page === s.page && l.top >= s.y0 - 0.002 && l.bottom <= s.y1 + 0.006)).map(l => l.text).join(' '))

/**
 * Ids that no other problem of this sheet ever had: work of another device that arrives later would land there.
 * `always`: the sheet had versions before, and nobody knows all of their ids any more. Every device finds the same ones.
 */
export function freshIds(markers: Marker[], taken: Set<string>, sha: string, always = false): Marker[] {
  const used = new Set(taken)
  return markers.map(m => {
    let id = m.id
    if (always || used.has(id)) id = `${m.id}-${sha.slice(0, 4)}`
    while (used.has(id)) id += 'x'
    used.add(id)
    return { ...m, id }
  })
}

/** Finds borders that were set by hand in the new version, by the line they stand at. null: not all of them. */
function relocate(old: Version, next: Version): Marker[] | null {
  if (!old.doc || !next.doc) return null
  const a = old.doc.lines, b = next.doc.lines, bands = fullBands(next, next.doc.pages), out: Marker[] = []
  const auto = splitProblems(old.doc, fullBands(old, old.doc.pages)), near = (x: Marker, y: Marker) => x.page === y.page && Math.abs(x.y - y.y) < 0.02
  // A heading like "Problem 3" says nothing by itself, so the line below it counts too.
  const pairOf = (lines: DocText['lines'], i: number) => `${bare(lines[i]?.text ?? '')}|${bare(lines[i + 1]?.text ?? '')}`
  const lineOf = (lines: DocText['lines'], m: Marker) => lines.findIndex(l => l.page === m.page && l.top >= m.y - 0.012 && l.text.trim().length > 3)
  for (const m of old.markers.filter(m => !m.was)) {
    const i = lineOf(a, m)
    if (i < 0) return null
    let found = b.flatMap((l, n) => (bare(l.text) === bare(a[i].text) ? [n] : []))
    if (found.length > 1 || !bare(a[i].text)) found = pairOf(a, i).length > 1 ? found.filter(n => pairOf(b, n) === pairOf(a, i)) : []
    if (found.length !== 1) return null
    const l = b[found[0]], placed: Marker = { ...m, page: l.page, y: Math.max(bands[l.page - 1].top, l.top - (a[i].top - m.y)) }, last = out.at(-1)
    if (last && (placed.page < last.page || (placed.page === last.page && placed.y <= last.y))) return null
    // The number printed there counts, unless the person had given another one.
    const printed = auto.find(x => near(x, m)), now = next.markers.find(x => near(x, placed))
    out.push(printed && now && printed.label === m.label ? { ...placed, label: now.label, points: now.points, title: m.title === printed.title ? now.title : m.title } : placed)
  }
  // Problems that are new in this version. Lines that the person had removed stay away.
  const removed = auto.filter(x => !old.markers.some(m => near(x, m))).map(x => pairOf(a, lineOf(a, x))).filter(x => x.length > 1)
  const added = next.markers.filter(x => !x.skip && !out.some(m => near(x, m)) && !removed.includes(pairOf(b, lineOf(b, x))))
  const ids = freshIds(added, new Set(old.markers.map(m => m.id)), next.sha, true)
  return [...out, ...ids].sort((x, y) => x.page - y.page || x.y - y.y)
}

/**
 * Gives the problems of a new version the ids of the old ones they continue. `lost` are the old problems
 * without a sure place. `earlier` reads versions from before, `taken` are ids that are used up already.
 */
export function follow(old: Version, next: Version, byHand: boolean, taken: Set<string>, earlier: (sha: string) => DocText | null = () => null): { markers: Marker[]; lost: Marker[] } {
  const own = old.markers.filter(m => !m.skip)
  const placed = byHand && own.some(m => !m.was) ? relocate(old, next) : null
  if (placed) return { markers: placed, lost: own.filter(m => m.was) }
  const to = next.markers.filter(m => !m.skip && !m.was)
  const before = own.map(m => { const doc = m.was ? (m.was.sha === next.sha ? next.doc : earlier(m.was.sha)) : old.doc; return doc ? at(doc, m.was?.slices ?? slicesOf(old.markers, old.markers.indexOf(m), fullBands(old, doc.pages))) : '' })
  const after = to.map(m => (next.doc ? at(next.doc, slicesOf(next.markers, next.markers.indexOf(m), fullBands(next, next.doc.pages))) : ''))
  const pair = new Map<number, number>(), free = () => ({ i: own.map((_, i) => i).filter(i => !pair.has(i)), j: to.map((_, j) => j).filter(j => ![...pair.values()].includes(j)) })
  const title = (m: Marker) => bare(m.title), only = (list: string[], x: string) => list.filter(y => y === x).length === 1
  // The same problems in the same order: only something around them changed.
  if (own.length === to.length && own.every((m, i) => !m.was && before[i] && before[i] === after[i])) own.forEach((_, i) => pair.set(i, i))
  // Word for word the same, and only once on both sheets.
  for (const i of free().i) if (/\p{L}{3}/u.test(before[i]) && only(before, before[i]) && only(after, before[i])) pair.set(i, after.indexOf(before[i]))
  // Nearly the same: clearly closer to each other than to anything else that is left.
  const rest = free(), score = new Map(rest.i.flatMap(i => rest.j.map(j => [`${i} ${j}`, likeness(before[i], after[j])] as const))), s = (i: number, j: number) => score.get(`${i} ${j}`) ?? 0
  for (const i of rest.i) for (const j of rest.j) {
    const others = Math.max(0, ...rest.j.filter(x => x !== j).map(x => s(i, x)), ...rest.i.filter(x => x !== i).map(x => s(x, j)))
    const enough = Math.min(words(before[i]).size, words(after[j]).size) >= 5 || (!!title(own[i]) && title(own[i]) === title(to[j]))
    if (enough && s(i, j) >= 0.6 && s(i, j) - others >= 0.15) pair.set(i, j)
  }
  // Without readable text there is only the title.
  const names = own.map(title), heads = to.map(title), last = free()
  for (const i of last.i) { const j = heads.indexOf(names[i]); if (!before[i] && /\p{L}{4}/u.test(names[i]) && only(names, names[i]) && only(heads, names[i]) && last.j.includes(j)) pair.set(i, j) }

  const idOf = new Map([...pair].map(([i, j]) => [to[j], own[i].id])), used = new Set([...taken, ...own.map(m => m.id)])
  const fresh = new Map(freshIds(to.filter(m => !idOf.has(m)), used, next.sha, own.length > 0).map((m, n) => [to.filter(x => !idOf.has(x))[n], m.id]))
  return { markers: next.markers.map(m => ({ ...m, id: idOf.get(m) ?? fresh.get(m) ?? m.id })), lost: own.filter((_, i) => !pair.has(i)) }
}
/** Old problems at the end of a new version, each with its own pages. */
export function keepOld(lost: Marker[], old: Version, bands: PageBand[]): Marker[] {
  const page = Math.max(1, bands.length), y = Math.max(0, (bands.at(-1)?.bottom ?? 1) - 0.02), NOTE = ' (earlier version)'
  return lost.map(m => ({ ...m, title: m.title.endsWith(NOTE) ? m.title : `${m.title}${NOTE}`.trim(), page, y, was: m.was ?? { sha: old.sha, slices: slicesOf(old.markers, old.markers.indexOf(m), fullBands(old, Math.max(m.page, ...old.markers.map(x => x.page)))) } }))
}
