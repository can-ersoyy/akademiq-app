import * as db from './db'
import { isPractice, PRACTICE, problemsOf } from './course'
import { newId } from '../pen/ink'
import { syncSoon } from './sync'
import type { CourseRec, FileRec, Level, TypesetRec } from './types'

/*
 * A mock exam: problems put together from the past exams of the course and from the practice sets that the AI
 * wrote, so that one sheet feels like the exam. Purely assembled here, without AI and without a request.
 */

export interface Part { file: FileRec; marker: string }
/** Takes problems one after the other from each source, the newest exams first, until the count is full. */
export function pick(exams: FileRec[], practice: FileRec[], count = 8): Part[] {
  const lines = [...exams, ...practice].map(f => ({ f, ps: problemsOf(f) }))
  const out: Part[] = []
  for (let i = 0; out.length < count; i++) {
    let took = false
    for (const { f, ps } of lines) if (i < ps.length && out.length < count) { out.push({ file: f, marker: ps[i].marker.id }); took = true }
    if (!took) break
  }
  return out
}

/** Puts a mock exam into the course. */
export async function buildMock(course: CourseRec, count = 8): Promise<void> {
  const files = await db.list('file', course.id)
  const exams = files.filter(f => !f.deleted && !f.replacedBy && f.category === 'exam' && !isPractice(f)).sort((a, b) => b.order - a.order)
  const practice = files.filter(f => isPractice(f) && !f.deleted && !f.replacedBy).sort((a, b) => b.order - a.order)
  const parts: MockPart[] = [], seen = new Set<string>()
  // Earlier mock exams hold copies of the same problems, and a problem without text leaves its place to the next one.
  for (const { file, marker } of pick(exams, practice, Infinity)) {
    if (parts.length >= count) break
    const p = problemsOf(file).find(x => x.marker.id === marker)!, t = await db.get('typeset', p.key)
    if (t && t.sha === file.sha && t.text && !seen.has(t.text) && seen.add(t.text)) parts.push({ ...t, points: p.marker.points, title: p.marker.title, level: p.marker.level })
  }
  if (!parts.length) throw new Error('notext')
  await keepMock(course, parts, `Mock exam, ${new Date().toLocaleDateString([], { day: 'numeric', month: 'short' })}`)
}

export type MockPart = Pick<TypesetRec, 'solutionSha' | 'text' | 'solution' | 'result' | 'doubt' | 'model'> & { /** The figures that the texts refer to. */ images?: TypesetRec['images']; points: number | null; title: string; level?: Level }
/** Saves problems as an exam of the course. `intro` is what a cover page would say. Returns the id of its file. */
export async function keepMock(course: CourseRec, parts: MockPart[], name: string, intro?: string): Promise<string> {
  const id = `mock-${newId()}`, sha = `practice-${id}`, now = await db.list('file', course.id)
  await db.put('typeset', ...parts.map((p, i): TypesetRec => ({ id: `${id}/${i + 1}`, courseId: course.id, sha, solutionSha: p.solutionSha, text: p.text, solution: p.solution, result: p.result, images: p.images ?? [], doubt: p.doubt, model: p.model, at: Date.now() })))
  await db.put('file', {
    id, courseId: course.id, path: `practice/${id}`, name, folder: course.lang === 'de' ? 'Probeprüfungen' : 'Mock exams', order: 1e6 + now.length, sha, size: 0, mime: PRACTICE,
    category: 'exam', forId: null, sortedByHand: true, bands: [], ...(intro ? { intro } : {}),
    markers: parts.map((p, i) => ({ id: `${i + 1}`, label: `${i + 1}`, title: p.title, points: p.points, page: 1, y: 0, ...(p.level ? { level: p.level } : {}) })),
  })
  syncSoon()
  return id
}
