import { isPractice, problemsOf, type Problem } from '../../lib/course'
import type { CourseRec, FileRec, PlanRec, ProgressRec, Topic } from '../../lib/types'
import { openAfter, topicProblems } from '../steps'

/* What the contents, the dashboard and the go-to box of Folio say about the courses. Only arithmetic, so that it can be tested. */

export type State = 'open' | 'started' | 'done'
/** One place in a register: a topic of a course, a problem of a sheet, a question of a quiz. */
export interface Cell { key: string; label: string; name: string; state: State | 'wrong'; /** Says more than the state alone. */ note?: string; href?: string }
/** What is known about a course. `files`: without deleted ones. `lessons`: the topics that have a text. */
export interface Book { course: CourseRec; plan?: PlanRec; files: FileRec[]; progress: ProgressRec[]; lessons: Set<string> }

const live = (b: Book) => b.files.filter(f => !f.deleted && !f.replacedBy && (f.category === 'exercise' || f.category === 'exam'))
export const statusOf = (b: Pick<Book, 'progress'>) => new Map(b.progress.map(p => [p.id, p.status]))
export function countOf(b: Book): { done: number; all: number } { const s = statusOf(b), ps = live(b).flatMap(problemsOf); return { all: ps.length, done: ps.filter(p => s.get(p.key) === 'done').length } }

/** The topics of a course as a register. A topic is done when all its problems are. One without problems is started once it has a text. */
export function topicCells(b: Book, titles: Topic[] = b.plan?.topics ?? []): Cell[] {
  const status = statusOf(b), problems = live(b).flatMap(problemsOf), known = new Set(problems.map(p => p.key)), own = new Map<string, string[]>()
  for (const p of problems) if (p.file.topicId && isPractice(p.file)) own.set(p.file.topicId, [...(own.get(p.file.topicId) ?? []), p.key])
  return titles.map((t, i) => {
    const keys = [...new Set([...t.problems.filter(k => known.has(k)), ...(own.get(t.id) ?? [])])], done = keys.filter(k => status.get(k) === 'done').length, written = b.lessons.has(t.id)
    const state: State = keys.length > 0 && done === keys.length ? 'done' : keys.some(k => (status.get(k) ?? 'open') !== 'open') ? 'started' : 'open'
    return { key: t.id, label: String(i + 1), name: t.title, state, note: keys.length ? `${done} of ${keys.length} problems done` : written ? 'to read' : 'not written yet', href: `#/c/${b.course.id}/t/${encodeURIComponent(t.id)}` }
  })
}
/** "Problem 3" with a number as its label, or the label as it is: "H1 b". */
export const problemNo = (p: Problem) => (/^\d+$/.test(p.marker.label) ? `Problem ${p.marker.label}` : p.marker.label)
const STATES: Record<State, string> = { open: '', started: 'started', done: 'done' }
export const problemCells = (list: Problem[], status: Map<string, State>, name: (p: Problem) => string, href?: (p: Problem) => string): Cell[] =>
  list.map(p => { const state = status.get(p.key) ?? 'open'; return { key: p.key, label: p.marker.label || 'All', name: name(p), state, note: STATES[state] || undefined, href: href?.(p) } })

export interface Resume { book: Book; /** `going`: begun and not finished. `next`: the one after the last that was finished. `new`: nothing was done in this course yet. */ why: 'going' | 'next' | 'new'; topic?: Topic; no: number; problem?: Problem; /** What Previous and Next follow, for the register. */ list: Problem[]; /** When something was last done here. */ at: number }

/** Where to go on: in the course that was worked on last, with the problem that was left, or the next one that is open. */
export function resumeOf(books: Book[]): Resume | null {
  const list = books.filter(b => !b.course.archived && !b.course.deleted).map(b => {
    const problems = new Map(live(b).flatMap(problemsOf).map(p => [p.key, p])), last = b.progress.filter(p => p.status !== 'open' && problems.has(p.id)).sort((a, c) => c.at - a.at)[0]
    return { b, problems, last }
  }).sort((a, c) => (c.last?.at ?? 0) - (a.last?.at ?? 0))
  for (const { b, problems, last } of list) { const r = resumeIn(b, problems, last); if (r) return r }
  return null
}
function resumeIn(b: Book, problems: Map<string, Problem>, last?: ProgressRec): Resume | null {
  const topics = b.plan?.topics ?? [], done = new Set(b.progress.filter(p => p.status === 'done').map(p => p.id)), at = last?.at ?? 0
  const make = (why: Resume['why'], topic?: Topic, problem?: Problem, list: Problem[] = topic ? topicProblems(b.files, topic) : []): Resume => ({ book: b, why, topic, no: topic ? topics.indexOf(topic) + 1 : 0, problem, list, at })
  const whole = (p: Problem) => p.index < 0 && p.file.markers.length > 0
  if (last) {
    const p = problems.get(last.id)!, topic = topics.find(t => t.id === p.file.topicId || t.problems.includes(p.key)), own = topic && topicProblems(b.files, topic), inTopic = !!own?.some(x => x.key === p.key), list = inTopic ? own! : problemsOf(p.file)
    if (last.status === 'started') return make('going', inTopic ? topic : undefined, p, list)
    const next = openAfter(list, p, done, inTopic ? undefined : b.files)
    if (next) return make('next', inTopic ? topic : undefined, next, list.some(x => x.key === next.key) ? list : problemsOf(next.file))
    // This topic is finished: the next one with something to do.
    const later = topic && topics.slice(topics.indexOf(topic) + 1).find(t => { const ps = topicProblems(b.files, t); return !ps.length || ps.some(x => !done.has(x.key)) })
    if (later) return make('next', later)
  }
  const topic = topics.find(t => { const ps = topicProblems(b.files, t); return ps.length ? ps.some(x => !done.has(x.key)) : !last })
  if (topic) return make(last ? 'next' : 'new', topic)
  const p = [...problems.values()].find(p => !done.has(p.key) && !whole(p))
  return p ? make(last ? 'next' : 'new', undefined, p, problemsOf(p.file)) : null
}

/** Whole days until a day like 2026-02-12. Negative once it is over. */
export const daysTo = (day: string, now = new Date()) => { const d = new Date(now); d.setHours(12, 0, 0, 0); return Math.round((new Date(`${day}T12:00`).getTime() - d.getTime()) / 86_400_000) }

export interface Target { key: string; title: string; sub?: string; kind: string; icon: string; href?: string; run?: () => void }
const plain = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '')
/** Everything that has all the words, titles that begin with them first. The order within is kept. */
export function match(list: Target[], q: string, most = 40): Target[] {
  const words = plain(q).split(/\s+/).filter(Boolean)
  if (!words.length) return list.filter(t => t.kind !== 'Topics').slice(0, most)
  const rate = (t: Target) => { const title = plain(t.title), all = `${title} ${plain(t.sub ?? '')}`; return !words.every(w => all.includes(w)) ? -1 : title.startsWith(words.join(' ')) ? 3 : words.every(w => title.split(/[\s-]+/).some(x => x.startsWith(w))) ? 2 : words.every(w => title.includes(w)) ? 1 : 0 }
  return list.map((t, i) => ({ t, i, r: rate(t) })).filter(x => x.r >= 0).sort((a, b) => b.r - a.r || a.i - b.i).slice(0, most).map(x => x.t)
}
