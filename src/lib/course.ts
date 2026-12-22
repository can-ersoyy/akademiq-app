import type { FileRec, Marker, PageBand } from './types'
import { matchMarker, slicesOf } from './split'
import { pdfOf } from './pdf'
import type { PageSpec } from '../pen/surface'

export const pretty = (name: string) => name.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/_+/g, ' ')
  .replace(/\b(Angabe|Aufgabenstellung)\b/g, '').replace(/Uebung/g, 'Übung').replace(/uebung/g, 'übung').replace(/Loesung/g, 'Lösung').replace(/\s*-\s*$/, '').replace(/\s+/g, ' ').trim()

/** Practice problems that AI wrote. They have text instead of PDF pages. */
export const PRACTICE = 'text/x-practice'
export const isPractice = (f: FileRec) => f.mime === PRACTICE

export interface Problem { key: string; file: FileRec; marker: Marker; index: number }

/** Problems of a sheet. A sheet without recognised problems counts as one. */
export function problemsOf(file: FileRec): Problem[] {
  const list = file.markers.map((marker, index) => ({ key: `${file.id}/${marker.id}`, file, marker, index })).filter(p => !p.marker.skip)
  const whole: Problem = { key: `${file.id}/all`, file, index: -1, marker: { id: 'all', label: '', title: 'Whole sheet', points: null, page: 1, y: 0 } }
  return !list.length ? [whole] : file.whole ? [...list, whole] : list
}

export const pageInk = (f: FileRec, page: number) => `p:${f.courseId}:${f.sha}:${page}`
export const workInk = (problemKey: string, n: number) => `w:${problemKey}:${n}`

/** Sizes of the pages from..to. Books are long, so only what is needed gets opened. */
async function sizes(sha: string, from = 1, to = Infinity): Promise<Map<number, { w: number; h: number }>> {
  const pdf = await pdfOf(sha), out = new Map<number, { w: number; h: number }>()
  for (let i = Math.max(1, from); i <= Math.min(pdf.numPages, to); i++) { const v = (await pdf.getPage(i)).getViewport({ scale: 1 }); out.set(i, { w: v.width, h: v.height }) }
  return out
}

export async function wholeFile(f: FileRec): Promise<PageSpec[]> {
  if (isPractice(f)) return []
  return [...(await sizes(f.sha, f.part?.from, f.part?.to))].map(([page, s]) => ({ ...s, key: pageInk(f, page), pdf: { sha: f.sha, page } }))
}
export async function regionOf(f: FileRec, index: number): Promise<PageSpec[]> {
  if (index < 0 || !f.markers.length || isPractice(f)) return wholeFile(f)
  const count = f.part?.to ?? (await pdfOf(f.sha)).numPages
  const bands: PageBand[] = Array.from({ length: count }, (_, i) => f.bands[i] ?? { top: 0, bottom: 1 })
  const cuts = slicesOf(f.markers, index, bands), all = await sizes(f.sha, cuts[0].page, cuts[cuts.length - 1].page)
  return cuts.filter(s => all.has(s.page)).map(s => ({ ...all.get(s.page)!, key: pageInk(f, s.page), y0: s.y0, y1: s.y1, pdf: { sha: f.sha, page: s.page }, gap: 4 }))
}
/** The part of a solution or hint file that belongs to a problem. null: this file does not cover it. */
export async function answerOf(p: Problem, answer: FileRec): Promise<PageSpec[] | null> {
  if (answer.mime !== 'application/pdf') return null
  if (p.index < 0 || !answer.markers.length) return wholeFile(answer)
  const at = matchMarker(p.marker.label, p.file.markers, answer.markers)
  return at < 0 ? null : regionOf(answer, at)
}
