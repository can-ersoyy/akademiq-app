import { dayOf } from './clock'
import { isPractice, problemsOf, type Problem } from './course'
import { counted } from './exam'
import { idOf } from './review'
import type { AttemptRec, CheckRec, CourseRec, DailyRec, FileRec, HintRec, LessonRec, LogRec, PlanRec, ProgressRec, ReviewRec, TermRec } from './types'

/*
 * The tasks of a day for one course: problems, questions and topics to look at again. Weak and forgotten things come up
 * more often, but it stays a draw, so that no two days are the same. No AI: only arithmetic on what is already known.
 */
export interface Known { course: CourseRec; plan?: PlanRec; files: FileRec[]; progress: ProgressRec[]; checks: CheckRec[]; attempts: AttemptRec[]; lessons: LessonRec[]; reviews: ReviewRec[]; terms: TermRec[]; logs: LogRec[]; hints: HintRec[]; last?: DailyRec }
export interface Task { k: string; why: string }
export interface Draw { problems: Task[]; cards: Task[]; topics: Task[] }
/** More are drawn than are shown, so that something else is ready when the person does not want one. */
const SPARE = { problems: 10, cards: 20, topics: 6 }
export const AMOUNTS = { light: { problems: 1, cards: 3, topics: 1 }, normal: { problems: 2, cards: 5, topics: 2 }, much: { problems: 4, cards: 10, topics: 3 } } as const
export type Amount = keyof typeof AMOUNTS

const DAY = 86_400_000
/** The same day and course always draw the same numbers. */
function dice(seed: string): () => number {
  let h = 2166136261
  for (const c of seed) h = Math.imul(h ^ c.charCodeAt(0), 16777619)
  return () => { h = (h + 0x6d2b79f5) | 0; let t = Math.imul(h ^ (h >>> 15), 1 | h); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
}
/** Draws without putting back. Something with twice the weight comes first about twice as often. */
function draw<T extends { w: number }>(list: T[], roll: () => number): T[] {
  return list.map(x => ({ x, at: x.w > 0 ? Math.pow(Math.max(1e-9, roll()), 1 / x.w) : -1 })).filter(y => y.at >= 0).sort((a, b) => b.at - a.at).map(y => y.x)
}
const ago = (d: number) => (d < 1 ? 'today' : d < 1.5 ? 'yesterday' : d < 14 ? `${Math.round(d)} days ago` : d < 60 ? `${Math.round(d / 7)} weeks ago` : `${Math.round(d / 30)} months ago`)

export const problemsIn = (files: FileRec[]) => files.filter(f => !f.deleted && !f.replacedBy && (f.category === 'exercise' || f.category === 'exam')).flatMap(problemsOf)
  // The whole sheet as a page of its own is no task.
  .filter(p => !(p.index < 0 && p.file.markers.length))
const newestOf = (k: Known) => { const m = new Map<string, CheckRec>(); for (const c of counted(k.checks, k.attempts)) if ((m.get(c.problemId)?.at ?? 0) < c.at) m.set(c.problemId, c); return m }

/** Everything that says when something was last worked on. */
function traces(k: Known) {
  const at = new Map<string, number>(), hit = (key: string, t: number) => { if (t > (at.get(key) ?? 0)) at.set(key, t) }, seen = new Map<string, number>()
  for (const p of k.progress) if (p.status !== 'open') hit(p.id, p.at)
  for (const c of k.checks) hit(c.problemId, c.at)
  for (const l of k.logs) for (const n of l.list) { hit(n.k, n.t); if (n.e === 'see') seen.set(n.k, Math.max(seen.get(n.k) ?? 0, n.t)) }
  for (const r of k.reviews) { const m = /^card:[^/]+\/(.+):\d+$/.exec(r.id); if (m) hit('topic ' + m[1], r.at) }
  for (const [id, t] of Object.entries(k.last?.revised ?? {})) hit('topic ' + id, t)
  return { at, seen }
}

export function dailyOf(k: Known, now = new Date()): Draw {
  const day = dayOf(now), t0 = now.getTime(), roll = dice(`${day} ${k.course.id}`), problems = problemsIn(k.files), keys = new Set(problems.map(p => p.key)), newest = newestOf(k), { at, seen } = traces(k)
  const status = new Map(k.progress.map(p => [p.id, p.status])), helped = new Set(k.hints.filter(h => h.list.length).map(h => h.id)), days = (t?: number) => (t ? Math.max(0, (t0 - t) / DAY) : Infinity)
  const exam = k.course.exam ? Math.round((new Date(`${k.course.exam}T12:00`).getTime() - new Date(`${day}T12:00`).getTime()) / DAY) : Infinity, near = exam > 0 && exam <= 21

  // Topics: how weak they are, from 0 to 1, and when something of them was last touched.
  const topics = (k.plan?.topics ?? []).map(t => {
    const own = [...t.problems.filter(p => keys.has(p)), ...problems.filter(p => p.file.topicId === t.id && isPractice(p.file)).map(p => p.key)]
    const scores = own.flatMap(p => newest.get(p)?.score ?? []), last = Math.max(0, at.get('topic ' + t.id) ?? 0, ...own.map(p => at.get(p) ?? 0))
    return { t, own, weak: scores.length ? 1 - scores.reduce((a, b) => a + b, 0) / scores.length / 5 : null, last, lesson: k.lessons.find(l => l.id === `${k.course.id}/${t.id}`) }
  })
  const topicOf = new Map(topics.flatMap(x => x.own.map(p => [p, x] as const)))

  const rate = (p: Problem): Task & { w: number; sheet: string } => {
    const c = newest.get(p.key), st = status.get(p.key) ?? 'open', d = days(at.get(p.key)), topic = topicOf.get(p.key), peeked = (seen.get(p.key) ?? 0) > 0 && !(c && c.score > 3)
    let w = 1, why = 'New'
    if (c && c.score <= 3) { w = 4 + (5 - c.score) * 1.6; why = `${String(c.score)} of 5 in your last check` }
    else if (st === 'started') { w = 4.5; why = 'Started, not finished' }
    else if (peeked && st !== 'done') { w = 4; why = 'You looked at the solution. Try it alone' }
    else if (st === 'done' && !isFinite(d)) { w = 0.4; why = 'Done some time ago' }
    else if (st === 'done' && c) { w = c.score >= 4.5 ? 0.15 : 1; why = `${String(c.score)} of 5, ${ago(d)}` }
    else if (st === 'done') { w = helped.has(p.key) || peeked ? 1.6 : 0.4; why = helped.has(p.key) || peeked ? 'Solved with help. Try it alone' : `Done ${ago(d)}` }
    if (topic?.weak && topic.weak >= 0.4) { w += topic.weak * 3; if (why === 'New') why = 'From a topic you find hard' }
    else if (st === 'open' && topic?.last) { w += 1; if (why === 'New') why = 'From a topic you already began' }
    // What is fresh in the mind teaches little. What was long ago should come back.
    if (st !== 'open' || c) w *= d < 2 ? 0.15 : Math.min(2, 0.8 + Math.log2(1 + d / 7) * 0.4)
    if (near && p.file.category === 'exam' && st !== 'done') { w += 3; if (why === 'New' || why.startsWith('From')) why = `Past exam. Yours is in ${exam} ${exam === 1 ? 'day' : 'days'}` }
    return { k: p.key, why, w, sheet: p.file.id }
  }
  // Different sheets first, the rest of a sheet after them.
  const drawn = draw(problems.map(rate), roll), used = new Set<string>(), first = drawn.filter(x => !used.has(x.sheet) && used.add(x.sheet)), rest = drawn.filter(x => !first.includes(x))

  // Questions: what is due, hardest first, then new ones from topics that were begun or are weak.
  const review = new Map(k.reviews.map(r => [r.id, r])), begun = topics.some(x => x.last)
  const cards = [...topics.flatMap(x => (x.lesson?.cards ?? []).map((_, i) => ({ k: idOf.card(x.lesson!.id, i), x }))), ...k.terms.map(t => ({ k: idOf.term(t.id), x: undefined }))]
  const due = cards.filter(c => (review.get(c.k)?.due ?? '9') <= day).map(c => ({ k: c.k, why: 'Due to repeat', w: 1 + (3 - review.get(c.k)!.factor) * 2 }))
  const fresh = cards.filter(c => !review.has(c.k)).map(({ k, x }, i) => ({ k, why: x ? (x.weak ?? 0) >= 0.4 ? 'From a topic you find hard' : 'New question' : 'A term you had explained', w: !x ? 1.5 : x.last ? 1.5 + (x.weak ?? 0) * 4 : begun ? 0.2 : Math.max(0.05, 1 - i / 20) }))

  // Topics to look at again: the longer ago and the weaker, the sooner.
  const old = topics.filter(x => x.last && days(x.last) >= 5).map(x => ({ k: x.t.id, why: `Last touched ${ago(days(x.last))}${(x.weak ?? 0) >= 0.4 ? ', and it was hard' : ''}`, w: Math.min(60, days(x.last)) / 10 * (1 + 2 * (x.weak ?? 0)) }))
  const shaky = topics.filter(x => x.last && days(x.last) >= 1 && days(x.last) < 5 && (x.weak ?? 0) >= 0.4).map(x => ({ k: x.t.id, why: 'Your checks lost points here', w: 1 + 2 * x.weak! }))
  const next = topics.filter(x => !x.last && x.lesson).slice(0, 2).map(x => ({ k: x.t.id, why: 'Next new topic' }))
  const bare = (l: Task[], n: number) => l.slice(0, n).map(({ k, why }) => ({ k, why }))
  return { problems: bare([...first, ...rest], SPARE.problems), cards: bare([...draw(due, roll), ...draw(fresh, roll)], SPARE.cards), topics: bare([...draw([...old, ...shaky], roll), ...next], SPARE.topics) }
}

/** The record of today. The draw of the morning stays, and only grows when the course got something new to offer. null: nothing has to change. */
export function recordOf(k: Known, now = new Date()): DailyRec | null {
  const day = dayOf(now), d = dailyOf(k, now), old = k.last?.day === day ? k.last : undefined
  if (!old) return d.problems.length + d.cards.length + d.topics.length ? { id: k.course.id, courseId: k.course.id, day, ...d, ticked: {}, skipped: [], revised: k.last?.revised ?? {}, at: now.getTime() } : null
  const grow = (a: Task[], b: Task[]) => (a.length >= b.length ? a : [...a, ...b.filter(x => !a.some(y => y.k === x.k))].slice(0, b.length))
  const next = { ...old, problems: grow(old.problems, d.problems), cards: grow(old.cards, d.cards), topics: grow(old.topics, d.topics) }
  return next.problems === old.problems && next.cards === old.cards && next.topics === old.topics ? null : next
}

export interface Shown { problems: (Task & { done: boolean; p: Problem })[]; cards: (Task & { done: boolean; q: string; a: string; href?: string; review?: ReviewRec })[]; topics: (Task & { done: boolean; title: string })[]; done: number; all: number }
/** What the page shows now: the first tasks that still exist and were not put aside, and which of them are done. */
export function shownOf(rec: DailyRec, k: Known, amount: Amount): Shown {
  const n = AMOUNTS[amount], start = new Date(`${rec.day}T00:00`).getTime(), byKey = new Map(problemsIn(k.files).map(p => [p.key, p])), newest = newestOf(k), prog = new Map(k.progress.map(p => [p.id, p])), rev = new Map(k.reviews.map(r => [r.id, r]))
  const some = <T>(list: Task[], most: number, f: (t: Task) => T | null) => { const out: T[] = []; for (const t of list) { if (out.length >= most) break; if (rec.skipped.includes(t.k)) continue; const x = f(t); if (x) out.push(x) } return out }
  const problems = some(rec.problems, n.problems, t => { const p = byKey.get(t.k), g = prog.get(t.k); return p ? { ...t, p, done: !!rec.ticked[t.k] || (newest.get(t.k)?.at ?? 0) >= start || (g?.status === 'done' && g.at >= start) } : null })
  const cards = some(rec.cards, n.cards, t => {
    const card = /^card:(.+):(\d+)$/.exec(t.k), l = card && k.lessons.find(l => l.id === card[1]), c = l?.cards[Number(card![2])], term = card ? undefined : k.terms.find(x => idOf.term(x.id) === t.k), r = rev.get(t.k)
    return c ? { ...t, q: c.q, a: c.a, href: `#/c/${k.course.id}/t/${l!.id.slice(k.course.id.length + 1)}`, review: r, done: !!r && r.at >= start && r.due > rec.day } : term ? { ...t, q: term.term, a: term.text, review: r, done: !!r && r.at >= start && r.due > rec.day } : null
  })
  const topics = some(rec.topics, n.topics, t => { const x = k.plan?.topics.find(x => x.id === t.k); return x ? { ...t, title: x.title, done: !!rec.ticked['topic ' + t.k] } : null })
  const all = [...problems, ...cards, ...topics]
  return { problems, cards, topics, done: all.filter(x => x.done).length, all: all.length }
}
