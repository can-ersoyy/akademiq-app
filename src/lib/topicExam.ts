import { isPractice, problemsOf, type Problem } from './course'
import * as db from './db'
import { guessMinutes, paperOf } from './exam'
import { askedOf, guessTopic, look, middle, pastExams, sigOf, STYLES, whenOf, writeSlots, type Report, type Slot } from './forensics'
import type { By } from './local'
import { areaOf } from './match'
import { orCloud } from './loop'
import { keepMock, type MockPart } from './mock'
import type { CourseRec, ExamStyle, FileRec, Fingerprint, Level, Topic, TypesetRec } from './types'

/*
 * A mock exam about some topics only. Either it is put together from problems that the course already has, without AI,
 * or an AI writes new problems for it, if the person likes in the style of the past exams.
 */

/** How many problems one exam can have. More do not fit into one answer of an AI. */
export const COUNTS = [3, 4, 5, 6, 8, 10]

export interface Ready { problem: Problem; rec: TypesetRec; /** From a real past exam, not from a practice set. */ past: boolean }
export interface Pool { /** Problems that can be used, by topic, past exams first. */ ready: Map<string, Ready[]>; /** Problems of past exams that have no text yet, by topic. */ waiting: Map<string, number> }

const flat = (s: string) => s.replace(/\s+/g, ' ').trim()

/** Which problems of a course belong to which topic. */
export function poolOf(files: FileRec[], topics: Pick<Topic, 'id' | 'title' | 'problems'>[], typeset: Map<string, TypesetRec>): Pool {
  const live = files.filter(f => !f.deleted && !f.replacedBy), sorted = new Map<string, string[]>(), known = new Set(topics.map(t => t.id))
  for (const t of topics) for (const k of t.problems) sorted.set(k, [...(sorted.get(k) ?? []), t.id])
  const ready = new Map<string, Ready[]>(topics.map(t => [t.id, []])), waiting = new Map<string, number>()
  // Problems that were in an earlier mock exam come last, so that the next one is not the same again.
  const used = new Set(live.filter(f => isPractice(f) && f.category === 'exam').flatMap(f => problemsOf(f).flatMap(p => flat(typeset.get(p.key)?.text ?? '') || [])))
  const newest = pastExams(live).map(f => ({ f, when: whenOf(f) })).sort((a, b) => (b.when ?? 0) - (a.when ?? 0) || b.f.order - a.f.order).map(x => x.f)
  const practice = live.filter(f => isPractice(f) && f.category === 'exercise').sort((a, b) => b.order - a.order)
  for (const file of [...newest, ...practice]) for (const problem of problemsOf(paperOf(file))) {
    const past = !isPractice(file), t = typeset.get(problem.key), rec = t?.sha === file.sha && t.text && (!past || !t.area || t.area === areaOf(problem.file, problem.index)) ? t : undefined
    let mine = sorted.get(problem.key) ?? (file.variantOf ? sorted.get(file.variantOf) : undefined) ?? (file.topicId && known.has(file.topicId) ? [file.topicId] : [])
    if (!mine.length && past && (problem.index >= 0 || rec)) { const g = guessTopic(`${problem.marker.title}\n${rec?.text ?? ''}`, topics); if (g) mine = [g] }
    for (const id of mine) if (rec) ready.get(id)!.push({ problem, rec, past }); else if (past) waiting.set(id, (waiting.get(id) ?? 0) + 1)
  }
  for (const [id, l] of ready) ready.set(id, [...l].sort((a, b) => Number(used.has(flat(a.rec.text))) - Number(used.has(flat(b.rec.text))) || Number(b.past) - Number(a.past)))
  return { ready, waiting }
}

/** Takes problems from the chosen topics in turn, so that each of them gets its share. No problem comes twice. */
export function pickFrom(pool: Pool, ids: string[], count: number): Ready[] {
  const lines = ids.map(id => [...(pool.ready.get(id) ?? [])]), out: { at: number; r: Ready }[] = [], seen = new Set<string>()
  for (let took = true; took && out.length < count;) {
    took = false
    for (const [at, line] of lines.entries()) {
      if (out.length >= count) break
      let r = line.shift()
      while (r && seen.has(flat(r.rec.text))) r = line.shift()
      if (r) { seen.add(flat(r.rec.text)); out.push({ at, r }); took = true }
    }
  }
  // In the exam, problems about the same topic stand together.
  return out.sort((a, b) => a.at - b.at).map(x => x.r)
}

/** The plan of an exam about these topics. Each gets a problem before one gets a second, which goes to what past exams asked most. */
export function slotsFor(topics: Pick<Topic, 'id' | 'title'>[], count: number, report: Report, print?: Fingerprint): Slot[] {
  const share = new Map(report.topics.map(t => [t.id, t.share])), heavy = [...topics].sort((a, b) => (share.get(b.id) ?? 0) - (share.get(a.id) ?? 0))
  const times = new Map<string, number>()
  for (let i = 0; i < count && heavy.length; i++) { const t = heavy[i % heavy.length]; times.set(t.id, (times.get(t.id) ?? 0) + 1) }
  const split = report.exams.filter(e => !e.whole && e.points >= 10), points = Math.min(50, Math.max(2, Math.round(middle(split.map(e => e.points / e.problems))) || 10))
  const styles = print?.styles ?? report.styles, all = styles ? Object.values(styles).reduce((a, b) => a + b, 0) : 0
  const slots = topics.flatMap(t => Array.from({ length: times.get(t.id) ?? 0 }, (): Slot => ({ topics: [{ id: t.id, title: t.title }], points, style: null })))
  if (styles && all) {
    // Each style gets as many problems as its share of the points, and they are dealt out over the whole exam.
    const got = Object.fromEntries(Object.keys(STYLES).map(k => [k, 0])) as Record<ExamStyle, number>
    slots.forEach((s, i) => { const k = (Object.keys(got) as ExamStyle[]).reduce((a, b) => (styles[b] / all * (i + 1) - got[b] > styles[a] / all * (i + 1) - got[a] ? b : a)); got[k]++; s.style = k })
  }
  return slots
}

/** As much time for each problem as in the past exams, else a minute per point. */
function minutesOf(report: Report, parts: MockPart[]): number {
  const each = middle(report.exams.filter(e => !e.whole).map(e => guessMinutes(e.file) / e.problems)), points = parts.reduce((n, p) => n + (p.points ?? 10), 0)
  return Math.min(300, Math.max(20, Math.round((each ? each * parts.length : points) / 5) * 5))
}
function nameFor(topics: Pick<Topic, 'title'>[]): string {
  const more = topics.length - 2
  return `Mock exam, ${new Date().toLocaleDateString([], { day: 'numeric', month: 'short' })}: ${topics.slice(0, 2).map(t => t.title).join(', ')}${more > 0 ? ` and ${more} more` : ''}`
}

export interface Made { id: string; /** How many problems it has. */ count: number }

/** Puts an exam together from problems that the course already has. No AI. */
export async function reuseExam(course: CourseRec, ids: string[], count: number): Promise<Made> {
  const { files, topics, report } = await look(course.id), typeset = new Map((await db.list('typeset', course.id)).map(t => [t.id, t])), mine = topics.filter(t => ids.includes(t.id))
  const parts = pickFrom(poolOf(files, topics, typeset), mine.map(t => t.id), count).map(({ problem: p, rec }): MockPart => ({ solutionSha: rec.solutionSha, text: rec.text, solution: rec.solution, result: rec.result, doubt: rec.doubt, model: rec.model, images: rec.images, points: p.marker.points, title: p.marker.title, level: p.marker.level }))
  if (!parts.length) throw new Error('notext')
  return { id: await keepMock(course, parts, nameFor(mine), `${minutesOf(report, parts)} minutes`), count: parts.length }
}

export interface Wish { ids: string[]; count: number; /** In the style of the past exams, whose problems the AI then reads. */ like: boolean; level: Level }
/** Lets an AI write an exam with new problems about the chosen topics. Uses one request. */
export const writeExam = (course: CourseRec, wish: Wish, by: By, step: (label: string) => void = () => {}, model?: string): Promise<Made> => orCloud(by, by => writeBy(course, wish, by, step, model))
async function writeBy(course: CourseRec, { ids, count, like, level }: Wish, by: By, step: (label: string) => void, model?: string): Promise<Made> {
  step('Getting ready')
  const { files, topics, report } = await look(course.id), mine = topics.filter(t => ids.includes(t.id))
  if (!mine.length) throw new Error('no topics')
  // What AI found out about the exams earlier is used, but never asked for here. Traps and combinations can be about topics that were not chosen.
  const kept = like ? (await db.get('course', course.id))?.fingerprint : undefined
  const print = kept?.sig === sigOf(files) ? { ...kept, traps: [], combos: kept.combos.filter(c => c.topics.every(t => t.id && ids.includes(t.id))) } : undefined
  // Past exams on scans cannot be read. Then the chapters have to be enough.
  const all = like ? (await askedOf(report, topics).catch(() => [])).map(a => (a.topics.length ? a : { ...a, topics: [guessTopic(a.text, topics) ?? []].flat() })) : []
  const near = all.filter(a => a.topics.some(t => ids.includes(t)))
  const slots = slotsFor(mine, count, like ? report : { ...report, styles: null }, print)
  step('Writing the exam')
  const parts = (await writeSlots(course, slots, print, topics, near.length ? near : all.slice(-6), by, step, level, model)).slice(0, count)
  // Half an exam would only look like one.
  if (!parts.length || parts.length * 2 < slots.length) throw new Error('no problems')
  return { id: await keepMock(course, parts, nameFor(mine), `${minutesOf(report, parts)} minutes`), count: parts.length }
}
