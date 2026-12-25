import * as db from './db'
import { ApiError } from './backend'
import { AI_ERRORS, aiError, askCheck, inside } from './check'
import { problemsOf, regionOf, type Problem } from './course'
import { syncSoon } from './sync'
import { examTyped, settledTyped, typedText } from './typed'
import { flush, load, newId, settled } from '../pen/ink'
import type { PageSpec } from '../pen/surface'
import type { AttemptRec, CheckMark, CheckRec, CourseRec, ExamMark, FileRec, Stroke } from './types'

export const PAPER = { w: 1000, h: 1414 }
const MIN = 60_000

// Time ------------------------------------------------------------------

export const elapsed = (a: AttemptRec, now = Date.now()) => a.used + (a.since === null ? 0 : Math.max(0, now - a.since))
export const left = (a: AttemptRec, now = Date.now()) => a.minutes * MIN - elapsed(a, now)
export const clockText = (ms: number) => { const s = Math.abs(Math.ceil(ms / 1000)), h = Math.floor(s / 3600), two = (n: number) => String(n).padStart(2, '0'); return `${ms <= -1000 ? '+' : ''}${h ? `${h}:` : ''}${two(Math.floor(s / 60) % 60)}:${two(s % 60)}` }

/** What the cover page says, else the length of the last try, else a minute per point. */
export function guessMinutes(f: FileRec, before?: AttemptRec): number {
  if (before) return before.minutes
  const said = [...(f.intro ?? '').matchAll(/(\d{2,3})\s*(?:min\b|minuten|minutes)/gi)].map(m => Number(m[1])).find(n => n >= 20 && n <= 300)
  const points = problemsOf(paperOf(f)).reduce((n, p) => n + (p.marker.points ?? 0), 0)
  return said ?? (points >= 40 && points <= 180 ? Math.round(points / 5) * 5 : 90)
}

const change = async (id: string, f: (a: AttemptRec) => Partial<AttemptRec>) => { await db.update('attempt', id, a => ({ ...a!, ...f(a!), at: Date.now() })); syncSoon(500) }

/** What of a sheet belongs to an exam: only the problems that are printed in this version. */
export const paperOf = (f: FileRec): FileRec => ({ ...f, whole: undefined, markers: f.markers.filter(m => !m.was) })
export async function begin(file: FileRec, minutes: number): Promise<string> {
  const id = newId(), now = Date.now()
  // The exam as it is now: later imports or new problem borders never change a written exam.
  await db.put('attempt', { id, courseId: file.courseId, file: { ...paperOf(file), intro: undefined }, minutes, startedAt: now, used: 0, since: now, pauses: 0, state: 'running', frozen: false, marks: {}, at: now })
  syncSoon(500)
  return id
}
export const pause = (id: string) => change(id, a => (a.since === null || a.state === 'done' ? {} : { used: elapsed(a), since: null, pauses: a.pauses + 1 }))
export const resume = (id: string) => change(id, a => (a.since !== null || a.state === 'done' ? {} : { since: Date.now() }))
export const setOwn = (id: string, marker: string, points: number | null) => change(id, a => ({ own: { ...a.own, [marker]: points } }))
export const drop = (id: string) => change(id, () => ({ deleted: true }))

/** Keeps a copy of everything written until now, so that writing on cannot change the result in time. */
export async function timeUp(id: string) {
  await Promise.all([settled(), settledTyped()])
  const a = await db.get('attempt', id)
  if (!a || a.state !== 'running') return
  const mine = await db.range('ink', `e:${id}:`)
  if (mine.length) await db.put('ink', ...mine.map(i => ({ ...i, id: 't' + i.id })))
  const typed = await db.range('typed', `e:${id}:`)
  if (typed.length) await db.put('typed', ...typed.map(t => ({ ...t, id: 't' + t.id })))
  await change(id, x => (x.state === 'running' ? { state: 'up', frozen: true, used: x.minutes * MIN, since: null } : {}))
}
export const writeOn = (id: string) => change(id, a => (a.state === 'up' ? { state: 'late', since: Date.now() } : {}))
export async function handIn(id: string) { await Promise.all([settled(), settledTyped()]); await change(id, a => (a.state === 'done' ? {} : { used: elapsed(a), since: null, state: 'done' })) }

// Paper -----------------------------------------------------------------

export const workKey = (a: AttemptRec, marker: string, n: number) => `e:${a.id}:${marker}:w:${n}`
/** The exam on fresh paper: nothing that was written on it outside this try is shown. */
export const fresh = (a: AttemptRec, pages: PageSpec[]): PageSpec[] => pages.map(p => ({ ...p, key: `e:${a.id}:${a.file.sha}:p:${p.pdf!.page}` }))
export async function workPages(a: AttemptRec, marker: string): Promise<number> {
  const start = `e:${a.id}:${marker}:w:`
  let n = 0
  for (const i of await db.range('ink', start)) if (i.strokes.length) n = Math.max(n, Number(i.id.slice(start.length)) + 1)
  return n
}
type Written = { page: PageSpec; strokes: Stroke[] }[]
async function written(a: AttemptRec, p: Problem, early: boolean): Promise<Written> {
  const n = await workPages(a, p.marker.id), out: Written = []
  const pages = [...fresh(a, await regionOf(a.file, p.index)), ...Array.from({ length: n }, (_, i): PageSpec => ({ ...PAPER, key: workKey(a, p.marker.id, i) }))]
  for (const page of pages) { const strokes = (await load((early ? 't' : '') + page.key)).filter(s => inside(s, page)); if (strokes.length) out.push({ page, strokes }) }
  return out
}
/** What was typed for a problem, or with `early` only what was there when the time was up. */
export const typedIn = (a: AttemptRec, marker: string, early = false) => typedText((early ? 't' : '') + examTyped(a.id, marker))
export async function emptyProblems(a: AttemptRec): Promise<Problem[]> { await flush(); const out: Problem[] = []; for (const p of problemsOf(a.file)) if (!(await typedIn(a, p.marker.id)) && !(await written(a, p, false)).length) out.push(p); return out }

// Points ----------------------------------------------------------------

/** Points of each problem. One without points counts like the average of the others. */
export function maxOf(a: AttemptRec): Map<string, number> {
  const ps = problemsOf(a.file), known = ps.flatMap(p => p.marker.points || [])
  const usual = known.length ? Math.max(1, Math.round(known.reduce((x, y) => x + y, 0) / known.length)) : 5
  return new Map(ps.map(p => [p.marker.id, p.marker.points || usual]))
}
export function totalOf(a: AttemptRec) {
  let points = 0, late = 0, max = 0, open = 0
  for (const [id, m] of maxOf(a)) {
    const own = a.own?.[id], r = a.marks[id]
    max += m
    if (own == null && !r) open++
    points += own ?? r?.points ?? 0; late += own ?? r?.late?.points ?? r?.points ?? 0
  }
  return { points, late, max, open, percent: max ? Math.round((100 * points) / max) : 0 }
}

/**
 * The checks that count: points that the person corrected take the place of those from the AI, also where the AI
 * gave none, and checks of an exam that was deleted are left out.
 */
export function counted(checks: CheckRec[], attempts: AttemptRec[]): CheckRec[] {
  const tries = new Map(attempts.map(a => [a.id, a])), of = (c: CheckRec) => (c.exam ? tries.get(c.exam) : undefined), own = (a: AttemptRec, key: string) => a.own?.[key.slice(a.file.id.length + 1)]
  const score = (a: AttemptRec, marker: string, points: number) => Math.round((points / (maxOf(a).get(marker) || points || 1)) * 10) / 2
  const out = checks.filter(c => !of(c)?.deleted).map(c => { const a = of(c), p = a && own(a, c.problemId); return a && p != null ? { ...c, score: score(a, c.problemId.slice(a.file.id.length + 1), p) } : c })
  const has = new Set(checks.map(c => `${c.exam}|${c.problemId}`))
  for (const a of attempts) if (!a.deleted && a.state === 'done') for (const [marker, p] of Object.entries(a.own ?? {})) {
    const problemId = `${a.file.id}/${marker}`
    if (p != null && !has.has(`${a.id}|${problemId}`)) out.push({ id: `${a.id}:${marker}`, courseId: a.courseId, problemId, at: a.startedAt + a.used, score: score(a, marker, p), good: [], wrong: [], summary: '', model: '', official: false, exam: a.id })
  }
  return out
}

// Checking --------------------------------------------------------------

export interface Grading { id: string; label: string; until: number; note: string }
let now: Grading = { id: '', label: '', until: 0, note: '' }
const subs = new Set<() => void>()
export const grading = () => now
export const onGrading = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
const tell = (g: Partial<Grading>) => { now = { ...now, ...g }; subs.forEach(f => f()) }

/** Checks everything that has no result yet, one problem after the other. */
export async function grade(id: string): Promise<void> {
  if (now.id) return
  tell({ id, label: 'Getting ready', until: 0, note: '' })
  const account = db.account()
  try {
    const start = await db.get('attempt', id), course = start && await db.get('course', start.courseId)
    if (!start || !course) return
    const max = maxOf(start), ps = problemsOf(start.file)
    const solution = (await db.list('file', start.courseId)).find(f => !f.deleted && f.forId === start.file.id && f.category === 'solution' && f.mime === 'application/pdf') ?? null
    for (const [i, p] of ps.entries()) {
      for (let tries = 1; ; tries++) {
        const a = await db.get('attempt', id)
        if (!a || a.deleted || db.account() !== account) return
        if (a.marks[p.marker.id]) break
        tell({ label: `Checking problem ${i + 1} of ${ps.length}`, until: 0 })
        try { await gradeOne(a, course, p, max.get(p.marker.id)!, solution); break } catch (e) {
          const wait = e instanceof ApiError && e.message === 'busy' ? e.retryAt - Date.now() : 0
          if (wait <= 0 || wait > 15 * MIN || tries > 10) throw e
          tell({ until: e instanceof ApiError ? e.retryAt : 0 })
          await new Promise(r => setTimeout(r, wait + 1500))
        }
      }
    }
  } catch (e) { tell({ note: e instanceof Error && e.message === 'busy' ? 'All free AI models are busy right now. Continue later, everything is saved.' : e instanceof ApiError && !AI_ERRORS[e.message] && navigator.onLine ? 'The AI could not answer.' : aiError(e) }) } finally { tell({ id: '', label: '', until: 0 }) }
}

async function gradeOne(a: AttemptRec, course: CourseRec, p: Problem, max: number, solution: FileRec | null) {
  const check = async (w: Written, typed: string) => {
    if (!w.length && !typed) return { mark: { points: 0, good: [], wrong: [], summary: '', model: '', empty: true } as ExamMark, marks: undefined as CheckMark[] | undefined }
    const r = await askCheck(course, p, w, solution, max, typed)
    return { mark: { points: r.score, good: r.good, wrong: r.wrong, summary: r.summary, model: r.model, official: r.official } as ExamMark, marks: r.marks }
  }
  const inTime = await written(a, p, a.frozen), typed = await typedIn(a, p.marker.id, a.frozen), first = await check(inTime, typed), mark = first.mark
  if (a.frozen) {
    const ids = (w: Written) => w.flatMap(x => x.strokes.map(s => s.id)).sort().join()
    const all = await written(a, p, false), whole = await typedIn(a, p.marker.id)
    if (ids(all) !== ids(inTime) || whole !== typed) mark.late = (await check(all, whole)).mark
  }
  await change(a.id, x => ({ marks: { ...x.marks, [p.marker.id]: mark } }))
  if (mark.empty) return
  // The result also counts as the newest check of the problem, in the course and in the analytics.
  await db.put('check', { id: newId(), courseId: a.courseId, problemId: p.key, at: Date.now(), score: Math.round((mark.points / max) * 10) / 2, good: mark.good, wrong: mark.wrong, summary: mark.summary, model: mark.model, official: !!mark.official, marks: first.marks, exam: a.id })
  const was = await db.get('progress', p.key)
  if (!was || was.status === 'open') await db.put('progress', { id: p.key, courseId: a.courseId, status: 'started', pages: was?.pages ?? 0, at: Date.now() })
}
