import * as db from './db'
import { backend } from './backend'
import { load, flush, newId } from '../pen/ink'
import { snapshot, type PageSpec } from '../pen/surface'
import { answerOf, isPractice, regionOf, type Problem } from './course'
import type { AiSolutionRec, CheckRec, CourseRec, FileRec, Stroke } from './types'
import { syncSoon } from './sync'

export const AI_ERRORS: Record<string, string> = {
  signin: 'Sign in to use the AI check. Everything else works without an account.',
  empty: 'There is nothing to check yet. Write your solution first.',
  nokey: 'The AI is not set up yet: the server has no Gemini or OpenRouter key.',
  refused: 'The AI models refused this request. Try again, or choose another model in the admin panel.',
  daily: 'You have used up today’s AI requests. The limit resets tomorrow.',
  busy: 'All free AI models are busy right now. Your work is saved, so try again in a few minutes.',
  blocked: 'This account is paused. Ask the person who runs akademiq.',
  notext: 'This problem is still syncing to this device. Try again in a moment.',
  size: 'These pages are too large to send together.',
}
export const aiError = (e: unknown) => {
  const m = e instanceof Error ? e.message : ''
  return AI_ERRORS[m] ?? (navigator.onLine ? 'The AI could not answer. Try again in a moment.' : 'You are offline. The AI needs an internet connection.')
}

export const inside = (s: Stroke, p: PageSpec) => { const y0 = (p.y0 ?? 0) * p.h * 10, y1 = (p.y1 ?? 1) * p.h * 10; for (let i = 1; i < s.p.length; i += 3) if (s.p[i] >= y0 && s.p[i] <= y1) return true; return false }

/** Only pages that carry handwriting: from the writing area, and from the problem's own PDF region. */
export async function writtenPages(p: Problem, work: PageSpec[]): Promise<{ page: PageSpec; strokes: Stroke[] }[]> {
  await flush()
  const out: { page: PageSpec; strokes: Stroke[] }[] = []
  for (const page of [...(await regionOf(p.file, p.index)), ...work]) {
    const strokes = (await load(page.key)).filter(s => inside(s, page))
    if (strokes.length) out.push({ page, strokes })
  }
  return out
}

/** Practice problems have no pages, so the AI gets their text. */
async function asText(p: Problem) {
  if (!isPractice(p.file)) return null
  const t = await db.get('typeset', p.key)
  if (!t) throw new Error('notext')
  return { textual: true, hasSolution: true, context: `PROBLEM STATEMENT:\n${t.text}\n\nMODEL SOLUTION:\n${t.solution}` }
}
async function shots(pages: PageSpec[], max: number) { const out: string[] = []; for (const p of pages.slice(0, max)) out.push(await snapshot(p, [])); return out }

/** Sends written pages to the AI. With `exam`, the score is in points of the exam and missing parts count. */
export async function askCheck(course: CourseRec, p: Problem, mine: { page: PageSpec; strokes: Stroke[] }[], solution: FileRec | null, exam?: number) {
  const official = solution ? await answerOf(p, solution) : null
  const problem = await shots(await regionOf(p.file, p.index), 6), solved = official ? await shots(official, 8) : []
  const pages: string[] = []
  for (const m of mine.slice(0, 10)) pages.push(await snapshot(m.page, m.strokes))
  const r = await backend.ai({
    mode: 'check', lang: course.lang, title: `${p.marker.label} ${p.marker.title}`.trim(), points: exam ?? p.marker.points, exam: exam !== undefined || undefined, context: p.file.category === 'exercise' ? p.file.intro : undefined,
    hasSolution: !!solved.length, ...(await asText(p)), labels: [...problem.map(() => 'PROBLEM STATEMENT'), ...solved.map(() => 'OFFICIAL SOLUTION'), ...pages.map(() => "STUDENT'S WORK (check this)")],
  }, [...problem, ...solved, ...pages])
  return { score: r.score, good: r.good, wrong: r.wrong, summary: r.summary, model: r.model, official: !!official } as Pick<CheckRec, 'score' | 'good' | 'wrong' | 'summary' | 'model' | 'official'>
}

export async function checkWork(course: CourseRec, p: Problem, work: PageSpec[], solution: FileRec | null): Promise<CheckRec> {
  const mine = await writtenPages(p, work)
  if (!mine.length) throw new Error('empty')
  const rec: CheckRec = { id: newId(), courseId: course.id, problemId: p.key, at: Date.now(), ...(await askCheck(course, p, mine, solution)) }
  await db.put('check', rec)
  syncSoon()
  return rec
}

/** Asks for the next small step. Works with an empty page too: then the hint is about how to begin. */
export async function askHint(course: CourseRec, p: Problem, work: PageSpec[], solution: FileRec | null): Promise<void> {
  const mine = await writtenPages(p, work)
  const official = solution ? await answerOf(p, solution) : null
  const problem = await shots(await regionOf(p.file, p.index), 6), solved = official ? await shots(official, 8) : []
  const pages: string[] = []
  for (const m of mine.slice(-8)) pages.push(await snapshot(m.page, m.strokes))
  const r = await backend.ai({
    mode: 'hint', lang: course.lang, title: `${p.marker.label} ${p.marker.title}`.trim(), points: p.marker.points, context: p.file.category === 'exercise' ? p.file.intro : undefined,
    hasSolution: !!solved.length, ...(await asText(p)), earlier: (await db.get('hint', p.key))?.list.slice(-6).map(h => h.text) ?? [],
    labels: [...problem.map(() => 'PROBLEM STATEMENT'), ...solved.map(() => 'OFFICIAL SOLUTION (secret)'), ...pages.map(() => "STUDENT'S WORK so far")],
  }, [...problem, ...solved, ...pages])
  const one = { id: newId(), at: Date.now(), text: String(r.text).trim(), model: String(r.model) }
  await db.update('hint', p.key, old => ({ id: p.key, courseId: course.id, list: [...(old?.list ?? []), one] }))
  syncSoon()
}

export async function writeSolution(course: CourseRec, p: Problem): Promise<AiSolutionRec> {
  const problem = await shots(await regionOf(p.file, p.index), 6)
  const r = await backend.ai({ mode: 'solve', lang: course.lang, title: `${p.marker.label} ${p.marker.title}`.trim(), points: p.marker.points, context: p.file.category === 'exercise' ? p.file.intro : undefined, labels: problem.map(() => 'PROBLEM STATEMENT') }, problem)
  const rec: AiSolutionRec = { id: p.key, courseId: course.id, text: r.text, model: r.model, at: Date.now() }
  await db.put('aisolution', rec)
  syncSoon()
  return rec
}
