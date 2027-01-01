import { backend } from './backend'
import * as db from './db'
import { askHealed } from './heal'
import { ownFor, PASTE } from './own'
import { leftOf, quota } from './quota'
import { orderOf, readQuiz } from './quiz'
import { syncSoon } from './sync'
import { answerLang } from './translate'
import { VERSIONS } from './versions'
import type { CourseRec, LessonRec, Step, StepCheckpoint, StepQuestion, StepsRec, Topic } from './types'
import { cleanVisuals, headings } from './visuals'

/*
 * Learning a topic step by step, beside reading it. Every part of the text becomes a short lesson: one piece to read,
 * then questions about exactly that piece. The questions are graded on the device, so AI is only needed once for each part.
 */

export interface Part { n: number; title: string; text: string; /** Changes with the text. */ sig: string }
/** Shorter parts are put together, up to about this many signs. */
const SMALL = 2500, LARGE = 9000
const hash = (s: string) => { let h = 5381; for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0; return h.toString(36) }

/** How the text of a topic is divided. Headings inside of code or blocks do not count. */
export function partsOf(lesson: Pick<LessonRec, 'sections'>, topic: Pick<Topic, 'title'>): Part[] {
  const text = lesson.sections.find(s => s.kind === 'explanation')?.text.trim() ?? ''
  if (text.length < 300) return []
  const pieces: string[] = ['']
  let code = false
  for (const line of text.split('\n')) {
    if (/^\s*```/.test(line)) code = !code
    if (!code && /^###\s/.test(line)) pieces.push('')
    pieces[pieces.length - 1] += line + '\n'
  }
  const joined: string[] = []
  for (const p of pieces.map(p => p.trim()).filter(Boolean)) {
    const last = joined.at(-1)
    if (last !== undefined && Math.min(last.length, p.length) < SMALL && last.length + p.length <= LARGE) joined[joined.length - 1] = `${last}\n\n${p}`
    else joined.push(p)
  }
  return joined.map((t, n) => { const heads = headings(t); return { n, text: t, sig: hash(t), title: joined.length < 2 ? topic.title : heads.length === 2 ? heads.join(', ') : heads[0] ?? `${topic.title} (${n + 1})` } })
}
export const stepsId = (courseId: string, topicId: string, n: number) => `${courseId}/${topicId}/${n}`

/** What stands behind WHY: the reason, a hint, and a word for everyone who chose a certain option. */
function readWhy(s: string): { why: string; hint: string; each: Record<string, string> } {
  const out = { why: '', hint: '', each: {} as Record<string, string> }, bits = s.split(/^[ \t*]*(HINT|IF [A-H])[ \t*]*:[ \t*]*/m)
  out.why = bits[0].trim()
  for (let i = 1; i < bits.length; i += 2) if (bits[i] === 'HINT') out.hint = bits[i + 1].trim(); else out.each[bits[i][3]] = bits[i + 1].trim()
  return out
}
/** Reads what the AI made. Pieces without a text and questions that cannot be graded for sure are left out. */
export function readSteps(answer: string, cut: boolean, mix: (n: number) => number[] = orderOf): { steps: Step[]; takeaway: string; checkpoints?: StepCheckpoint[] } {
  const text = answer.replace(/\r/g, ''), takeaway = /^\W*TAKEAWAY\W*:[ \t*]*(.+)$/m.exec(text)?.[1].trim() ?? ''
  const ended = /^[^\w\n`]*={2,}\s*END\s*={2,}\W*$/m.test(text), seen = new Set<string>()
  // The markers and what stands behind each of them, in turns.
  const chunks = text.replace(/^\W*TAKEAWAY\W*:.*$/m, '').replace(/^[^\w\n`]*={2,}\s*END\s*={2,}[\s\S]*$/m, '').split(/^[^\w\n`]*={2,}\s*(STEP\s*\d+|CHECKPOINT\b[^=\n]*?)\s*={2,}\W*$/m).slice(1)
  const steps: Step[] = [], checkpoints: StepCheckpoint[] = []
  const titleOf = (head: string) => /^\W*TITLE\W*:[ \t*]*(.+)$/m.exec(head)?.[1].replace(/\*+$/, '').trim().slice(0, 140) ?? ''
  const questionsOf = (s: string, last: boolean) => readQuiz(s, last, n => Array.from({ length: n }, (_, k) => k)).flatMap((q): StepQuestion[] => {
    const w = readWhy(q.why), key = q.q.toLowerCase().replace(/\W+/g, '')
    if (seen.has(key) || q.options?.some(o => /^\W*[A-H]?\W*$/.test(o) || /\b(?:all|none) of the above\b/i.test(o))) return []
    seen.add(key)
    const base: StepQuestion = { ...q, why: w.why, ...(w.hint ? { hint: w.hint } : {}) }
    if (!q.options) return [base]
    const order = mix(q.options.length), each = q.options.map((_, k) => w.each[String.fromCharCode(65 + k)] ?? '')
    // "Several can be right" with only one right option would mislead.
    return [{ ...base, type: q.right!.length === 1 ? 'one' : 'many', options: order.map(k => q.options![k]), right: q.right!.map(r => order.indexOf(r)).sort((a, b) => a - b), ...(each.some(Boolean) ? { each: order.map(k => each[k]) } : {}) }]
  })
  for (let i = 0; i < chunks.length; i += 2) {
    const c = chunks[i + 1], last = cut && !ended && i === chunks.length - 2, at = c.search(/^[^\w\n`]*={2,}\s*QUESTION\s*\d+/m), head = at < 0 ? c : c.slice(0, at)
    if (chunks[i].startsWith('CHECKPOINT')) {
      const questions = at < 0 || !steps.length ? [] : questionsOf(c.slice(at), last)
      if (!questions.length) continue
      const title = titleOf(head), covers = /^\W*COVERS\W*:[ \t*]*(.+)$/m.exec(head)?.[1].replace(/\*+$/, '').split(/[;|]/).map(x => x.trim()).filter(Boolean) ?? []
      checkpoints.push({ afterStep: steps.length - 1, ...(title ? { title } : {}), ...(covers.length ? { covers } : {}), questions })
      continue
    }
    const body = cleanVisuals(head.replace(/^\W*TITLE\W*:.*$/m, '')).trim()
    // Whoever cannot read the piece cannot answer the questions either.
    if (body.length < 120 || (last && at < 0)) continue
    steps.push({ title: titleOf(head), text: body, questions: at < 0 ? [] : questionsOf(c.slice(at), last) })
  }
  return { steps, takeaway, ...(checkpoints.length ? { checkpoints } : {}) }
}
/** Too little to learn from: hardly any pieces, or pieces without questions. */
const usable = (s: Step[]) => s.length > 0 && s.reduce((n, x) => n + x.questions.length, 0) >= s.length

// The making ----------------------------------------------------------------------

export type Making = { at: 'write' | 'check' } | { error: unknown }
const now = new Map<string, Making>(), jobs = new Map<string, Promise<void>>(), subs = new Set<() => void>()
const batchStops = new Map<string, () => void>(), batches = new Map<string, { done: number; total: number }>()
let version = 0
const tell = (id: string, m: Making | null) => { if (m) now.set(id, m); else now.delete(id); version++; subs.forEach(f => f()) }
const tellBatch = (key: string, b: { done: number; total: number } | null) => { if (b) batches.set(key, b); else batches.delete(key); version++; subs.forEach(f => f()) }
export const onMaking = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const makingVersion = () => version
export const makingOf = (id: string) => now.get(`${db.account()} ${id}`)
const batchKey = (courseId: string, topicId: string) => `${db.account()} ${courseId}/${topicId}`
export const makingAllOf = (courseId: string, topicId: string) => batches.get(batchKey(courseId, topicId))
/** Stops creating the remaining lessons in a batch after the current one finishes. */
export function stopAllSteps(courseId: string, topicId: string) { batchStops.get(batchKey(courseId, topicId))?.() }

/** Creates all given parts one after another with the chosen model. Stops if cancelled or if the user closes their own chatbot window. */
export async function makeAllSteps(course: CourseRec, topic: Topic, lesson: LessonRec, parts: Part[], model?: string): Promise<void> {
  const key = batchKey(course.id, topic.id)
  if (!parts.length || batches.has(key)) return
  let stopped = false
  batchStops.set(key, () => { stopped = true })
  tellBatch(key, { done: 0, total: parts.length })
  try {
    for (let i = 0; i < parts.length; i++) {
      if (stopped) break
      const p = parts[i], id = stepsId(course.id, topic.id, p.n)
      tellBatch(key, { done: i, total: parts.length })
      await makeSteps(course, topic, lesson, p, model)
      const m = makingOf(id)
      if (m && 'error' in m && (m.error as { message?: string })?.message === 'pasteclosed') break
    }
  } finally {
    batchStops.delete(key)
    tellBatch(key, null)
  }
}

/** Makes the lesson of one part, and has AI solve and correct it once more. Goes on when the page is left. Uses two requests. */
export function makeSteps(course: CourseRec, topic: Topic, lesson: LessonRec, part: Part, model?: string): Promise<void> {
  const id = stepsId(course.id, topic.id, part.n), key = `${db.account()} ${id}`, had = jobs.get(key)
  if (had) return had
  const job = make(course, topic, lesson, part, id, key, model).then(() => tell(key, null), e => { console.warn('akademiq steps', e); tell(key, { error: e }) }).finally(() => jobs.delete(key))
  jobs.set(key, job)
  return job
}
async function make(course: CourseRec, topic: Topic, lesson: LessonRec, part: Part, id: string, key: string, model?: string) {
  tell(key, { at: 'write' })
  const account = db.account(), made = new Map((await db.list('steps', course.id)).map(r => [r.id, r]))
  // Checkpoints ask about earlier parts too, so those are named with what their lessons taught.
  const before = partsOf(lesson, topic).slice(0, part.n).flatMap(p => {
    const r = made.get(stepsId(course.id, topic.id, p.n)), taught = r?.steps.map(s => s.title).filter(Boolean).join('; ')
    return [`- ${p.title}`, ...(taught ? [`  Subtopics: ${taught}`] : []), ...(r?.takeaway ? [`  To remember: ${r.takeaway.slice(0, 300)}`] : [])]
  })
  const material = [`COURSE: ${course.title}`, ...(course.info ? [`NOTES FROM THE STUDENT ABOUT THE COURSE: ${course.info.slice(0, 1500)}`] : []), ...(before.length ? ['', 'WHAT THE STUDENT HAS LEARNED BEFORE IN THIS TOPIC:', ...before] : []), '', 'THE SECTION:', part.text.slice(0, 40_000)].join('\n')
  const ask = { mode: 'steps', lang: answerLang(course), title: part.title === topic.title ? topic.title : `${topic.title}: ${part.title}`, labels: [], model }
  const first = await askHealed({ ...ask, context: material }, []) as { text: string; model: string; cut?: boolean }
  let got = readSteps(first.text, !!first.cut), by = String(first.model), checked = false
  if (!usable(got.steps)) throw new Error('no steps')
  tell(key, { at: 'check' })
  // Nobody carries the same lesson over twice.
  if (ownFor('steps', model) !== PASTE && model !== PASTE)
  // Free models mark wrong answers as right now and then. Solving everything again finds most of that.
  try {
    const r = await askHealed({ ...ask, stage: 'check', context: `${material}\n\nTHE LESSON TO CHECK:\n${first.text}` }, []) as { text: string; model: string; cut?: boolean }, better = readSteps(r.text, !!r.cut)
    if (!r.cut && usable(better.steps) && better.steps.length * 2 >= got.steps.length) { got = { ...better, takeaway: better.takeaway || got.takeaway }; by = String(r.model); checked = true }
  } catch (e) { console.warn('akademiq steps check', e) }
  if (db.account() !== account) return
  await db.put('steps', { id, courseId: course.id, topicId: topic.id, title: part.title, sig: part.sig, v: VERSIONS.steps.v, steps: got.steps, ...(got.checkpoints ? { checkpoints: got.checkpoints } : {}), takeaway: got.takeaway, images: lesson.images, checked, model: by, at: Date.now() })
  syncSoon()
}
/** Makes a part when it is opened, unless it is there already: the page may only not have heard of it yet. */
export async function openPart(course: CourseRec, topic: Topic, lesson: LessonRec, part: Part) { if (!(await db.get('steps', stepsId(course.id, topic.id, part.n)))) await makeSteps(course, topic, lesson, part) }
/** Prepares a part in the background, unless requests are running out. Nobody is told if it does not work: it is made when it is opened. */
export function prepare(course: CourseRec, topic: Topic, lesson: LessonRec, part: Part, model?: string) {
  // Nobody carries over a prompt that they did not ask for.
  if (model === PASTE || ownFor('steps', model) === PASTE) return
  const q = quota(), left = q && leftOf(q.writes), id = stepsId(course.id, topic.id, part.n)
  if (!backend.signedIn() || !navigator.onLine || (left !== null && left < 8)) return
  void db.get('steps', id).then(r => { if (!r) void makeSteps(course, topic, lesson, part, model) })
}

// The learning --------------------------------------------------------------------

/** One screen: a piece to read (`q` is -1), or a question. With `c` the question is one of that checkpoint, which comes after step `s`. */
export interface Screen { s: number; q: number; c?: number; again?: boolean }
/** How `missed` names a question. */
export const keyOf = (x: Screen) => (x.c === undefined ? `${x.s}.${x.q}` : `c${x.c}.${x.q}`)
/** All screens of a lesson in their order. Questions that did not work come once more at the end. */
export const screensOf = (r: StepsRec, missed: string[]): Screen[] => [
  ...r.steps.flatMap((x, s): Screen[] => [{ s, q: -1 }, ...x.questions.map((_, q) => ({ s, q })), ...(r.checkpoints ?? []).flatMap((p, c) => (p.afterStep === s ? p.questions.map((_, q) => ({ s, q, c })) : []))]),
  ...missed.flatMap((k): Screen[] => {
    const point = k.startsWith('c'), [n, q] = k.slice(point ? 1 : 0).split('.').map(Number)
    if (!point) return r.steps[n]?.questions[q] ? [{ s: n, q, again: true }] : []
    const p = r.checkpoints?.[n]
    return p?.questions[q] ? [{ s: p.afterStep, q, c: n, again: true }] : []
  }),
]
export const NOWHERE = { i: 0, missed: [] as string[] }
/** Remembers where the person is. It syncs, so another device goes on there. */
export async function savePlace(id: string, made: number, place: { i: number; missed: string[]; skipped?: number[]; done?: number }) {
  await db.update('steps', id, r => (r!.at === made ? { ...r!, place: { ...place, at: Date.now() } } : r!))
  syncSoon()
}
