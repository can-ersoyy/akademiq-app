import type { FileRec, Marker, PageBand } from './types'
import { matchMarker, slicesOf } from './split'
import { pdfOf } from './pdf'
import { solutionPath } from './classify'
import type { PageSpec } from '../pen/surface'

export const pretty = (name: string) => name.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/_+/g, ' ')
  .replace(/\b(Angabe|Aufgabenstellung)\b/g, '').replace(/Uebung/g, 'Übung').replace(/uebung/g, 'übung').replace(/Loesung/g, 'Lösung').replace(/\s*-\s*$/, '').replace(/\s+/g, ' ').trim()

/** Practice problems that AI wrote. They have text instead of PDF pages. */
export const PRACTICE = 'text/x-practice'
export const isPractice = (f: FileRec) => f.mime === PRACTICE

/** Plain text, like the README of a programming exercise. It has no pages either. */
export const isText = (f: FileRec) => f.mime === 'text/plain'

/** What a starter file is written in, by its ending. null: it does not say. */
const STARTERS: Record<string, string | null> = { tla: 'TLA+', cfg: null, zig: 'Zig', py: 'Python', c: 'C', h: 'C', cpp: 'C++', java: 'Java', rs: 'Rust', ts: 'TypeScript', js: 'JavaScript', sql: 'SQL', hs: 'Haskell' }
const endingOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase() ?? ''
export const languageOfFile = (name: string) => STARTERS[endingOf(name)] ?? null
/** Code that came with a sheet: its handouts and the code files next to it. Never a solution. */
export const startersOf = (file: FileRec, files: FileRec[]) => files.filter(f => isText(f) && endingOf(f.name) in STARTERS && !f.deleted && !f.replacedBy && f.category !== 'solution' && !solutionPath(f.path)
  && (f.forId === file.id || (!f.forId && !!file.folder && f.folder === file.folder && f.category !== 'note'))).sort((a, b) => a.name.localeCompare(b.name))

export interface Problem { key: string; file: FileRec; marker: Marker; index: number }

/** Problems of a sheet. A sheet without recognised problems counts as one. */
export function problemsOf(file: FileRec): Problem[] {
  const list = file.markers.map((marker, index) => ({ key: `${file.id}/${marker.id}`, file, marker, index })).filter(p => !p.marker.skip)
  const whole: Problem = { key: `${file.id}/all`, file, index: -1, marker: { id: 'all', label: '', title: 'Whole sheet', points: null, page: 1, y: 0 } }
  return !list.length ? [whole] : file.whole ? [...list, whole] : list
}

export const pageInk = (f: FileRec, page: number) => `p:${f.courseId}:${f.sha}:${page}`
export const workInk = (problemKey: string, n: number) => `w:${problemKey}:${n}`

type Size = { w: number; h: number }
/** Sizes that are known already. They belong to the content of a file, so they never change. */
const known = new Map<string, Map<number, Size>>()
/** Pages that are asked for at the same time. More only fill the queue of pdf.js, and a phone then has to wait for them. */
const AT_ONCE = 24
/** Sizes of the pages from..to. Books are long, so only what is needed gets opened. */
async function sizes(sha: string, from = 1, to = Infinity): Promise<Map<number, Size>> {
  const pdf = await pdfOf(sha), first = Math.max(1, from), last = Math.min(pdf.numPages, to)
  const have = known.get(sha) ?? new Map<number, Size>()
  known.delete(sha); known.set(sha, have)
  if (known.size > 30) known.delete(known.keys().next().value!)
  let next = first
  const work = async () => { while (next <= last) { const i = next++; if (!have.has(i)) { const v = (await pdf.getPage(i)).getViewport({ scale: 1 }); have.set(i, { w: v.width, h: v.height }) } } }
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, Math.max(0, last - first + 1)) }, work))
  const out = new Map<number, Size>()
  for (let i = first; i <= last; i++) out.set(i, have.get(i)!)
  return out
}

export async function wholeFile(f: FileRec): Promise<PageSpec[]> {
  if (isPractice(f) || isText(f)) return []
  return [...(await sizes(f.sha, f.part?.from, f.part?.to))].map(([page, s]) => ({ ...s, key: pageInk(f, page), pdf: { sha: f.sha, page } }))
}
export async function regionOf(f: FileRec, index: number): Promise<PageSpec[]> {
  const was = f.markers[index]?.was
  if (was) { const all = await sizes(was.sha, was.slices[0]?.page, was.slices.at(-1)?.page); return was.slices.filter(s => all.has(s.page)).map(s => ({ ...all.get(s.page)!, key: pageInk({ ...f, sha: was.sha }, s.page), y0: s.y0, y1: s.y1, pdf: { sha: was.sha, page: s.page }, gap: 4 })) }
  if (index < 0 || !f.markers.length || isPractice(f)) return wholeFile(f)
  const count = f.part?.to ?? (await pdfOf(f.sha)).numPages
  const bands: PageBand[] = Array.from({ length: count }, (_, i) => f.bands[i] ?? { top: 0, bottom: 1 })
  const cuts = slicesOf(f.markers, index, bands), all = await sizes(f.sha, cuts[0].page, cuts[cuts.length - 1].page)
  return cuts.filter(s => all.has(s.page)).map(s => ({ ...all.get(s.page)!, key: pageInk(f, s.page), y0: s.y0, y1: s.y1, pdf: { sha: f.sha, page: s.page }, gap: 4 }))
}
/** The part of a solution or hint file that belongs to a problem. null: this file does not cover it. */
export async function answerOf(p: Problem, answer: FileRec): Promise<PageSpec[] | null> {
  if (answer.mime !== 'application/pdf' || p.marker.was) return null
  if (p.index < 0 || !answer.markers.length) return wholeFile(answer)
  const at = matchMarker(p.marker, p.file.markers, answer.markers)
  return at < 0 ? null : regionOf(answer, at)
}
