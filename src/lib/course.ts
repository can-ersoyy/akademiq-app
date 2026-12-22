import type { FileRec, Marker, PageBand } from './types'
import { matchMarker, slicesOf } from './split'
import { pdfOf } from './pdf'
import type { PageSpec } from '../pen/surface'

export const pretty = (name: string) => name.replace(/\.[a-z0-9]{1,5}$/i, '').replace(/_+/g, ' ')
  .replace(/\b(Angabe|Aufgabenstellung)\b/g, '').replace(/Uebung/g, 'Übung').replace(/uebung/g, 'übung').replace(/Loesung/g, 'Lösung').replace(/\s*-\s*$/, '').replace(/\s+/g, ' ').trim()

export interface Problem { key: string; file: FileRec; marker: Marker; index: number }

/** Problems of a sheet. A sheet without recognised problems counts as one. */
export function problemsOf(file: FileRec): Problem[] {
  const list = file.markers.map((marker, index) => ({ key: `${file.id}/${marker.id}`, file, marker, index })).filter(p => !p.marker.skip)
  if (list.length) return list
  return [{ key: `${file.id}/all`, file, index: -1, marker: { id: 'all', label: '', title: 'Whole sheet', points: null, page: 1, y: 0 } }]
}

export const pageInk = (f: FileRec, page: number) => `p:${f.courseId}:${f.sha}:${page}`
export const workInk = (problemKey: string, n: number) => `w:${problemKey}:${n}`

async function sizes(sha: string): Promise<{ w: number; h: number }[]> {
  const pdf = await pdfOf(sha)
  const out: { w: number; h: number }[] = []
  for (let i = 1; i <= pdf.numPages; i++) { const v = (await pdf.getPage(i)).getViewport({ scale: 1 }); out.push({ w: v.width, h: v.height }) }
  return out
}

export async function wholeFile(f: FileRec): Promise<PageSpec[]> {
  return (await sizes(f.sha)).map((s, i) => ({ ...s, key: pageInk(f, i + 1), pdf: { sha: f.sha, page: i + 1 } }))
}
export async function regionOf(f: FileRec, index: number): Promise<PageSpec[]> {
  const all = await sizes(f.sha)
  if (index < 0 || !f.markers.length) return wholeFile(f)
  const bands: PageBand[] = all.map((_, i) => f.bands[i] ?? { top: 0, bottom: 1 })
  return slicesOf(f.markers, index, bands).filter(s => all[s.page - 1]).map(s => ({ ...all[s.page - 1], key: pageInk(f, s.page), y0: s.y0, y1: s.y1, pdf: { sha: f.sha, page: s.page }, gap: 4 }))
}
/** The part of a solution or hint file that belongs to a problem. null: this file does not cover it. */
export async function answerOf(p: Problem, answer: FileRec): Promise<PageSpec[] | null> {
  if (answer.mime !== 'application/pdf') return null
  if (p.index < 0 || !answer.markers.length) return wholeFile(answer)
  const at = matchMarker(p.marker.label, p.file.markers, answer.markers)
  return at < 0 ? null : regionOf(answer, at)
}
