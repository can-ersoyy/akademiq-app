import { stayAwake } from './awake'
import { ApiError, backend } from './backend'
import { askHealed } from './heal'
import * as db from './db'
import { isPractice, problemsOf, pretty, type Problem } from './course'
import { pdfOf } from './pdf'
import { readText } from './pdftext'
import { DEPTHS, enoughParts, partText, readParts, renumber, USUAL, wordCount, type PartPlan } from './depth'
import { lookUp } from './web'
import { cite, coverage, joinLesson, readPlan, readTypeset, sameNumbers, type LessonText } from './parse'
import { joinPlans } from './assign'
import { areaOf, assign, CODE, misplaced } from './match'
import { cleanVisuals, insertAfter, paragraphs } from './visuals'
import { importing, separate, unsplit } from './separate'
import { ownFor, PASTE } from './own'
import { firstSet, writePractice } from './practice'
import { matchMarker, slicesOf, type DocText } from './split'
import { lessonHere } from './small'
import { LoopError, UseCloud } from './loop'
import { hasLocal } from './local'
import { nextBatch, queue, waiting } from './translate'
import type { Lang } from './languages'
import type { By } from './local'
import { openFile, syncSoon } from './sync'
import { isVideoNotes, parseVideo, videoDoc } from './video'
import type { CourseRec, Depth, FileRec, LessonRec, PlanRec, Source, Topic, TypesetRec } from './types'
import { VERSIONS } from './versions'

/*
 * Writes a course with AI, one request at a time: first the table of contents, then topics and
 * typeset problems in turns. Every finished piece is saved at once, so it can stop and go on anywhere.
 */
export interface WriterState { courseId: string | null; label: string; until: number; note: string; /** The part that is being written. */ unit?: string }
let state: WriterState = { courseId: null, label: '', until: 0, note: '' }
const subs = new Set<() => void>()
export const writerState = () => state
export const onWriter = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
const set = (s: Partial<WriterState>) => { state = { ...state, ...s }; hold(); subs.forEach(f => f()) }
/** The screen stays on while it writes, also between two steps and in short waits. Waiting for hours or until tomorrow would only empty the battery. */
const SHORT = 10 * 60_000
let letGo: (() => void) | null = null
function hold() {
  const on = !!state.courseId && state.until - Date.now() <= SHORT
  if (on) letGo ??= stayAwake(); else { letGo?.(); letGo = null }
}

type Unit = { id: string; label: string; run: () => Promise<unknown>; /** Cannot be divided any further. false: it can. */ last?: boolean; /** The person picked the model for it, so no other one takes over. */ chosen?: boolean }
export interface Progress { planned: boolean; topics: number; topicsDone: number; problems: number; problemsDone: number; failed: number; /** Parts that did not work and come again later. */ waiting: number; /** Topics that get practice problems, and those that have them. */ sets: number; setsDone: number; /** Topics that get tips and visuals later on, and those that have them. */ extras: number; extrasDone: number }

const PAGES = 16
/** What the person asked for last. It comes before everything else. */
let first: { courseId: string; problem?: string; sheet?: string; topic?: string } | null = null
let wake: (() => void) | null = null
/** Counts what the person asked for. A wait that would begin after that is skipped, so no tap gets lost. */
let pokes = 0, seen = 0
let loop: Promise<void> | null = null
let more = false
/** Other windows of the app. Only one of them writes, so it has to hear what is asked for in the others. */
const windows = typeof BroadcastChannel === 'function' ? new BroadcastChannel('akademiq-writer') : null
if (windows) { windows.onmessage = () => { calm(); pokes++; wake?.(); set({}); go() }; (windows as { unref?: () => void }).unref?.() }
/** Something was started, stopped or chosen: shows it at once and ends every wait. */
function poke() { pokes++; wake?.(); set({}); windows?.postMessage(0) }

/*
 * What is to be written. Without a scope it is everything. `true` means all of one kind, also what is added later.
 * It is kept on the device beside `write`, stays while a course is paused, and ends when everything in it is there.
 */
export const PARTS = ['topics', 'exercises', 'exams', 'practice', 'extras'] as const
export type PartKind = (typeof PARTS)[number]
export type Scope = Partial<Record<PartKind, true | string[]>>
export const inScope = (scope: Scope | null, kind: PartKind, id: string) => { const v = scope?.[kind]; return !scope || v === true || !!v?.includes(id) }
const some = (v: true | string[] | undefined) => v === true || !!v?.length
export const scopeOf = async (courseId: string) => (await db.meta<Scope | null>(`scope:${courseId}`)) ?? null
export function joinScopes(a: Scope, b: Scope): Scope {
  const out: Scope = {}
  for (const k of PARTS) { const x = a[k], y = b[k]; if (x === true || y === true) out[k] = true; else if (some(x) || some(y)) out[k] = [...new Set([...(x ?? []), ...(y ?? [])])] }
  return out
}
export const writeModelOf = async (courseId: string): Promise<string | undefined> => (await db.meta<string | null>(`model:${courseId}`)) ?? undefined
async function applyHow(courseId: string, how?: Pick<How, 'by' | 'model'>) {
  if (!how) return
  if (how.by === 'device') {
    await db.update('course', courseId, c => ({ ...c!, by: 'device' }))
    await db.setMeta(`model:${courseId}`, null)
  } else {
    await db.update('course', courseId, c => { if (!c || c.by !== 'device') return c!; const { by: _, ...rest } = c; return rest })
    await db.setMeta(`model:${courseId}`, how.model || null)
  }
}
/** Writes only these parts. While the course is being written they join what is already in line, and come first. */
export async function writeParts(courseId: string, parts: Scope, replace = false, how?: Pick<How, 'by' | 'model'>) {
  await applyHow(courseId, how)
  const now = await scopeOf(courseId), on = await isOn(courseId)
  await begin(courseId, replace || !on ? parts : now && joinScopes(now, parts))
}

export const isOn = async (courseId: string) => (await db.meta<boolean>(`write:${courseId}`)) === true
/** Starts a course that AI has not touched yet, unless the person said no or another device is on it. */
export async function autoStart(courseId: string) {
  if (!backend.signedIn() || (await db.meta(`write:${courseId}`)) !== undefined) return
  const c = await db.get('course', courseId)
  if (!c || c.deleted || c.archived || c.ai === false || !(await db.list('file', courseId)).some(f => f.category !== 'note') || (await db.get('plan', courseId)) || (await db.list('typeset', courseId)).length) return
  await startWriting(courseId)
}
/** Writes everything that is missing. */
export async function startWriting(courseId: string, how?: Pick<How, 'by' | 'model'>) {
  await applyHow(courseId, how)
  await begin(courseId, null)
}
/** Goes on after a pause, with the same parts as before. */
export const resumeWriting = async (courseId: string) => begin(courseId, await scopeOf(courseId))
async function begin(courseId: string, scope: Scope | null) {
  // The scope is there before the switch is on, so the writer never starts with the wrong parts.
  await db.setMeta(`scope:${courseId}`, scope); await db.setMeta(`fails:${courseId}`, {}); await db.setMeta(`later:${courseId}`, {}); await db.setMeta(`write:${courseId}`, true)
  front = courseId; calm(); poke(); go()
}
/** The course that the person started last goes first. */
let front = ''

/*
 * Parts that did not work for a reason that may pass, such as an overloaded model, go on a list and come again later, each
 * time after a longer wait. The rest of the course goes on meanwhile. The list is kept on the device, beside `fails`.
 */
type Later = Record<string, { n: number; until: number; /** When it failed first. */ since?: number }>
const MIN = 60_000, laterOf = async (courseId: string) => (await db.meta<Later>(`later:${courseId}`)) ?? {}
const failsOf = async (courseId: string) => (await db.meta<Record<string, number>>(`fails:${courseId}`)) ?? {}
/** Different parts that failed one after the other. If nothing works at all, everything waits. */
const row = new Set<string>()
let outage = 0
/** Kinds of request for which the server has no free model until then. */
const resting = new Map<string, { until: number; note: string }>()
/** Parts whose connection broke. They do not count as failed. */
const dropped = new Map<string, { n: number; until: number }>()
function calm() { row.clear(); outage = 0; resting.clear(); dropped.clear() }
/** The task that the server knows for a part. Each can have its own models. */
const taskOf = (id: string) => (id === 'plan' || id.startsWith('extend:') ? 'plan' : id.startsWith('split:') ? 'split' : id.startsWith('practice:') ? 'practice' : id.startsWith('extras:') ? 'extras' : id.startsWith('t:') ? 'translate' : id.includes('#') ? 'typeset' : 'lesson')
/** Until when a part has to wait. 0: it does not. */
function untilOf(courseId: string, id: string, later: Later): number {
  const t = Math.max(later[id]?.until ?? 0, resting.get(taskOf(id))?.until ?? 0, dropped.get(`${courseId} ${id}`)?.until ?? 0)
  return t > Date.now() ? t : 0
}
if (typeof addEventListener === 'function') addEventListener('online', () => { if (dropped.size) { dropped.clear(); pokes++; wake?.() } })
// Timers stand still while a phone or tablet sleeps. If the wait is over by the clock, it goes on at once.
if (typeof document !== 'undefined') document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && state.until && state.until <= Date.now()) wake?.() })
/** Separates sheets into problems that were not recognised at import, and lets a finished course take them in. */
export async function separateMissing(courseId: string) {
  const course = await db.get('course', courseId), todo = (await db.list('file', courseId)).filter(f => unsplit(f) && f.splitTried !== f.sha)
  if (!course || course.deleted || course.archived || !todo.length || await isOn(courseId)) return
  const p = await progressOf(courseId), finished = p.planned && p.topicsDone + p.problemsDone + p.failed >= p.topics + p.problems, ai = backend.signedIn() && course.ai !== false
  let found = 0
  for (const f of todo) found += await separate(f.id, ai)
  if (found && finished && ai) await startWriting(courseId)
}
/** Leaves the rest of a course to the cloud, or gives it to the AI on this device. */
export async function writeBy(courseId: string, by: 'cloud' | 'device') { await db.update('course', courseId, c => { const { by: _, ...rest } = c!; return by === 'device' ? { ...rest, by } : rest }); await resumeWriting(courseId) }
/** Pauses at once. A request that is already with the AI still finishes in the background, and its text is saved. */
export async function stopWriting(courseId: string) { await db.setMeta(`write:${courseId}`, false); if (first?.courseId === courseId) first = null; poke() }
/** Moves the sheet of a problem to the front of the line. */
export async function writeNow(p: Problem) { first = { courseId: p.file.courseId, problem: p.key }; await writeParts(p.file.courseId, { [kindOf(p.file)]: [p.file.id] }) }
/** Typesets one sheet, or writes one topic, before anything else. */
export async function writeSheet(f: FileRec) { first = { courseId: f.courseId, sheet: f.id }; await writeParts(f.courseId, { [kindOf(f)]: [f.id] }) }
/** With `more`, this topic gets its own length, and the text goes into what the person wished for. */
export async function writeTopic(courseId: string, topicId: string, more?: { depth?: Depth; wish?: string; /** One that the person picked for the first text of this topic. */ model?: string }) {
  await setPicked(courseId, topicId, more?.model)
  if (more) await db.update('plan', courseId, p => ({ ...p!, topics: p!.topics.map(t => { if (t.id !== topicId) return t; const { depth: _d, wish: _w, ...rest } = t; return { ...rest, ...(more.depth ? { depth: more.depth } : {}), ...(more.wish ? { wish: more.wish } : {}) } }), at: Date.now() }))
  first = { courseId, topic: topicId }; await writeParts(courseId, { topics: [topicId] }) }
/** Models that were picked for topics without a text yet. The choice ends with the text, or when the topic is started without one. */
const pickedOf = async (courseId: string) => (await db.meta<Record<string, string>>(`picked:${courseId}`)) ?? {}
async function setPicked(courseId: string, topicId: string, model?: string) { const { [topicId]: was, ...rest } = await pickedOf(courseId); if (was || model) await db.setMeta(`picked:${courseId}`, model ? { ...rest, [topicId]: model } : rest) }
/** True while the text of this problem is still to come. */
export async function onItsWay(p: Problem): Promise<boolean> {
  const f = p.file
  if (!(await isOn(f.courseId)) || !inScope(await scopeOf(f.courseId), kindOf(f), f.id)) return false
  const fails = await failsOf(f.courseId), c = chunksOf(f, (await shelf(f.courseId)).solutionOf(f)).find(c => c.problems.some(x => x.key === p.key))
  return !c || Math.max(fails[`${c.id}/${p.marker.id}`] ?? 0, c.problems.length === 1 ? fails[c.id] ?? 0 : 0) < 3
}
const kindOf = (f: FileRec): PartKind => (f.category === 'exam' ? 'exams' : 'exercises')

/** Same, but only while the course is being written anyway. Says if the text is on its way. */
export async function preferNow(p: Problem): Promise<boolean> {
  await autoStart(p.file.courseId)
  if (!(await isOn(p.file.courseId)) || (await db.get('typeset', p.key)) || !inScope(await scopeOf(p.file.courseId), kindOf(p.file), p.file.id)) return false
  first = { courseId: p.file.courseId, problem: p.key }; go()
  return true
}

/** Continues wherever this device was writing. Call it when the app starts. While another window writes, this one waits to take over. */
export function go() {
  // Called while the loop is just ending: without a note, what was asked for would wait until the next call.
  if (loop) { more = true; return }
  more = false
  loop = (navigator.locks ? navigator.locks.request('akademiq-writer', work) : work()).catch(e => console.warn('akademiq writer', e)).finally(() => { loop = null; set({ courseId: null, label: '', until: 0, unit: undefined }); if (more) go() })
}

async function work() {
  const account = db.account()
  for (;;) {
    if (!backend.signedIn() || db.account() !== account) return
    seen = pokes
    let next: { course: CourseRec; unit: Unit } | null = null, soonest = Infinity, asleep = 0, sleeper: string | null = null, again = false
    for (const course of (await db.list('course')).sort((a, b) => Number(b.id === front) - Number(a.id === front))) {
      if (course.deleted || !(await isOn(course.id)) || (await importing(course.id))) continue
      // After a crash the model is turned off, so this also keeps a course from closing the app again and again.
      if (course.by === 'device' && !hasLocal()) { await db.setMeta(`write:${course.id}`, false); set({ note: 'nomodel' }); return }
      const later = await laterOf(course.id), unit = await nextUnit(course, id => !!untilOf(course.id, id, later))
      if (unit) { next = { course, unit }; break }
      const rest = await nextUnit(course)
      if (!rest) {
        // Something new may have been chosen while this was looking.
        if (pokes !== seen) { again = true; break }
        await db.setMeta(`write:${course.id}`, false); await db.setMeta(`later:${course.id}`, {}); await db.setMeta(`scope:${course.id}`, null); set({}); continue
      }
      soonest = Math.min(soonest, untilOf(course.id, rest.id, later), ...Object.values(later).map(l => l.until).filter(t => t > Date.now())); asleep += waitingIn(later); sleeper ??= course.id
    }
    if (again) continue
    if (!next) {
      const t = await translateNext(account)
      if (t === false) return
      if (t === true) continue
      soonest = Math.min(soonest, t ?? Infinity)
      if (soonest === Infinity) return
      set({ courseId: sleeper ?? state.courseId, label: '', unit: undefined })
      const why = [...resting.values()].find(r => r.until > Date.now())?.note
      await pause(Math.max(1000, soonest - Date.now()), why ?? (asleep ? `${asleep} ${asleep === 1 ? 'part did' : 'parts did'} not work and will be tried again` : 'The free AI models need a break'))
      continue
    }
    const { course, unit } = next
    set({ courseId: course.id, label: unit.label, until: 0, note: '', unit: unit.id })
    try {
      await unit.run()
      await worked(course.id, unit.id)
      syncSoon()
    } catch (e) {
      if (!(await failed(e, course.id, unit, account, () => db.setMeta(`write:${course.id}`, false)))) return
    }
  }
}
/** The person paused before the request went out. */
class Stopped extends Error {}
/** Reading and drawing the pages takes a while. Whoever pauses meanwhile should not lose a request. */
async function still(courseId: string) { if (!(await isOn(courseId))) throw new Stopped() }
const waitingIn = (later: Later) => Object.values(later).filter(l => l.until > Date.now()).length
async function worked(courseId: string, id: string) {
  // After a time without internet, nobody has to wait any longer.
  if (dropped.size > 2) dropped.clear(); else dropped.delete(`${courseId} ${id}`)
  row.clear(); outage = 0
  const { [id]: was, ...rest } = await laterOf(courseId)
  if (was) await db.setMeta(`later:${courseId}`, rest)
}
async function count(courseId: string, id: string, all = false) {
  const fails = await failsOf(courseId), n = all ? 3 : (fails[id] ?? 0) + 1
  await db.setMeta(`fails:${courseId}`, { ...fails, [id]: n })
  // A topic that could not be written again keeps its text. The page says so, and only the person asks once more.
  const topicId = id.startsWith('again:') ? id.slice(`again:${courseId}/`.length) : '', wish = topicId && (await againOf(courseId))[topicId]
  if (wish && n >= 3) await setAgain(courseId, topicId, { ...wish, failed: true })
}
/** Waits, puts the part on the list or counts, whatever fits the problem. false: the work has to stop. */
async function failed(e: unknown, courseId: string, unit: { id: string; last?: boolean; chosen?: boolean }, account: string, giveUp: () => Promise<unknown>): Promise<boolean> {
  if (db.account() !== account) return false
  if (e instanceof Stopped) return true
  const api = e instanceof ApiError ? e : null, why = api?.message ?? ''
  if (['nokey', 'blocked', 'signin', 'ownkey', 'owncredit', 'ollama', 'novision'].includes(why) || (why === 'model' && !unit.chosen)) { await giveUp(); set({ note: why }); return false }
  // Whoever closes the window of the own chatbot pauses the course. Otherwise it would open again a minute later.
  if (why === 'pasteclosed') { await giveUp(); set({ note: why }); return false }
  if (why === 'daily') { await pause(Math.max(15_000, (api!.retryAt || Date.now() + MIN) - Date.now()), 'Today’s limit is reached'); return true }
  // Waiting would not help: the person hears at once that this model does not work now, and can pick another.
  if (unit.chosen && api && (api.status >= 500 || why === 'model')) { await count(courseId, unit.id, true); return true }
  // The server did not even ask a model: that says nothing about this part, only about this kind of request.
  if (why === 'setup' || (why === 'busy' && api!.status === 503)) {
    resting.set(taskOf(unit.id), { until: Math.max(Date.now() + 5000, api!.retryAt || Date.now() + MIN), note: why === 'setup' ? 'The AI models are not set up correctly. The admin panel shows the reason' : 'The free AI models need a break' })
    return true
  }
  if (e instanceof TypeError) {
    const key = `${courseId} ${unit.id}`, n = (dropped.get(key)?.n ?? 0) + 1
    dropped.set(key, { n, until: Date.now() + Math.min(30, 2 ** (n - 1)) * MIN })
    // If only this part never gets through, it is not the internet.
    if (n % 5 === 0 && dropped.size < 3 && globalThis.navigator?.onLine !== false) await count(courseId, unit.id)
    await pause(30_000, 'Waiting for the internet')
    return true
  }
  if (why === 'busy' || (api && api.status >= 500 && why !== 'refused')) {
    row.add(`${courseId} ${unit.id}`)
    // If nothing works, it is not the fault of this part, at least for a day.
    const { [unit.id]: was, ...others } = await laterOf(courseId), since = was?.since ?? Date.now(), nothing = row.size >= 3, n = nothing ? Math.max(1, was?.n ?? 0) : (was?.n ?? 0) + 1
    // What always fails must end some time. A request that takes too long has a better chance in smaller pieces.
    const enough = (nothing ? Date.now() - since > 1440 * MIN : n % 5 === 0) || (api!.why === 'slow' && unit.last === false)
    if (enough) await count(courseId, unit.id)
    await db.setMeta(`later:${courseId}`, enough && unit.last === false ? others : { ...others, [unit.id]: { n, since, until: Math.max(api!.retryAt || 0, Date.now() + Math.min(60, 2 ** (n - 1)) * MIN) } })
    if (nothing) await pause(Math.min(30, 2 ** outage++) * MIN, 'The free AI models need a break')
    return true
  }
  console.warn('akademiq writer', unit.id, e)
  // Whoever cancelled after a loop is not asked about the same part again and again.
  await count(courseId, unit.id, (why === 'refused' && unit.last) || e instanceof LoopError)
  return true
}
/** Translates the next texts of any course. Courses that are still being written come first. false: the work has to stop, null: there is nothing to do, a time: nothing before then. */
async function translateNext(account: string): Promise<boolean | number | null> {
  let soonest: number | null = null
  for (const course of await db.list('course')) {
    const w = course.deleted ? undefined : await waiting(course.id)
    if (!w) continue
    const [lang, by, model] = w, giveUp = () => queue(course.id, lang, null)
    // After a crash the model is turned off, so this does not close the app again and again.
    if (by === 'device' && !hasLocal()) { await giveUp(); set({ note: 'nomodel' }); return true }
    const later = await laterOf(course.id), unit = await nextBatch(course, lang, await failsOf(course.id), id => !!untilOf(course.id, id, later))
    if (!unit) { await giveUp(); return true }
    if (unit === 'waiting') { soonest = Math.min(soonest ?? Infinity, ...[resting.get('translate')?.until ?? 0, ...Object.values(later).map(l => l.until), ...[...dropped.values()].map(d => d.until)].filter(t => t > Date.now()), Date.now() + 30 * MIN); continue }
    set({ courseId: course.id, label: unit.label, until: 0, note: '' })
    try { await unit.run(by, model); await worked(course.id, unit.id); syncSoon(); return true } catch (e) { return failed(e, course.id, unit, account, giveUp) }
  }
  return soonest
}
export async function startTranslating(courseId: string, lang: Lang, by: By, model?: string) { await queue(courseId, lang, by, model); poke(); go() }
export async function pauseTranslating(courseId: string, lang: Lang) { await queue(courseId, lang, null); poke() }
async function pause(ms: number, note: string) {
  if (pokes !== seen) return
  set({ until: Date.now() + ms, note })
  await new Promise<void>(r => { const t = setTimeout(r, Math.min(ms, 2 ** 31 - 1)); wake = () => { clearTimeout(t); r() } })
  wake = null
  set({ until: 0, note: '' })
}

// What is left to do ------------------------------------------------------

async function shelf(courseId: string) {
  const files = (await db.list('file', courseId)).filter(f => !f.deleted && !f.replacedBy).sort((a, b) => a.order - b.order)
  const pdf = (f: FileRec) => f.mime === 'application/pdf'
  return { files, sheets: files.filter(f => pdf(f) && f.category === 'exercise'), exams: files.filter(f => pdf(f) && f.category === 'exam'), lectures: files.filter(f => (pdf(f) || isVideoNotes(f)) && f.category === 'lecture'), solutionOf: (s: FileRec) => files.find(f => f.forId === s.id && f.category === 'solution' && pdf(f)) ?? null }
}
const current = (t: TypesetRec | undefined, p: Problem, solution: FileRec | null) => !!p.marker.was || (!!t && t.sha === p.file.sha && (!t.area || t.area === areaOf(p.file, p.index)) && t.solutionSha === (solution?.sha ?? '') && !t.half)

/** Topics that the person wants written again. `at` names the text that is to be replaced, so a newer one ends the wish. */
export interface How { by: By; /** Missing: the server chooses. */ model?: string; /** Missing: as chosen for the topic or course. */ depth?: Depth; /** What the new text should go into. */ wish?: string }
type Again = Record<string, { at: number; failed?: boolean; how?: How }>
const againOf = async (courseId: string) => (await db.meta<Again>(`again:${courseId}`)) ?? {}
async function setAgain(courseId: string, topicId: string, a: Again[string] | null) { const { [topicId]: _, ...rest } = await againOf(courseId); await db.setMeta(`again:${courseId}`, a ? { ...rest, [topicId]: a } : rest) }
const wanted = (again: Again, topicId: string, l: LessonRec | undefined) => !!l && again[topicId]?.at === l.at && !again[topicId].failed
/** Has a topic written again. The old text stays until the new one is there. */
export async function writeAgain(courseId: string, topicId: string, how?: How) {
  const l = await db.get('lesson', `${courseId}/${topicId}`)
  // Whoever only tries again means the same length and wish as before. The model may have been the problem, so that is free again.
  const was = (await againOf(courseId))[topicId]?.how, keep = !how && was && (was.depth || was.wish) ? { by: was.by, depth: was.depth, wish: was.wish } : how
  if (l) await setAgain(courseId, topicId, { at: l.at, ...(keep ? { how: keep } : {}) })
  if (how?.by === 'cloud' && !hasLocal()) await db.update('course', courseId, c => { const { by: _, ...rest } = c!; return rest })
  await writeTopic(courseId, topicId)
}
/** Has several topics written again in another length, one after the other. */
export async function writeAllAgain(courseId: string, topicIds: string[], how: How) {
  for (const id of topicIds) { const l = await db.get('lesson', `${courseId}/${id}`); if (l) await setAgain(courseId, id, { at: l.at, how }) }
  await writeParts(courseId, { topics: topicIds })
}
export async function keepText(courseId: string, topicId: string) { await setAgain(courseId, topicId, null); set({}) }
/** Earlier versions hid the text of a topic before a new one was written. Brings it back. */
export async function bringBack(courseId: string, topicId: string) {
  await db.update('lesson', `${courseId}/${topicId}`, l => { const { gone: _, ...rest } = l as LessonRec & { gone?: boolean }; return rest })
  syncSoon()
}
/** The text from before the last time it was written again. It stays on this device. */
export const earlierText = async (courseId: string, topicId: string) => (await db.meta<LessonRec | null>(`earlier:${courseId}/${topicId}`)) ?? null
/** Swaps the text with the one from before, so that nothing is lost in either direction. */
export async function swapText(courseId: string, topicId: string) {
  const id = `${courseId}/${topicId}`, was = await earlierText(courseId, topicId), now = await db.get('lesson', id)
  if (!was || !now) return
  await db.setMeta(`earlier:${id}`, now); await db.put('lesson', { ...was, at: Date.now() })
  await setAgain(courseId, topicId, null); set({}); syncSoon()
}
export interface TopicState { /** A new text was asked for. */ again: '' | 'wanted' | 'failed'; on: boolean; now: boolean; /** The end of the text is missing. */ cut: boolean; /** The AI gave up on it for now. */ gaveUp: boolean; /** Long topics: how many of its steps are done. */ steps?: [number, number]; /** There is a hidden text of an earlier version. */ hidden: boolean }
export async function topicState(courseId: string, topicId: string): Promise<TopicState> {
  const id = `${courseId}/${topicId}`, l = await db.get('lesson', id), again = await againOf(courseId), mine = l && again[topicId]?.at === l.at ? again[topicId] : null
  const hidden = l ? undefined : (await db.listAll('lesson', courseId)).find(x => x.id === id)
  const d = await draftOf(id), steps = d && (mine ? d.at === l!.at : !!l?.missing?.length || !l) ? stepsOf(d) : undefined
  return { ...(steps ? { steps } : {}), again: !mine ? '' : mine.failed ? 'failed' : 'wanted', on: await isOn(courseId), now: state.unit === id || state.unit === `again:${id}`, cut: !!l?.missing?.length, gaveUp: ((await failsOf(courseId))[id] ?? 0) >= 3, hidden: !!hidden?.gone && !!hidden.sections?.some(s => s.text) }
}
/** Every name that a topic of this course ever had, also of topics that are gone. */
export async function topicIds(courseId: string): Promise<Set<string>> {
  const ids = [...(await db.listAll('lesson', courseId)).map(l => l.id), ...(await db.listAll('term', courseId)).map(t => t.place ?? ''), ...(await db.listAll('translation', courseId)).map(t => (t.what ?? '').replace(/^lesson\//, ''))].flatMap(id => (id.startsWith(`${courseId}/`) ? id.slice(courseId.length + 1).split(/[/@]/)[0] : []))
  return new Set([...ids, ...Object.keys((await db.get('plan', courseId))?.removed ?? {}), ...(await db.listAll('file', courseId)).flatMap(f => f.topicIds ?? f.topicId ?? [])])
}

/** Drops what this device noted for the writing of topics that are gone. Otherwise they would still count as failed or in line. */
export async function forgetTopics(courseId: string, topicIds: string[]) {
  const ids = topicIds.map(t => `${courseId}/${t}`), about = (k: string) => ids.some(id => k === id || k.endsWith(`:${id}`) || k.endsWith(`/${id}`))
  let some = false
  for (const m of [`fails:${courseId}`, `later:${courseId}`]) if (Object.keys((await db.meta<object>(m)) ?? {}).some(about)) { some = true; await db.changeMeta<object>(m, x => Object.fromEntries(Object.entries(x ?? {}).filter(([k]) => !about(k)))) }
  const again = await againOf(courseId), scope = await scopeOf(courseId)
  if (topicIds.some(t => again[t])) { some = true; await db.changeMeta<Again>(`again:${courseId}`, x => Object.fromEntries(Object.entries(x ?? {}).filter(([t]) => !topicIds.includes(t)))) }
  if (scope && PARTS.some(k => Array.isArray(scope[k]) && (scope[k] as string[]).some(t => topicIds.includes(t)))) { some = true; await db.changeMeta<Scope | null>(`scope:${courseId}`, x => (x ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, Array.isArray(v) ? v.filter(t => !topicIds.includes(t)) : v])) : null)) }
  for (const id of ids) for (const m of [`draft:${id}`, `earlier:${id}`]) if (await db.meta(m)) await db.setMeta(m, null)
  if (first?.courseId === courseId && first.topic && topicIds.includes(first.topic)) first = null
  if (some) poke()
}

/** `blocked` says which parts have to wait. Without it, the answer says if there is anything left at all. */
async function nextUnit(course: CourseRec, blocked: (id: string) => boolean = () => false): Promise<Unit | null> {
  const s = await shelf(course.id), fails = await failsOf(course.id), again = await againOf(course.id), scope = await scopeOf(course.id), plan = await db.get('plan', course.id)
  const left = (id: string) => (fails[id] ?? 0) < 3, ok = (id: string) => left(id) && !blocked(id), has = (kind: PartKind, id: string) => inScope(scope, kind, id)
  const lessons = new Map((await db.list('lesson', course.id)).map(l => [l.id, l])), fresh = (t: Topic) => isFresh(t, lessons.get(`${course.id}/${t.id}`))
  const picked = await pickedOf(course.id)
  const lessonOf = (t: Topic): Unit => ({ id: `${course.id}/${t.id}`, label: `Writing “${t.title}”`, ...(picked[t.id] ? { chosen: true } : {}), run: async () => {
    await writeLesson(course, t, s.files, false, picked[t.id] ? { by: 'cloud', model: picked[t.id] } : undefined)
    if (picked[t.id] && isFresh(t, await db.get('lesson', `${course.id}/${t.id}`))) await setPicked(course.id, t.id)
  } })
  const wish = first?.courseId === course.id ? first : null
  if (wish?.topic) {
    const t = plan?.topics.find(t => t.id === wish.topic && has('topics', t.id) && !fresh(t) && ok(`${course.id}/${t.id}`))
    if (t) return lessonOf(t)
    if (first === wish) first = null
  }
  // Topics know the problems that belong to them, so they are needed for everything but typesetting.
  const planned = !scope || some(scope.topics) || some(scope.practice) || some(scope.extras), wants = (f: FileRec | undefined): boolean => !scope || (!!f && has(kindOf(f), f.id))
  // First things first: a sheet whose problems were not recognised would be typeset as one.
  const raws = s.files.filter(f => unsplit(f) && f.splitTried !== f.sha && (wants(f.category === 'solution' ? s.files.find(x => x.id === f.forId) : f) || (!plan && planned)))
  const raw = raws.find(f => f.id === wish?.sheet && ok(`split:${f.id}`)) ?? raws.find(f => ok(`split:${f.id}`))
  if (raw) return { id: `split:${raw.id}`, label: `Finding the problems in ${pretty(raw.name)}`, run: async () => { await separate(raw.id, true, await writeModelOf(course.id)) } }
  const typeset = new Map((await db.list('typeset', course.id)).map(t => [t.id, t]))
  // The newest exams come first: their names or order usually say how new they are.
  const year = (f: FileRec) => Number(/(?:20)?(\d{2})(?!.*\d{2})/.exec(f.name)?.[1] ?? 0)
  const waits = new Set(raws.filter(f => left(`split:${f.id}`)).map(f => f.id))
  const sheets = [...s.sheets, ...[...s.exams].sort((a, b) => year(b) - year(a))]
  const open = sheets.filter(f => wants(f) && !waits.has(f.id)).flatMap(f => chunksOf(f, s.solutionOf(f)).flatMap(c => (c.problems.length > 1 && fails[c.id] ? c.problems.map(p => ({ ...c, id: `${c.id}/${p.marker.id}`, problems: [p] })) : [c])).map(c => ({ ...c, left: c.problems.filter(p => !current(typeset.get(p.key), p, s.solutionOf(f))) }))).filter(c => c.left.length && left(c.id)), chunks = open.filter(c => ok(c.id))
  const typesetUnit = (c: (typeof open)[number]): Unit => ({ id: c.id, last: c.problems.length === 1, label: `Typesetting ${pretty(c.file.name)}`, run: () => typesetChunk(course, c.file, s.solutionOf(c.file), c.left) })
  if (wish?.problem || wish?.sheet) {
    const c = wish.problem ? open.find(x => x.left.some(p => p.key === wish.problem)) : chunks.find(x => x.file.id === wish.sheet)
    // A sheet can take more than one request, a problem only one.
    if ((!c || wish.problem) && first === wish) first = null
    if (c) return typesetUnit(c)
  }

  if (!plan && planned && ok('plan')) return { id: 'plan', label: 'Planning the topics', run: () => makePlan(course, s.lectures, sheets, undefined, (fails.plan ?? 0) >= 2) }
  if (plan && (!scope || scope.topics === true)) {
    const added = newFiles(plan, [...s.lectures, ...sheets])
    const id = `extend:${added.map(f => f.id).join()}`
    if (added.length && ok(id)) return { id, label: 'Adding the new files to the topics', run: () => makePlan(course, s.lectures.filter(f => added.includes(f)), sheets.filter(f => added.includes(f)), plan, (fails[id] ?? 0) >= 2) }
  }
  // Somebody asked for this one and is waiting for it.
  const redo = plan?.topics.find(t => has('topics', t.id) && wanted(again, t.id, lessons.get(`${course.id}/${t.id}`)) && ok(`again:${course.id}/${t.id}`))
  if (redo) return { id: `again:${course.id}/${redo.id}`, last: true, label: `Writing “${redo.title}” again`, chosen: !!again[redo.id].how?.model, run: () => writeLesson(course, redo, s.files, true, again[redo.id].how) }
  const topic = plan?.topics.find(t => has('topics', t.id) && !fresh(t) && ok(`${course.id}/${t.id}`))
  if ((scope ? some(scope.practice) : course.practice) && plan) {
    const have = new Set((await db.list('file', course.id)).map(f => f.id))
    // Practice problems are made from the topic. If its text is not wanted, the summary has to do.
    const t = plan.topics.find(t => has('practice', t.id) && (fresh(t) || (!!scope && !has('topics', t.id))) && !have.has(firstSet(t, course.id)) && ok(`practice:${course.id}/${t.id}`))
    if (t) return { id: `practice:${course.id}/${t.id}`, label: `Making practice problems for “${t.title}”`, run: async () => { await writePractice(course, t, undefined, undefined, await writeModelOf(course.id)) } }
  }
  if ((scope ? some(scope.extras) : course.extras) && plan) {
    const t = plan.topics.find(t => has('extras', t.id) && fresh(t) && !lessons.get(`${course.id}/${t.id}`)!.extras && ok(`extras:${course.id}/${t.id}`))
    if (t) return { id: `extras:${course.id}/${t.id}`, label: `Adding tips and visuals to “${t.title}”`, run: () => addExtras(course, t) }
  }
  // Topics and the problems that belong to them grow together.
  if (topic && plan) {
    const before = new Set(plan.topics.slice(0, plan.topics.indexOf(topic)).flatMap(t => t.problems))
    const near = chunks.find(c => c.file.category === 'exercise' && c.left.some(p => before.has(p.key)))
    return near ? typesetUnit(near) : lessonOf(topic)
  }
  return chunks.length ? typesetUnit(chunks[0]) : null
}

const isFresh = (t: Topic, l: LessonRec | undefined) => !!l && !l.missing?.length && (!l.from || l.from === pagesKey(t))
export const pagesKey = (t: Topic) => t.sources.map(s => `${s.fileId}:${s.from}-${s.to}`).join()
/** Files added after the topics were planned. */
function newFiles(plan: PlanRec, files: FileRec[]): FileRec[] {
  const known = new Set(plan.known ?? plan.topics.flatMap(t => [...t.sources.map(s => s.fileId), ...t.problems.map(k => k.slice(0, k.indexOf('/')))]))
  return files.filter(f => !known.has(f.id))
}

interface Chunk { id: string; file: FileRec; problems: Problem[] }
/** Long exams are split so that each request stays readable for the model. */
export function chunksOf(file: FileRec, solution: FileRec | null): Chunk[] {
  const out: Chunk[] = []
  let cur: Problem[] = [], pages = new Set<string>()
  for (const p of problemsOf(file)) {
    const mine = new Set([...regionPages(file, p.index).map(n => 's' + n), ...(solution ? answerPages(p, solution).map(n => 'a' + n) : [])])
    const union = new Set([...pages, ...mine])
    if (cur.length && (union.size > PAGES || cur.length >= 14)) { out.push({ id: `${file.id}#${out.length}`, file, problems: cur }); cur = []; pages = mine } else pages = union
    cur.push(p)
  }
  if (cur.length) out.push({ id: `${file.id}#${out.length}`, file, problems: cur })
  return out
}
function regionPages(f: FileRec, index: number): number[] {
  if (index < 0 || !f.markers.length) return Array.from({ length: Math.min(PAGES, f.bands.length || 1) }, (_, i) => i + 1)
  return slicesOf(f.markers, index, f.bands).map(s => s.page)
}
function answerPages(p: Problem, solution: FileRec): number[] {
  if (p.index < 0 || !solution.markers.length) return regionPages(solution, -1)
  const at = matchMarker(p.marker, p.file.markers, solution.markers)
  return at < 0 ? [] : regionPages(solution, at)
}

export async function progressOf(courseId: string): Promise<Progress & { added: number }> {
  const s = await shelf(courseId), plan = await db.get('plan', courseId), typeset = new Map((await db.list('typeset', courseId)).map(t => [t.id, t]))
  const lessons = new Map((await db.list('lesson', courseId)).map(l => [l.id, l])), again = await againOf(courseId)
  const done = (t: Topic) => { const l = lessons.get(`${courseId}/${t.id}`); return !!l && !l.missing?.length && !wanted(again, t.id, l) && (!l.from || l.from === pagesKey(t)) }
  const problems = [...s.sheets, ...s.exams].flatMap(f => problemsOf(f).map(p => current(typeset.get(p.key), p, s.solutionOf(f))))
  const fails = await failsOf(courseId)
  const have = new Set((await db.list('file', courseId)).map(f => f.id)), course = await db.get('course', courseId), sets = course?.practice && plan ? plan.topics : []
  const late = course?.extras && plan ? plan.topics.flatMap(t => lessons.get(`${courseId}/${t.id}`) ?? []) : []
  return { waiting: waitingIn(await laterOf(courseId)), extras: late.length, extrasDone: late.filter(l => l.extras).length, sets: sets.length, setsDone: sets.filter(t => have.has(firstSet(t, courseId))).length, planned: !!plan, topics: plan?.topics.length ?? 0, topicsDone: plan?.topics.filter(done).length ?? 0, added: plan ? newFiles(plan, [...s.lectures, ...s.sheets, ...s.exams]).length : 0, problems: problems.length, problemsDone: problems.filter(Boolean).length, failed: Object.entries(fails).filter(([k, n]) => n >= 3 && !k.startsWith('t:') && !k.startsWith('again:')).length }
}

/** One topic or sheet, for the person to choose. */
export interface Part { id: string; name: string; done: number; total: number; /** Being written, in line, given up for now, or none of these. */ state: 'now' | 'line' | 'failed' | ''; /** AI requests that are still needed, about. */ requests: number }
export interface Parts { on: boolean; scope: Scope | null; planned: boolean; list: Record<PartKind, Part[]> }
/** Everything that AI can write for a course, with what is already there. */
export async function partsOf(courseId: string): Promise<Parts> {
  const [s, plan, texts, lessonList, again, fails, scope, on, course, all] = await Promise.all([shelf(courseId), db.get('plan', courseId), db.list('typeset', courseId), db.list('lesson', courseId), againOf(courseId), failsOf(courseId), scopeOf(courseId), isOn(courseId), db.get('course', courseId), db.list('file', courseId)])
  const typeset = new Map(texts.map(t => [t.id, t])), lessons = new Map(lessonList.map(l => [l.id, l])), have = new Set(all.map(f => f.id)), u = state.courseId === courseId ? state.unit ?? '' : ''
  const part = (kind: PartKind, id: string, name: string, done: number, total: number, now: boolean, failed: boolean, requests: number): Part => {
    const mine = scope ? inScope(scope, kind, id) : kind === 'practice' ? !!course?.practice : kind === 'extras' ? !!course?.extras : true
    return { id, name, done, total, requests: done < total ? requests : 0, state: now ? 'now' : done >= total ? '' : failed ? 'failed' : on && mine ? 'line' : '' }
  }
  const sheets = (kind: 'exercises' | 'exams', files: FileRec[]) => files.filter(f => !isPractice(f)).map(f => {
    const sol = s.solutionOf(f), missing = (p: Problem) => !current(typeset.get(p.key), p, sol), ps = problemsOf(f), chunks = chunksOf(f, sol).filter(c => c.problems.some(missing))
    return part(kind, f.id, pretty(f.name), ps.filter(p => !missing(p)).length, ps.length, u.startsWith(`${f.id}#`) || u === `split:${f.id}`, Object.entries(fails).some(([k, n]) => n >= 3 && (k.startsWith(`${f.id}#`))), chunks.length + (unsplit(f) && f.splitTried !== f.sha ? 1 : 0))
  })
  const topics = plan?.topics ?? [], one = (kind: PartKind, t: Topic, done: boolean, ids: string[]) => part(kind, t.id, t.title, done ? 1 : 0, 1, ids.includes(u), (fails[ids[0]] ?? 0) >= 3, kind === 'topics' && course?.by !== 'device' ? DEPTHS[t.depth ?? course?.depth ?? USUAL].requests : 1)
  return { on, scope, planned: !!plan, list: {
    topics: topics.map(t => { const id = `${courseId}/${t.id}`, l = lessons.get(id); return one('topics', t, isFresh(t, l) && !wanted(again, t.id, l), [id, `again:${id}`]) }),
    exercises: sheets('exercises', s.sheets), exams: sheets('exams', s.exams),
    practice: topics.map(t => one('practice', t, have.has(firstSet(t, courseId)), [`practice:${courseId}/${t.id}`])),
    extras: topics.flatMap(t => { const l = lessons.get(`${courseId}/${t.id}`); return l ? [one('extras', t, !!l.extras, [`extras:${courseId}/${t.id}`])] : [] }),
  } }
}

// The steps ---------------------------------------------------------------

export async function shoot(src: Source, width: number, quality: number): Promise<string> {
  const page = await (await pdfOf(src.sha)).getPage(src.page), v = page.getViewport({ scale: 1 }), scale = width / Math.max(v.width, v.height * 0.7)
  const cv = document.createElement('canvas')
  cv.width = Math.round(v.width * scale); cv.height = Math.round(v.height * scale)
  await page.render({ canvas: cv, viewport: page.getViewport({ scale }), background: '#ffffff' }).promise
  const out = cv.toDataURL('image/jpeg', quality).split(',')[1]
  cv.width = 0
  return out
}
const texts = new Map<string, DocText>()
/** The text of a file. Of long books only the given pages are read. */
async function textOf(sha: string, from = 1, to = 400): Promise<DocText> {
  const pdf = await pdfOf(sha), some = pdf.numPages > 150, key = some ? `${sha}:${from}-${to}` : sha
  let t = texts.get(key)
  if (!t) { t = some ? await readText(pdf, to - from + 1, from) : await readText(pdf); if (texts.size > 6) texts.clear(); texts.set(key, t) }
  return t
}
/** The same for a lecture, which can also be the notes of a video. */
const lectureText = async (f: FileRec, from?: number, to?: number): Promise<DocText> => (isVideoNotes(f) ? videoDoc(parseVideo(await (await openFile(f.sha)).text())) : textOf(f.sha, from, to))
/** The heading of a page: its largest text. */
function headOf(doc: DocText, page: number): string {
  const on = doc.lines.filter(l => l.page === page && /[A-Za-zÄÖÜäöü]{3}/.test(l.text)), big = Math.max(0, ...on.map(l => l.size))
  return big > doc.bodySize * 1.1 ? strip(on.filter(l => l.size === big).slice(0, 2).map(l => l.text).join(' ')) : ''
}
const strip = (s: string) => s.replace(/\s+/g, ' ').trim()

async function makePlan(course: CourseRec, lectures: FileRec[], sheets: FileRec[], old?: PlanRec, lastTry = false) {
  const files: { id: string; pages: number }[] = [], lines: string[] = [...(old ? ['EXISTING TOPICS:', ...old.topics.map((t, i) => `T${i + 1}: ${t.title}. ${t.summary}`), ''] : []), old ? 'NEW LECTURE FILES:' : 'LECTURE FILES:']
  const room = Math.floor(90_000 / Math.max(1, lectures.length))
  for (const f of lectures) {
    set({ label: `Reading ${pretty(f.name)}` })
    let doc: DocText
    try { doc = await lectureText(f) } catch { continue }
    files.push({ id: f.id, pages: doc.pages })
    lines.push(`File ${files.length}: "${f.name}" in folder "${f.folder}", ${doc.pages} pages`)
    if (doc.pages < 2) continue
    let out = '', last = ''
    for (let p = 1; p <= doc.pages; p++) {
      const on = doc.lines.filter(l => l.page === p && /[A-Za-zÄÖÜäöü]{3}/.test(l.text))
      const big = Math.max(0, ...on.map(l => l.size))
      const head = strip((doc.landscape ? on.filter(l => l.size === big).slice(0, 2) : on.filter(l => l.size > doc.bodySize * 1.12).slice(0, 4)).map(l => l.text).join(' / ')).slice(0, 110)
      if (head && head !== last) { out += `  p${p}: ${head}\n`; last = head }
    }
    lines.push(out.slice(0, room))
  }
  if (course.info) lines.unshift('NOTES FROM THE STUDENT ABOUT THE COURSE:', course.info, '')
  set({ label: 'Planning the topics' })
  const problems = sheets.flatMap(problemsOf)
  lines.push('', 'PROBLEMS:')
  let sheet = ''
  problems.forEach((p, i) => { if (p.file.id !== sheet) { sheet = p.file.id; lines.push(`From "${pretty(p.file.name)}" (${p.file.folder}):`) } lines.push(`P${i + 1}: ${p.marker.label} ${p.marker.title}`) })
  const model = await writeModelOf(course.id)
  await still(course.id)
  const r = await backend.ai({ mode: 'plan', lang: course.lang, title: course.title, context: lines.join('\n'), labels: [], ...(model ? { model } : {}) }, [])
  const topics = readPlan(r.text, files, problems.map(p => p.key), old?.topics, await topicIds(course.id))
  if (!topics.length || (old && !/^[\s*>#`-]*TOPIC[\s*]*\|/im.test(r.text))) throw new Error('no topics')
  // Files and problems at the end would be left out for good. If it never gets to the end, some topics are better than none.
  if (r.cut && !lastTry) throw new Error('unfinished plan')
  const known = [...new Set([...(old?.known ?? old?.topics.flatMap(t => [...t.sources.map(s => s.fileId), ...t.problems.map(k => k.slice(0, k.indexOf('/')))]) ?? []), ...lectures.map(f => f.id), ...sheets.map(f => f.id)])]
  // The person may have changed the topics while the AI was planning.
  await db.update('plan', course.id, now => {
    // It began with the topics as they were then, so what was renamed, moved, merged or deleted since is done to its answer too.
    const next: PlanRec = { id: course.id, courseId: course.id, topics, known, ...(old?.removed ? { removed: old.removed } : {}), ...(old?.sorted ? { sorted: old.sorted } : {}), model: r.model, at: Date.now() }
    return now?.topics ? joinPlans(next, now) : next
  })
}

/** With `again` there already is a complete text. It stays until the new one is complete too. */
async function writeLesson(course: CourseRec, topic: Topic, files: FileRec[], again = false, how?: How) {
  const id = `${course.id}/${topic.id}`, old = await db.get('lesson', id)
  const save = async (l: Omit<LessonRec, 'id' | 'courseId' | 'at'>) => {
    // While the AI was writing, the person may have decided to keep the text, or another one arrived.
    if ((await db.get('lesson', id))?.at !== old?.at || (again && !wanted(await againOf(course.id), topic.id, old))) return
    // Or the topic was deleted or merged.
    if (!(await db.get('plan', course.id))?.topics.some(t => t.id === topic.id)) return
    if (again && old) await db.setMeta(`earlier:${id}`, old)
    await db.put('lesson', { id, courseId: course.id, ...l, ...(l.extras ? { v: VERSIONS.lesson.v } : {}), at: Date.now() })
    if (again) await setAgain(course.id, topic.id, null)
  }
  // If the AI on this device gets stuck, the person can give only this chapter to the cloud.
  const near = (how?.by ?? course.by) === 'device' ? await lessonHere(course, topic, label => set({ label })).catch(e => { if (e instanceof UseCloud) return null; throw e }) : null
  if (near) return save({ ...near, images: [], extras: true, from: pagesKey(topic) })
  const depth = how?.depth ?? topic.depth ?? course.depth ?? USUAL, wish = how?.wish ?? topic.wish ?? ''
  const useModel = how?.model || (await writeModelOf(course.id))
  // Small models write long topics part by part. A large chatbot that somebody carries the task to gets all of it at once.
  const whole = depth !== 'short' && ownFor('lesson', useModel) === PASTE
  if (depth !== 'short' && !whole) return writeLong(course, topic, files, depth, wish, again, old, save, useModel)
  const pages: Source[] = [], text: string[] = [], room = whole ? Math.min(7000, Math.floor(140_000 / Math.max(1, topic.sources.reduce((n, s) => n + s.to - s.from + 1, 0)))) : 1800
  for (const s of topic.sources) {
    const f = files.find(x => x.id === s.fileId)
    if (!f) continue
    const doc = await lectureText(f, s.from, s.to), film = isVideoNotes(f)
    for (let p = s.from; p <= Math.min(s.to, doc.pages); p++) { if (!film) pages.push({ sha: f.sha, page: p }); text.push(`[${film ? 'Video ' : ''}${pretty(f.name)}, ${film ? 'part' : 'page'} ${p}] ${strip(doc.lines.filter(l => l.page === p).map(l => l.text).join(' ')).slice(0, film ? 7000 : room)}`) }
  }
  const web = whole ? await lookUp(course, topic.look ?? topic.title, `${topic.title} ${topic.summary}`) : topic.look && !text.length ? await backend.sources(topic.look, course.lang).catch(e => { if (e instanceof ApiError && e.message !== 'signin') return []; throw e }) : []
  const MAX = whole ? 80 : 32, step = Math.max(1, pages.length / MAX)
  const images = pages.length <= MAX ? pages : Array.from({ length: MAX }, (_, i) => pages[Math.floor(i * step)])
  const shots: string[] = []
  for (const i of images) shots.push(await shoot(i, whole ? 1200 : 1000, 0.6))
  const problems = titlesOf(topic, files)
  const context = [topic.summary, ...(wish ? [`WISH OF THE STUDENT: ${wish}`] : []), ...(course.info ? ['NOTES FROM THE STUDENT ABOUT THE COURSE:', course.info] : []), web.length ? `SOURCES:\n${web.map((s, i) => `S${i + 1}: ${s.title}\n${s.text}`).join('\n\n')}` : topic.look ? 'No sources were found. Use well-established textbook knowledge only.' : text.length ? 'TEXT OF THE PAGES:' : 'There are no lecture pages for this topic. Use standard textbook knowledge.', ...(web.length && text.length ? ['TEXT OF THE PAGES:'] : []), text.join('\n').slice(0, whole ? 145_000 : 90_000), 'PROBLEMS STUDENTS WILL PRACTISE AFTERWARDS:', ...problems].join('\n')
  const base = baseOf(course, topic, text.length > 0, pages.length > 0)
  // A chapter that broke off goes on where it stopped, if it was made from the same pages.
  const part = !again && old?.missing?.length && old.from === pagesKey(topic) ? old : null
  let chapter: LessonText | null = part && { sections: part.sections, cards: part.cards, missing: [...part.missing!] }, sources = part?.web ?? [], model = part?.model ?? '', better = false
  const keep = async () => { if (!better || !chapter) return; const { missing, ...rest } = chapter; await save({ ...rest, ...(base === 'web' || sources.length ? { web: sources } : {}), images, extras: true, depth, ...(missing.length ? { missing } : {}), from: pagesKey(topic), model }) }
  for (let round = 0; round < 2 && (!chapter || chapter.missing.length); round++) {
    const done = chapter, finished = done?.sections.filter(s => !done.missing.includes(s.kind)) ?? [], only = done && finished.length ? done.missing.map(p => p.toUpperCase()) : undefined
    const more = only ? `\n\nALREADY WRITTEN:\n${finished.map(s => `=== ${s.kind.toUpperCase()} ===\n${s.text}`).join('\n').replace(/ \[\d+(?:, \d+)*\]/g, web.length ? '' : '$&').slice(0, whole ? 100_000 : 40_000)}` : ''
    // What the first request brought is kept, also if the second one does not get through.
    const r = await still(course.id).then(() => askHealed({ mode: 'lesson', base, lang: course.lang, title: topic.title, context: context + more, labels: images.map(i => `page ${i.page}`), only, ...(useModel ? { model: useModel } : {}), ...(whole ? { stage: 'whole', depth, pages: text.length || undefined, web: web.length > 0 && base !== 'web' } : {}) }, shots)).catch(async e => { if (!again) await keep(); throw e })
    const next = joinLesson(done && { ...done }, r.text, !!r.cut)
    if (!next) { if (done) break; throw new Error('unreadable lesson') }
    // Only what is new has citations that still need their numbers.
    const c = base === 'web' || web.length ? cite(next.sections, web, sources.map(s => web.find(w => w.url === s.url) ?? { ...s, text: '' })) : null
    if (c) { next.sections = c.sections; sources = c.used.map(s => ({ title: s.title, url: s.url })) }
    better ||= !done || next.missing.length < done.missing.length
    chapter = next; model = r.model
  }
  // A complete text is never replaced by half a new one.
  const complete = !chapter?.missing.length
  if (complete || !again) await keep()
  if (!complete) throw new Error('unfinished lesson')
}

/** Titles of the problems that students solve after a topic. */
const titlesOf = (topic: Topic, files: FileRec[]) => topic.problems.slice(0, 40).map(k => { const at = k.indexOf('/'); return files.find(x => x.id === k.slice(0, at))?.markers.find(m => m.id === k.slice(at + 1))?.title }).filter(Boolean)
const baseOf = (course: CourseRec, topic: Topic, text: boolean, pages: boolean) => (topic.look && !text ? 'web' : text && !pages ? 'video' : course.from === 'link' ? 'paper' : course.from === 'book' || course.from === 'paper' ? course.from : 'lecture')

/*
 * Long topics take several requests: the plan of the parts, every part, and the rest. Each call of `writeLong` is one of them.
 * What is done so far is kept on this device, so a pause, a crash or a busy model never costs more than one step.
 */
interface Draft { /** What it was made for. Anything else begins anew. */ key: string; at: number; parts: (PartPlan & { text?: string; /** It was too short, and more was asked for once. */ more?: boolean })[]; web: { title: string; url: string }[]; model: string; /** The sections at the end, if they broke off. */ rest?: LessonText }
const draftOf = async (id: string) => (await db.meta<Draft | null>(`draft:${id}`)) ?? null
const stepsOf = (d: Draft): [number, number] => [1 + d.parts.filter(p => p.text).length, d.parts.length + 2]
const REST = ['idea', 'formulas', 'example', 'mistakes', 'cards'] as const

async function writeLong(course: CourseRec, topic: Topic, files: FileRec[], depth: Exclude<Depth, 'short'>, wish: string, again: boolean, old: LessonRec | undefined, save: (l: Omit<LessonRec, 'id' | 'courseId' | 'at'>) => Promise<void>, model?: string) {
  const id = `${course.id}/${topic.id}`, key = JSON.stringify([pagesKey(topic), depth, wish]), was = await draftOf(id)
  // A text that is written again belongs to the one it replaces.
  const d = was && was.key === key && (!again || was.at === old?.at) ? was : null
  const say = (step: string) => set({ label: `Writing “${topic.title}”, ${step}` })
  const keep = async (draft: Draft) => {
    await db.setMeta(`draft:${id}`, draft)
    // Every step that worked has its own chances to fail.
    const { [id]: _a, [`again:${id}`]: _b, ...fails } = await failsOf(course.id); await db.setMeta(`fails:${course.id}`, fails)
  }
  const pages: { text: string; head: string; src?: Source }[] = []
  for (const s of topic.sources) {
    const f = files.find(x => x.id === s.fileId)
    if (!f) continue
    const doc = await lectureText(f, s.from, s.to), film = isVideoNotes(f)
    for (let p = s.from; p <= Math.min(s.to, doc.pages); p++) pages.push({ head: headOf(doc, p), text: `[${film ? 'Video ' : ''}${pretty(f.name)}, ${film ? 'part' : 'page'} ${p}] ${strip(doc.lines.filter(l => l.page === p).map(l => l.text).join(' ')).slice(0, 7000)}`, ...(film ? {} : { src: { sha: f.sha, page: p } }) })
  }
  const images = pages.flatMap(p => p.src ?? []), base = baseOf(course, topic, pages.length > 0, images.length > 0)
  const head = [topic.summary, ...(wish ? [`WISH OF THE STUDENT: ${wish}`] : []), ...(course.info ? ['NOTES FROM THE STUDENT ABOUT THE COURSE:', course.info] : [])]
  const ask = { mode: 'lesson', base, lang: course.lang, title: topic.title, depth, ...(model ? { model } : {}) }
  /** Draws some pages, evenly spread if there are too many. Returns their numbers too. */
  const draw = async (all: number[], most: number, width: number) => {
    const some = all.filter(n => pages[n - 1]?.src), on = some.length <= most ? some : Array.from({ length: most }, (_, i) => some[Math.floor((i * some.length) / most)]), shots: string[] = []
    for (const n of on) shots.push(await shoot(pages[n - 1].src!, width, 0.65))
    return { shots, labels: on.map(n => `page #${n}`), at: on.map(n => images.indexOf(pages[n - 1].src!)) }
  }

  if (!d) {
    say('planning its parts')
    // Slides with little text say more as pictures. Otherwise the text is enough to divide them.
    const thin = images.length > 0 && pages.reduce((n, p) => n + p.text.length, 0) / pages.length < 500, pics = thin ? await draw(pages.map((_, i) => i + 1), 32, 800) : { shots: [], labels: [] }
    const room = Math.floor(100_000 / Math.max(1, pages.length)), context = [...head, ...(pages.length ? ['PAGES OF THE LECTURE:', ...pages.map((p, i) => `#${i + 1} ${p.text.slice(0, room)}`)] : []), 'PROBLEMS STUDENTS WILL PRACTISE AFTERWARDS:', ...titlesOf(topic, files)].join('\n')
    await still(course.id)
    const { least } = DEPTHS[depth], plan = (note: string) => backend.ai({ ...ask, stage: 'plan', pages: pages.length || undefined, context: context + note, labels: pics.labels }, pics.shots)
    let r = await plan(''), parts = readParts(r.text, pages.length)
    if (parts.length < least) {
      // Small models often stop after the first part.
      await still(course.id)
      const second = await plan(`\n\nA first plan had only ${parts.length} parts. That is not enough: write at least ${least} parts.`), better = readParts(second.text, pages.length)
      if (better.length > parts.length) { r = second; parts = better }
      parts = enoughParts(parts, least, pages.length, pages.map(p => p.head), course.lang, topic.title)
    }
    return keep({ key, at: old?.at ?? 0, parts, web: [], model: r.model })
  }

  const { fewest } = DEPTHS[depth], words = d.parts.map(p => wordCount(p.text ?? ''))
  let n = d.parts.findIndex((p, i) => !p.text || (words[i] < fewest && !p.more))
  // Whoever asks for a longer text must not get a shorter one.
  const before = again && old ? wordCount(old.sections.find(s => s.kind === 'explanation')?.text ?? '') : 0
  if (n < 0 && words.reduce((a, b) => a + b, 0) < before * 1.25 && (!old?.depth || old.depth !== depth)) n = words.reduce((b, w, i) => (!d.parts[i].more && (b < 0 || w < words[b]) ? i : b), -1)
  const done = d.parts.flatMap(p => p.text ?? [])
  if (n >= 0) {
    const part = d.parts[n], more = !!part.text
    say(`part ${n + 1} of ${d.parts.length}${more ? ', going deeper' : ''}: ${part.title}`)
    const web = await lookUp(course, part.look || (pages.length ? '' : topic.look ?? topic.title), `${part.title} ${part.about} ${part.look}`)
    const pics = await draw(part.pages, 16, 1200)
    const plan = d.parts.map((p, i) => `${i + 1}. ${p.title}: ${p.about}${i < n ? ' (written)' : i === n ? ' <- WRITE THIS PART NOW' : ' (comes later)'}`)
    const own = part.pages.length ? ['TEXT OF THE PAGES OF THIS PART:', ...part.pages.map(p => `#${p} ${pages[p - 1]?.text ?? ''}`)].join('\n').slice(0, 70_000) : ''
    const read = done.join('\n\n').replace(/!\[[^\]]*\]\(fig:[^)]*\)/g, '').replace(/ \[\d+(?:, \d+)*\](?!\()/g, d.web.length ? '' : '$&').slice(-24_000)
    const request = (found: typeof web) => askHealed({ ...ask, stage: more ? 'more' : 'part', pages: part.pages.length || undefined, web: found.length > 0 && base !== 'web', labels: pics.labels,
      context: [...head, '', 'PLAN OF THE CHAPTER:', ...plan, '', own, ...(found.length ? ['', 'SOURCES:', ...found.map((s, i) => `S${i + 1}: ${s.title}\n${s.text}\n`)] : base === 'web' ? ['No sources were found. Use well-established textbook knowledge only.'] : []), ...(more ? ['', 'TEXT OF THIS PART SO FAR:', part.text!] : read ? ['', 'WRITTEN SO FAR:', read] : [])].join('\n') }, pics.shots)
    await still(course.id)
    let used = web
    // Models refuse when an answer comes too close to a text on the web. Without the sources there is less of that.
    const r = await request(web).catch(async e => { if (!web.length || !(e instanceof ApiError) || e.message !== 'refused') throw e; await still(course.id); used = []; return request([]) })
    const text = partText(r.text, part.title)
    // The part is good enough to stay, even if there is nothing to add to it.
    if (!text && more) return keep({ ...d, parts: d.parts.map((p, i) => (i === n ? { ...p, more: true } : p)) })
    if (!text) throw new Error('unreadable part')
    const c = cite([{ kind: 'explanation', text: cleanVisuals(renumber(more ? text.replace(/^### .*\n+/, '') : text, pics.at)) }], used, d.web.map(s => used.find(w => w.url === s.url) ?? { ...s, text: '' }))
    const next: Draft = { ...d, parts: d.parts.map((p, i) => (i === n ? { ...p, text: more ? `${p.text}\n\n${c.sections[0].text}` : c.sections[0].text, ...(more ? { more } : {}) } : p)), web: c.used.map(s => ({ title: s.title, url: s.url })), model: r.model }
    await keep(next)
    // The first parts can be read while the others are written, unless there is a text already.
    if (!again && (!old || (old.missing?.length && old.depth))) await save({ sections: [{ kind: 'explanation', text: next.parts.flatMap(p => p.text ?? []).join('\n\n') }], cards: [], missing: ['explanation', ...REST], web: next.web, images, extras: true, depth, from: pagesKey(topic), model: r.model })
    return
  }

  say('formulas, examples and questions')
  const text = done.join('\n\n'), have: LessonText = d.rest ?? { sections: [{ kind: 'explanation', text }], cards: [], missing: [...REST] }
  const ready = have.sections.filter(s => !have.missing.includes(s.kind)).map(s => `=== ${s.kind.toUpperCase()} ===\n${s.text}`).join('\n')
  const context = [...head, 'PROBLEMS STUDENTS WILL PRACTISE AFTERWARDS:', ...titlesOf(topic, files), '', 'ALREADY WRITTEN:', ready.replace(/!\[[^\]]*\]\(fig:[^)]*\)/g, '').replace(/ \[\d+(?:, \d+)*\](?!\()/g, d.web.length ? '' : '$&').slice(0, 130_000)].join('\n')
  await still(course.id)
  const r = await askHealed({ ...ask, context, labels: [], only: have.missing.map(p => p.toUpperCase()) }, []), next = joinLesson({ ...have }, r.text, !!r.cut)
  if (!next) throw new Error('unreadable lesson')
  // Pages were not sent along here, so nothing in this answer can point to a figure or a source.
  next.sections = next.sections.map(s => (s.kind === 'explanation' ? { ...s, text } : { ...s, text: cite([s], []).sections[0].text.replace(/!\[[^\]]*\]\(fig:[^)]*\)/g, '') }))
  if (next.missing.length) { if (next.missing.length < have.missing.length) return keep({ ...d, rest: next, model: r.model }); throw new Error('unfinished lesson') }
  await save({ sections: next.sections, cards: next.cards, ...(d.web.length ? { web: d.web } : {}), images, extras: true, depth, from: pagesKey(topic), model: d.model })
  await db.setMeta(`draft:${id}`, null)
}

/** Adds tips and visuals to a topic that is already written. Its text stays word for word. */
export async function addExtras(course: CourseRec, topic: Topic): Promise<number> {
  const id = `${course.id}/${topic.id}`, old = await db.get('lesson', id)
  if (!old) return 0
  let n = 0
  const context = old.sections.map(s => `SECTION ${s.kind.toUpperCase()}\n${paragraphs(s.text).map(p => `[${++n}] ${p}`).join('\n\n')}`).join('\n\n')
  const model = await writeModelOf(course.id)
  const r = await askHealed({ mode: 'extras', lang: course.lang, title: topic.title, context, labels: [], ...(model ? { model } : {}) }, [])
  let added = 0
  await db.update('lesson', id, l => { if (!l || l.at !== old.at) return l!; const x = insertAfter(l.sections, r.text); added = x.added; return { ...l, sections: x.sections, extras: true, v: VERSIONS.lesson.v } })
  syncSoon()
  return added
}

/** The words of the PDF at each problem of a sheet. */
function placesOf(doc: DocText, f: FileRec): string[] {
  return f.markers.map((_, i) => slicesOf(f.markers, i, f.bands).flatMap(s => doc.lines.filter(l => l.page === s.page && l.top >= s.y0 - 0.002 && l.bottom <= s.y1 + 0.006)).map(l => l.text).join('\n'))
}
/** A problem as text, for an AI that cannot see images. Throws if the page is a scan. */
export async function problemText(p: Problem): Promise<string> {
  const f = p.file, t = await db.get('typeset', p.key)
  const text = f.mime === 'text/plain' ? await (await openFile(f.sha)).text() : t && !t.doubt && (isPractice(f) || (t.sha === f.sha && (!t.area || t.area === areaOf(f, p.index)))) ? t.text.replace(/!\[[^\]]*\]\(fig:[^)]*\)/g, '[figure]')
    : isPractice(f) ? '' : await textOf(f.sha, f.part?.from, f.part?.to).then(d => (p.index < 0 ? d.lines.map(l => l.text).join('\n') : placesOf(d, f)[p.index]))
  if (text.trim().length < 20) throw new Error('scan')
  return text.trim().slice(0, 2600)
}
const looked = new Set<string>()
/** Earlier versions gave up on parts although the models were only busy. They get one more chance, once per course. */
async function secondChance(courseId: string) {
  if ((await db.meta(`chance:${courseId}`)) === 1) return
  const course = await db.get('course', courseId)
  if (!course || course.deleted || course.archived || !backend.signedIn()) return
  await db.setMeta(`chance:${courseId}`, 1)
  // A topic whose earlier text is only hidden is left alone: the page offers to bring that text back.
  const hidden = new Set((await db.listAll('lesson', courseId)).filter(l => l.gone).map(l => l.id))
  const fails = await failsOf(courseId), kept = Object.fromEntries(Object.entries(fails).filter(([k, n]) => n < 3 || k.startsWith('t:') || hidden.has(k)))
  if (Object.keys(kept).length === Object.keys(fails).length) return
  const p = await progressOf(courseId), finished = p.planned && p.topicsDone + p.problemsDone + p.failed >= p.topics + p.problems
  await db.setMeta(`fails:${courseId}`, kept)
  if (finished && course.ai !== false && course.by !== 'device' && !(await isOn(courseId))) { await db.setMeta(`write:${courseId}`, true); go() }
}
/** Finds texts that an earlier version saved under the wrong problem, and has them written again. */
export async function repairTexts(courseId: string) {
  await secondChance(courseId)
  if (looked.has(courseId) || (await db.meta(`texts:${courseId}`)) === 1) return
  looked.add(courseId)
  const course = await db.get('course', courseId)
  if (course?.archived) { looked.delete(courseId); return }
  const old = (await db.list('typeset', courseId)).filter(t => !t.area && t.solutionSha !== 'ai')
  if (!course || course.deleted) return
  const before = await progressOf(courseId), finished = before.planned && before.topicsDone + before.problemsDone + before.failed >= before.topics + before.problems
  let bad = 0
  for (const f of (await db.list('file', courseId)).filter(f => !f.deleted && f.markers.length)) {
    const mine = old.filter(t => t.id.startsWith(`${f.id}/`) && t.sha === f.sha)
    if (!mine.length) continue
    const places = placesOf(await textOf(f.sha, f.part?.from, f.part?.to), f)
    for (const t of mine) { const i = f.markers.findIndex(m => `${f.id}/${m.id}` === t.id); if (i >= 0 && misplaced(t.text, places, i)) { await db.remove('typeset', t.id); bad++ } }
  }
  await db.setMeta(`texts:${courseId}`, 1)
  if (bad) syncSoon()
  // Problems that got no text at all failed for the same reason.
  if ((bad || (before.failed && before.problemsDone < before.problems)) && finished && backend.signedIn() && course.ai !== false && !(await isOn(courseId))) await startWriting(courseId)
}

async function typesetChunk(course: CourseRec, file: FileRec, solution: FileRec | null, problems: Problem[]) {
  const images: Source[] = [], labels: string[] = []
  const add = (sha: string, page: number, label: string) => { if (!images.some(i => i.sha === sha && i.page === page)) { images.push({ sha, page }); labels.push(`${label}, page ${page}`) } }
  if (problems[0].index === 0 && !file.part) add(file.sha, 1, 'SHEET')
  for (const p of problems) for (const n of regionPages(file, p.index)) add(file.sha, n, 'SHEET')
  const inSheet = images.length
  if (solution) for (const p of problems) for (const n of answerPages(p, solution)) add(solution.sha, n, 'OFFICIAL SOLUTION')
  const shots: string[] = []
  for (const i of images) shots.push(await shoot(i, 1300, 0.72))
  const next = (p: Problem) => file.markers[p.index + 1], head = (m: { label: string; title: string }) => `"${`${m.label} ${m.title}`.trim()}"`
  const context = problems.map((p, i) => `PROBLEM ${CODE + i} is ${p.index < 0 ? 'the whole sheet' : `only the one that is printed as ${head(p.marker)}`}, on sheet page ${regionPages(file, p.index).join(', ')}${p.index >= 0 && next(p) && !next(p).skip ? `. It ends where ${head(next(p))} begins` : ''}.`).join('\n')
  const model = await writeModelOf(course.id)
  await still(course.id)
  const r = await askHealed({ mode: 'typeset', lang: course.lang, title: pretty(file.name), context, hasSolution: images.length > inSheet, labels, ...(model ? { model } : {}) }, shots)
  const done = readTypeset(r.text, r.cut)
  if (!done.size) throw new Error('nothing transcribed')
  const doc = await textOf(file.sha, file.part?.from, file.part?.to)
  const recs: TypesetRec[] = [], places = placesOf(doc, file), key = solution?.markers.length ? await textOf(solution.sha, solution.part?.from, solution.part?.to) : null, keys = key ? placesOf(key, solution!) : []
  const found = assign(done, problems.map(p => (p.index < 0 ? '' : places[p.index])))
  problems.forEach((p, i) => {
    const t = found[i]
    // The text of another problem is worse than none. It is asked for again, one by one.
    if (!t || (p.index >= 0 && misplaced(t.text, places, p.index))) return
    const at = key && p.index >= 0 ? matchMarker(p.marker, file.markers, solution!.markers) : -1
    if (at >= 0 && misplaced(t.solution, keys, at)) t.solution = ''
    const cuts = p.index < 0 ? doc.pages && file.bands.map((b, n) => ({ page: n + 1, y0: b.top, y1: b.bottom })) : slicesOf(file.markers, p.index, file.bands)
    const pdf = (cuts || []).flatMap(s => doc.lines.filter(l => l.page === s.page && l.top >= s.y0 - 0.002 && l.bottom <= s.y1 + 0.006)).slice(p.index < 0 ? 0 : 1).map(l => l.text).join('\n')
    recs.push({ id: p.key, courseId: course.id, sha: file.sha, solutionSha: solution?.sha ?? '', text: t.text, solution: t.solution, images, area: areaOf(file, p.index), doubt: coverage(pdf, t.text) < 0.6 || !sameNumbers(pdf, t.text), ...(t.half ? { half: true } : {}), model: r.model, at: Date.now() })
  })
  if (recs.length) await db.put('typeset', ...recs)
  const whole = recs.filter(t => !t.half).length
  // After an answer that broke off, the rest is simply asked for next, but only if there was anything complete in this one.
  if (!whole) throw new Error('nothing complete')
  if (recs.length < problems.length && !r.cut) throw new Error(`${problems.length - recs.length} problems missing`)
}
