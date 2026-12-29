import { backend } from './backend'
import * as db from './db'
import { isPractice } from './course'
import { pdfOf } from './pdf'
import { readText } from './pdftext'
import { freshIds } from './match'
import { readStarts } from './parse'
import { findBands, introOf, slug, splitProblems, type DocText } from './split'
import { syncSoon } from './sync'
import { shoot } from './writer'
import type { FileRec, Marker } from './types'

const title = (s: string) => (s.length > 70 ? s.slice(0, s.lastIndexOf(' ', 68)) + '…' : s)

/** Asks the AI where the problems start. It answers with line numbers, or with heights on scanned pages. */
export async function askWhere(file: FileRec, lang: 'de' | 'en', doc: DocText, model?: string): Promise<Marker[]> {
  const bands = findBands(doc), lines = doc.lines.filter(l => l.text.trim()).slice(0, 2500)
  const bare = Array.from({ length: Math.min(doc.pages, 60) }, (_, i) => i + 1).filter(p => lines.filter(l => l.page === p).length < 3).slice(0, 24)
  const images: string[] = []
  for (const p of bare) images.push(await shoot({ sha: file.sha, page: p }, 1000, 0.6))
  let page = 0
  const text = lines.map((l, i) => `${l.page !== page ? `--- page ${(page = l.page)}\n` : ''}L${i + 1}: ${l.text.slice(0, 110)}`).join('\n')
  const r = await backend.ai({ mode: 'split', lang, title: file.name, context: text || 'There is no text. See the images.', labels: bare.map(p => `page ${p}`), ...(model ? { model } : {}) }, images)
  const seen = new Set<string>()
  return readStarts(r.text).flatMap((s): Marker[] => {
    const l = s.line ? lines[s.line - 1] : undefined, p = l?.page ?? (s.image ? bare[s.image - 1] : 0)
    if (!p) return []
    let id = slug(s.label) || 'p'; while (seen.has(id)) id += 'x'
    seen.add(id)
    const top = bands[p - 1].top
    return [{ id, label: s.label, title: title(s.title), points: s.points, page: p, y: Math.max(top, l ? l.top - 0.008 : (s.at ?? 0) / 1000 - 0.01) }]
  }).sort((a, b) => a.page - b.page || a.y - b.y)
}

/** The keys of all problems of a course with something of the person on them, or something the AI made for them. */
export async function workedOn(courseId: string): Promise<Set<string>> {
  const [ink, typed, checks, hints, solutions, progress, terms] = await Promise.all([db.list('ink', courseId), db.list('typed', courseId), db.list('check', courseId), db.list('hint', courseId), db.list('aisolution', courseId), db.list('progress', courseId), db.list('term', courseId)])
  return new Set([...ink.filter(i => i.strokes.length && i.id.startsWith('w:')).map(i => i.id.slice(2, i.id.lastIndexOf(':'))), ...typed.filter(t => (t.text.trim() || t.code?.trim()) && t.id.includes('/')).map(t => t.id), ...checks.map(c => c.problemId), ...hints.filter(h => h.list.length).map(h => h.id), ...solutions.map(s => s.id), ...progress.filter(p => p.status !== 'open' || p.pages > 0).map(p => p.id), ...terms.map(t => t.place.split('/').slice(0, 2).join('/'))])
}
/** True if the person already worked on the sheet as a whole. That page then stays next to the new problems. */
export async function usedWhole(file: FileRec): Promise<boolean> { return (await workedOn(file.courseId)).has(`${file.id}/all`) }

/** True while files of the course are still being sorted, on this device and not since yesterday. */
export async function importing(courseId: string): Promise<boolean> { const job = await db.meta<{ at: number } | null>(`import:${courseId}`); return !!job && Date.now() - job.at < 24 * 3_600_000 }

const split = (f: FileRec) => f.markers.some(m => !m.was)
export const unsplit = (f: FileRec) => f.mime === 'application/pdf' && !isPractice(f) && !f.deleted && !f.replacedBy && ['exercise', 'exam', 'solution'].includes(f.category) && !split(f) && !f.splitByHand

const running = new Map<string, Promise<number>>()
/** Separates a sheet into problems, by its printed numbers or else with AI. Returns how many there are. */
export function separate(fileId: string, ai: boolean, model?: string): Promise<number> {
  if (!running.has(fileId)) running.set(fileId, run(fileId, ai, model).finally(() => running.delete(fileId)))
  return running.get(fileId)!
}
async function run(fileId: string, ai: boolean, model?: string): Promise<number> {
  const file = await db.get('file', fileId), course = file && await db.get('course', file.courseId)
  if (!file || !course || !unsplit(file)) return file?.markers.length ?? 0
  const doc = await readText(await pdfOf(file.sha)), bands = findBands(doc)
  let markers = splitProblems(doc, bands)
  if (!markers.length) { if (!ai) return 0; markers = await askWhere(file, course.lang, doc, model) }
  if (markers.length < 2 && file.category !== 'solution') markers = markers.filter(m => m.points !== null || m.title)
  const whole = markers.length > 0 && await usedWhole(file)
  // Problems of an earlier version keep their ids, so the new ones need others.
  const taken = new Set((await db.list('file', file.courseId)).filter(f => f.replacedBy === fileId).concat(file).flatMap(f => f.markers.map(m => m.id)))
  markers = freshIds(markers, taken, file.sha)
  await db.update('file', fileId, f => (!f || f.sha !== file.sha || split(f) || f.splitByHand ? f! : { ...f, markers: [...markers, ...f.markers], bands: bands.length ? bands : f.bands, intro: introOf(doc, markers, bands), splitTried: f.sha, ...(whole ? { whole: true } : {}) }))
  // The topics still know the sheet as one problem. Its problems now find their own topics.
  if (markers.length && file.category !== 'solution' && await db.get('plan', file.courseId)) await db.update('plan', file.courseId, p => ({ ...p!, known: (p!.known ?? p!.topics.flatMap(t => [...t.sources.map(s => s.fileId), ...t.problems.map(k => k.slice(0, k.indexOf('/')))])).filter(k => k !== fileId), topics: p!.topics.map(t => ({ ...t, problems: t.problems.filter(k => k !== `${fileId}/all` || whole) })) }))
  syncSoon()
  return markers.filter(m => !m.skip).length
}
