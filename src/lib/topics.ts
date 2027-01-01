import { homeOf, inOrder, knownOf, takeIn } from './assign'
import { isPractice, pretty, problemsOf } from './course'
import { backend } from './backend'
import * as db from './db'
import { shortId } from './importer'
import type { By } from './local'
import { readOutline, type DraftTopic } from './parse'
import { topicsOf } from './notebooks'
import { moved } from './order'
import { moreHere } from './small'
import { orCloud } from './loop'
import { syncSoon } from './sync'
import { carryLesson, carryPlan } from './translate'
import type { CourseRec, DailyRec, Depth, FileRec, LessonRec, PlanRec, SectionKind, Topic } from './types'
import { forgetTopics, pagesKey, writeParts } from './writer'

/** Topics that the person puts into a course that exists: typed in, or suggested by an AI and then chosen. */
export interface Wish { /** What the new topics should be about. Empty: whatever the course still lacks. */ focus?: string; count: number }

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\d+#]+/gu, ' ').trim()
/** True if one of these topics already has this name, apart from capitals and signs. */
export const isThere = (title: string, topics: Pick<Topic, 'title'>[]) => { const k = plain(title); return !!k && topics.some(t => plain(t.title) === k) }

/** What an AI gets to read before it suggests topics. What matters most comes first, because a small model only gets the beginning. */
export function materialForMore(course: Pick<CourseRec, 'info'>, topics: Topic[], files: FileRec[], { focus, count }: Wish, room = 60_000): string {
  const real = files.filter(f => !f.deleted && !f.replacedBy && !f.topicId && f.category !== 'note' && !isPractice(f)).sort((a, b) => a.order - b.order)
  const lectures = real.filter(f => f.category === 'lecture'), sheets = real.filter(f => f.category === 'exercise' || f.category === 'exam')
  const problems = sheets.flatMap(f => problemsOf(f).filter(p => p.index >= 0 && p.marker.title).map(p => `- ${p.marker.title}`))
  return [`Number of new topics: about ${count}`,
    ...(focus?.trim() ? ['', 'WHAT THE STUDENT WANTS:', focus.trim().slice(0, 2000)] : []),
    ...(course.info ? ['', 'NOTES FROM THE STUDENT ABOUT THE COURSE:', course.info.slice(0, 4000)] : []),
    ...(topics.length ? ['', 'TOPICS THAT THE COURSE ALREADY HAS:', ...topics.map(t => `- ${t.title}`), '', 'WHAT THEY COVER:', ...topics.filter(t => t.summary).map(t => `- ${t.title}: ${t.summary}`)] : []),
    ...(lectures.length ? ['', 'LECTURE FILES OF THE COURSE:', ...lectures.map(f => `- ${pretty(f.name)}`)] : []),
    ...(problems.length ? ['', 'PROBLEMS OF THE COURSE:', ...new Set(problems)] : [])].join('\n').slice(0, room)
}

/** Lets an AI suggest topics that the course does not have yet. Nothing is saved. Uses one request. */
export const suggestMore = (course: CourseRec, wish: Wish, by: By, model?: string): Promise<DraftTopic[]> => orCloud(by, by => suggestBy(course, wish, by, model))
async function suggestBy(course: CourseRec, wish: Wish, by: By, model?: string): Promise<DraftTopic[]> {
  const [plan, files] = await Promise.all([db.get('plan', course.id), db.list('file', course.id)]), have = plan?.topics ?? []
  const context = materialForMore(course, have, files, wish, by === 'device' ? 3000 : undefined)
  const found = by === 'device' ? await moreHere(course.title, context, wish.count, course.lang) : readOutline((await backend.ai({ mode: 'outline', base: 'more', model, lang: course.lang, title: course.title, context, labels: [] }, [])).text).topics
  const fresh = found.filter((t, i) => !isThere(t.title, have) && !isThere(t.title, found.slice(0, i)))
  if (!fresh.length) throw new Error('no topics')
  return fresh
}

/** Puts topics at the end of a course, and has them written if wanted. A course without topics gets its first ones. Returns their ids. */
export async function addTopics(course: Pick<CourseRec, 'id'>, drafts: Pick<DraftTopic, 'title' | 'summary' | 'look'>[], write: boolean): Promise<string[]> {
  const added: Topic[] = []
  for (const d of drafts) {
    const title = d.title.replace(/\s+/g, ' ').trim().slice(0, 140)
    // A name of its own, and not the next number: another device or the AI may be adding topics at the same time.
    if (title) added.push({ id: 'u' + (await shortId(crypto.randomUUID())), title, summary: d.summary.trim().slice(0, 400), look: d.look || title, sources: [], problems: [], own: true })
  }
  if (!added.length) return []
  await db.update('plan', course.id, p => {
    const old = p && !(p as { gone?: boolean }).gone ? p : undefined
    // Without a plan no file has found its topic yet, so none of them is known.
    return old ? { ...old, topics: [...old.topics, ...added], at: Date.now() } : { id: course.id, courseId: course.id, topics: added, known: [], model: '', at: Date.now() }
  })
  const ids = added.map(t => t.id)
  if (write) await writeParts(course.id, { topics: ids })
  syncSoon(200)
  return ids
}

// Changing the topics of a course ------------------------------------------------

/*
 * The plan is changed first, in one step, and remembers which topics are gone and where they went. Then everything that
 * belongs to them follows. If that is interrupted, or another device sends something for a topic that is gone, it is put
 * right when the course is opened the next time.
 */
export type TopicProblem = 'archived' | 'gone' | 'empty' | 'taken'
export class TopicError extends Error { constructor(readonly why: TopicProblem) { super(why) } }
/** Longest name and description. Two descriptions that are merged can be as long as this together. */
export const LONGEST = { title: 140, summary: 800 }

/** Changes the plan in one step. `f` gives back the same plan if there is nothing to do. */
async function change(courseId: string, f: (p: PlanRec) => PlanRec): Promise<void> {
  const course = await db.get('course', courseId), plan = await db.get('plan', courseId)
  if (!course || course.deleted || !plan) throw new TopicError('gone')
  if (course.archived) throw new TopicError('archived')
  // Tried first, so that nothing is written if it is not possible.
  if (f(plan) === plan) return
  let was = plan, now = plan, bad: unknown
  await db.update('plan', courseId, p => {
    was = p!
    try { if ((p as { gone?: boolean }).gone) throw new TopicError('gone'); now = f(p!); return now === p ? p : (now = { ...now, at: Date.now() }) } catch (e) { bad = e; return p! }
  })
  if (bad) throw bad
  await carryPlan(course, was, now)
}
const topicIn = (p: PlanRec, id: string) => { const t = p.topics.find(t => t.id === id); if (!t) throw new TopicError('gone'); return t }

/** Gives a topic another name, and another description if there is one. */
export async function renameTopic(courseId: string, id: string, to: { title: string; summary?: string }): Promise<void> {
  const title = to.title.replace(/\s+/g, ' ').trim().slice(0, LONGEST.title)
  if (!title) throw new TopicError('empty')
  await change(courseId, p => {
    const t = topicIn(p, id), summary = to.summary === undefined ? t.summary : to.summary.trim().slice(0, LONGEST.summary)
    if (title === t.title && summary === t.summary) return p
    // Only a new name can be taken: two topics that already share one can still get another description.
    if (title !== t.title && isThere(title, p.topics.filter(x => x.id !== id))) throw new TopicError('taken')
    return { ...p, topics: p.topics.map(x => (x.id === id ? { ...x, title, summary, ...(x.look === x.title ? { look: title } : {}), named: Date.now() } : x)) }
  })
  syncSoon()
}
/** Moves a topic up (-1) or down (1), or by several places. */
export async function moveTopic(courseId: string, id: string, by: number): Promise<void> {
  await change(courseId, p => {
    const at = p.topics.indexOf(topicIn(p, id)), to = Math.max(0, Math.min(p.topics.length - 1, at + by))
    return to === at ? p : { ...p, topics: moved(p.topics, at, to), sorted: Date.now() }
  })
  syncSoon()
}
/** Puts all topics into this order. Topics that it does not name come last. */
export async function orderTopics(courseId: string, ids: string[]): Promise<void> {
  await change(courseId, p => { const topics = inOrder(p.topics, ids); return topics.every((t, i) => t === p.topics[i]) ? p : { ...p, topics, sorted: Date.now() } })
  syncSoon()
}
const without = (p: PlanRec, t: Topic, to: string): PlanRec => ({ ...p, topics: p.topics.filter(x => x.id !== t.id), known: [...knownOf(p)], removed: { ...p.removed, [t.id]: { to, title: t.title } } })
/** Deletes a topic with its text, questions, explained terms and quizzes. Its problems, practice sets and notebooks stay in the course. */
export async function deleteTopic(courseId: string, id: string): Promise<void> {
  await change(courseId, p => without(p, topicIn(p, id), ''))
  await settleTopics(courseId)
  syncSoon()
}
/** Puts everything of one topic into another one, which keeps its name. */
export async function mergeTopics(courseId: string, from: string, into: string): Promise<void> {
  if (from === into) return
  await change(courseId, p => {
    const a = topicIn(p, from), b = topicIn(p, into), look = b.look ?? a.look
    const summary = [b.summary, ...(b.summary.includes(a.summary) ? [] : [a.summary])].filter(Boolean).join(' ').slice(0, LONGEST.summary)
    const wish = [...new Set([b.wish, a.wish])].filter(Boolean).join('\n')
    const t: Topic = { ...takeIn(b, a), summary, ...(look ? { look } : {}), ...(wish ? { wish } : {}), ...(a.own || b.own ? { own: true } : {}), named: Date.now() }
    const next = without(p, a, into)
    return { ...next, topics: next.topics.map(x => (x.id === into ? t : x)) }
  })
  await settleTopics(courseId)
  syncSoon()
}

const SECTIONS: SectionKind[] = ['idea', 'explanation', 'formulas', 'example', 'mistakes'], LENGTHS: (Depth | undefined)[] = [undefined, 'short', 'full', 'deep']
/** Figures and sources are named by their number, so those of a text that comes behind another one count on. */
const shifted = (pictures: number, sources: number, own: number) => (s: string) => {
  const t = s.replace(/\(fig:\s*(\d+)\s*:/g, (_, n: string) => `(fig:${Number(n) + pictures}:`)
  return !own || !sources ? t : t.replace(/ \[(\d+(?:, \d+)*)\](?!\()/g, (all, list: string) => { const n = list.split(', ').map(Number); return n.every(x => x >= 1 && x <= own) ? ` [${n.map(x => x + sources).join(', ')}]` : all })
}
/** Two texts as one: every part of `b` stands behind the same part of `a`, under the name of its topic. */
export function joinLessons(a: LessonRec, b: LessonRec, title: string): { lesson: LessonRec; fix: (s: string) => string } {
  const fix = shifted(a.images.length, a.web?.length ?? 0, b.web?.length ?? 0), n = a.cards.length, web = [...(a.web ?? []), ...(b.web ?? [])]
  const sections = SECTIONS.flatMap(kind => {
    const x = a.sections.find(s => s.kind === kind), y = b.sections.find(s => s.kind === kind)
    return x && y ? [{ kind, text: `${x.text}\n\n### ${title}\n\n${fix(y.text)}` }] : x ? [x] : y ? [{ kind, text: fix(y.text) }] : []
  })
  const depth = LENGTHS[Math.max(LENGTHS.indexOf(a.depth), LENGTHS.indexOf(b.depth))]
  // `missing` is left out on purpose: the writer would replace the parts that it names, together with what was merged into them.
  const { missing: _m, web: _w, depth: _d, extras: _e, v: _v, took, ...rest } = a
  return { fix, lesson: { ...rest, sections, cards: [...a.cards, ...b.cards.map(c => ({ q: fix(c.q), a: fix(c.a) }))], images: [...a.images, ...b.images], ...(web.length ? { web } : {}), ...(depth ? { depth } : {}), ...(a.extras && b.extras ? { extras: true } : {}),
    model: b.model.startsWith('device:') ? b.model : a.model, took: { ...took, ...Object.fromEntries(Object.entries(b.took ?? {}).map(([id, at]) => [id, at + n])), [b.id.slice(b.courseId.length + 1)]: n } } }
}

/** Lets everything that still belongs to a deleted or merged topic follow it. Safe to call at any time and as often as wanted. */
export async function settleTopics(courseId: string): Promise<void> {
  const [course, plan] = await Promise.all([db.get('course', courseId), db.get('plan', courseId)]), gone = Object.keys(plan?.removed ?? {})
  if (!course || course.deleted || course.archived || !plan || !gone.length) return
  for (const id of gone) {
    const home = homeOf(plan.removed, id), topic = plan.topics.find(t => t.id === home)
    // Taken in by a topic that is not known here: nothing is touched.
    if (home && !topic) continue
    await settle(courseId, id, plan.removed![id].title, topic)
  }
  await forgetTopics(courseId, gone)
}
async function settle(courseId: string, id: string, title: string, topic: Topic | undefined) {
  const old = `${courseId}/${id}`, to = topic && `${courseId}/${topic.id}`, text = await db.get('lesson', old)
  if (text && topic && to) {
    const there = await db.get('lesson', to), from = pagesKey(topic)
    if (!there) {
      // `from` says that the text fits the pages of the topic. Otherwise the writer would write it anew.
      const now: LessonRec = { ...text, id: to, ...(text.from ? { from } : {}), took: { ...text.took, [id]: 0 }, at: Date.now() }
      await db.put('lesson', now); await carryLesson(now, [{ rec: text }])
    } else if (there.took?.[id] === undefined) {
      const { lesson, fix } = joinLessons(there, text, title), now: LessonRec = { ...lesson, ...(there.from || text.from ? { from } : {}), at: Date.now() }
      await db.put('lesson', now); await carryLesson(now, [{ rec: there }, { rec: text, fix }])
    }
  }
  const [terms, reviews, files, quizzes, daily, translations] = await Promise.all([db.list('term', courseId), db.list('review', courseId), db.list('file', courseId), db.list('quiz', courseId), db.get('daily', courseId), db.list('translation', courseId)])
  const first = to ? (await db.get('lesson', to))?.took?.[id] : undefined, prefix = `card:${old}:`
  /** The new name of a question. Empty: it is gone. */
  const card = (k: string) => (to && first !== undefined ? `card:${to}:${first + Number(k.slice(prefix.length))}` : '')
  const dropped = new Set<string>()
  for (const t of terms) if (t.place.startsWith(`${old}/`)) { if (to) await db.update('term', t.id, x => ({ ...x!, place: to + x!.place.slice(old.length) })); else { dropped.add(`term:${t.id}`); await db.remove('term', t.id) } }
  for (const r of reviews) {
    if (dropped.has(r.id)) { await db.remove('review', r.id); continue }
    if (!r.id.startsWith(prefix)) continue
    const now = card(r.id)
    if (now) await db.update('review', now, x => (x && !(x as { gone?: boolean }).gone && x.at >= r.at ? x : { ...r, id: now }))
    await db.remove('review', r.id)
  }
  for (const f of files) if (!f.deleted && topicsOf(f).includes(id)) await db.update('file', f.id, x => {
    const { topicId: _i, topicIds: _l, ...rest } = x!, ids = [...new Set(topicsOf(x!).flatMap(t => (t !== id ? t : topic?.id ?? [])))]
    return { ...rest, ...(ids.length ? { topicId: ids[0] } : {}), ...(ids.length > 1 || (!ids.length && !isPractice(x!)) ? { topicIds: ids } : {}) }
  })
  // They were made from a text that is gone or has changed. New ones can be made from the new text.
  for (const s of await db.list('steps', courseId)) if (s.topicId === id) await db.remove('steps', s.id)
  for (const q of quizzes) if (q.topicId === id && !q.deleted) await db.update('quiz', q.id, x => (topic ? { ...x!, topicId: topic.id } : { ...x!, deleted: true }))
  if (daily) {
    const next = retask(daily, id, topic?.id ?? '', k => (k.startsWith(prefix) ? card(k) : dropped.has(k) ? '' : k))
    if (JSON.stringify(next) !== JSON.stringify(daily)) await db.update('daily', courseId, x => (x ? retask(x, id, topic?.id ?? '', k => (k.startsWith(prefix) ? card(k) : dropped.has(k) ? '' : k)) : next))
  }
  for (const t of translations) if (t.what === `lesson/${old}`) await db.remove('translation', t.id)
  // Last, so that whatever was interrupted before begins here again.
  if (text) await db.remove('lesson', old)
}
/** The tasks of a day without a topic that is gone, or with the one that took it in. */
function retask(d: DailyRec, id: string, to: string, card: (k: string) => string): DailyRec {
  const list = (tasks: DailyRec['topics'], name: (k: string) => string) => [...new Map(tasks.flatMap(t => { const k = name(t.k); return k ? [[k, { ...t, k }] as const] : [] }).reverse()).values()].reverse()
  const topic = (k: string) => (k === id ? to : k), { [`topic ${id}`]: ticked, ...others } = d.ticked, { [id]: revised, ...rest } = d.revised
  // Whoever ticked off only one of the two still has the other one to do.
  const both = ticked && to && !d.topics.some(t => t.k === to) ? { [`topic ${to}`]: ticked } : {}
  return { ...d, cards: list(d.cards, card), topics: list(d.topics, topic), ticked: { ...others, ...both }, skipped: [...new Set(d.skipped.map(k => card(topic(k))).filter(Boolean))], revised: revised && to ? { ...rest, [to]: Math.max(revised, rest[to] ?? 0) } : rest }
}
