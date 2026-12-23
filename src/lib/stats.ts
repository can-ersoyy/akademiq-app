import { isPractice, pretty, problemsOf, type Problem } from './course'
import { dayOf } from './clock'
import { counted, totalOf } from './exam'
import { byOrder } from './order'
import type { AttemptRec, CheckRec, CourseRec, FileRec, PlanRec, ProgressRec, TimeRec } from './types'

export interface Part { id: string; title: string; done: number; all: number; score: number | null; seconds?: number; last?: number }
export interface Stats {
  done: number; all: number; started: number
  /** Average of the newest check of each problem, out of 5. */
  score: number | null; checked: number
  week: number; before: number; total: number
  streak: number
  days: { day: string; seconds: number }[]
  courses: Part[]; kinds: Part[]; topics: Part[]
  /** Topics that lost points, worst first. Practise exactly these. */
  weak: Part[]
  exams: { id: string; courseId: string; title: string; at: number; points: number; max: number; percent: number }[]
  again: { problem: Problem; score: number }[]
}
export interface Input { courses: CourseRec[]; files: FileRec[]; progress: ProgressRec[]; checks: CheckRec[]; times: TimeRec[]; plans: PlanRec[]; attempts?: AttemptRec[] }

const back = (now: Date, n: number) => { const d = new Date(now); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() - n); return dayOf(d) }

/** All numbers of the analytics page, for one course or for all of them. */
export function statsOf(all: Input, only: string | null, now = new Date()): Stats {
  const courses = all.courses.filter(c => !c.deleted && (!only || c.id === only)).sort(byOrder)
  const ids = new Set(courses.map(c => c.id)), mine = <T extends { courseId: string }>(l: T[]) => l.filter(x => ids.has(x.courseId))
  const problems = mine(all.files).filter(f => !f.deleted && !f.replacedBy && (f.category === 'exercise' || f.category === 'exam')).flatMap(problemsOf)
  const progress = mine(all.progress), checks = mine(all.checks), times = mine(all.times)
  const status = new Map(progress.map(p => [p.id, p.status]))
  const newest = new Map<string, CheckRec>()
  for (const c of counted(checks, mine(all.attempts ?? []))) if ((newest.get(c.problemId)?.at ?? 0) < c.at) newest.set(c.problemId, c)

  const part = (id: string, title: string, ps: Problem[]): Part => {
    const s = ps.flatMap(p => newest.get(p.key)?.score ?? [])
    return { id, title, all: ps.length, done: ps.filter(p => status.get(p.key) === 'done').length, score: s.length ? s.reduce((a, b) => a + b, 0) / s.length : null }
  }
  const sum = (l: TimeRec[]) => l.reduce((n, t) => n + t.seconds, 0)
  const between = (from: number, to: number) => { const a = back(now, from), b = back(now, to); return sum(times.filter(t => t.day >= a && t.day <= b)) }

  const active = new Set([...times.filter(t => t.seconds >= 60).map(t => t.day), ...progress.filter(p => p.status !== 'open').map(p => dayOf(p.at)), ...checks.map(c => dayOf(c.at))])
  // Today still counts as open: the streak only breaks after a whole day without studying.
  let streak = 0
  for (let i = active.has(back(now, 0)) ? 0 : 1; active.has(back(now, i)); i++) streak++

  const perDay = new Map<string, number>()
  for (const t of times) perDay.set(t.day, (perDay.get(t.day) ?? 0) + t.seconds)
  const whole = part('', '', problems)
  const byKey = new Map(problems.map(p => [p.key, p])), plan = only ? all.plans.find(p => p.courseId === only) : undefined
  return {
    done: whole.done, all: whole.all, score: whole.score,
    started: problems.filter(p => status.get(p.key) === 'started').length,
    checked: problems.filter(p => newest.has(p.key)).length,
    week: between(6, 0), before: between(13, 7), total: sum(times), streak,
    days: Array.from({ length: 14 }, (_, i) => { const day = back(now, 13 - i); return { day, seconds: perDay.get(day) ?? 0 } }),
    courses: courses.map(c => {
      const own = times.filter(t => t.courseId === c.id)
      const last = Math.max(0, ...progress.filter(p => p.courseId === c.id).map(p => p.at), ...checks.filter(x => x.courseId === c.id).map(x => x.at), ...own.map(t => new Date(`${t.day}T12:00`).getTime()))
      return { ...part(c.id, c.title, problems.filter(p => p.file.courseId === c.id)), seconds: sum(own), last }
    }),
    kinds: [part('exercises', 'Exercises', problems.filter(p => p.file.category === 'exercise')), part('exams', 'Past exams', problems.filter(p => p.file.category === 'exam'))].filter(k => k.all),
    topics: (plan?.topics ?? []).map(t => part(t.id, t.title, [...t.problems.flatMap(k => byKey.get(k) ?? []), ...problems.filter(p => p.file.topicId === t.id && isPractice(p.file))])),
    weak: (plan?.topics ?? []).map(t => part(t.id, t.title, [...t.problems.flatMap(k => byKey.get(k) ?? []), ...problems.filter(p => p.file.topicId === t.id && isPractice(p.file))])).filter(t => t.score !== null && t.score <= 3 && t.all > 0).sort((a, b) => a.score! - b.score!).slice(0, 8),
    exams: mine(all.attempts ?? []).filter(a => !a.deleted && a.state === 'done').map(a => ({ a, t: totalOf(a) })).filter(x => !x.t.open).sort((x, y) => y.a.startedAt - x.a.startedAt).slice(0, 8).map(({ a, t }) => ({ id: a.id, courseId: a.courseId, title: pretty(a.file.name), at: a.startedAt, points: t.points, max: t.max, percent: t.percent })),
    again: [...newest.values()].filter(c => c.score <= 3 && byKey.has(c.problemId)).sort((a, b) => a.score - b.score || a.at - b.at).slice(0, 6).map(c => ({ problem: byKey.get(c.problemId)!, score: c.score })),
  }
}

export const span = (seconds: number) => { const m = Math.round(seconds / 60); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}` }
