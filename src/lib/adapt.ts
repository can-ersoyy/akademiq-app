import * as db from './db'
import { askHealed } from './heal'
import { syncSoon } from './sync'
import { answerLang } from './translate'
import { topicProblems } from '../ui/steps'
import type { CheckRec, CourseRec, LessonRec, QuizRec, StepsRec, Topic } from './types'

/*
 * Short notes for one student about one topic, made only from what went wrong for them. They stand beside the text,
 * in `adapt` of the lesson, and never change the text itself.
 */

export interface Signals {
  /** Mistakes in checked work with at most 3.5 of 5 points. Only the latest check of each problem counts. */
  mistakes: { what: string; fix: string }[]
  /** Questions of the step-by-step lessons that did not work. */
  missed: { q: string; why: string }[]
  /** Quizzes whose latest try got less than 70 %. */
  quizzes: { title: string; right: number; of: number; questions: { q: string; why: string }[] }[]
  /** Words and passages that the person had explained or made easier. */
  terms: string[]
  hints: number
}

const LOW = 3.5, WEAK = 0.7

/** The records of one topic, as signals. Nothing is read here, so it is easy to test. */
export function signalsFrom(r: { checks: CheckRec[]; steps: StepsRec[]; quizzes: QuizRec[]; terms: string[]; hints: number }): Signals {
  const latest = new Map<string, CheckRec>()
  for (const c of [...r.checks].sort((a, b) => a.at - b.at)) latest.set(c.problemId, c)
  const mistakes = [...latest.values()].filter(c => c.score <= LOW).sort((a, b) => b.at - a.at).flatMap(c => c.wrong)
  const missed = r.steps.flatMap(s => [...new Set(s.place?.missed ?? [])].flatMap(k => {
    const point = k.startsWith('c'), [n, q] = k.slice(point ? 1 : 0).split('.').map(Number)
    const x = (point ? s.checkpoints?.[n] : s.steps[n])?.questions[q]
    return x ? [{ q: x.q, why: x.why }] : []
  }))
  const quizzes = r.quizzes.flatMap(z => {
    const t = z.deleted ? undefined : z.tries.at(-1)
    if (!t?.of || t.right / t.of >= WEAK) return []
    return [{ title: z.title, right: t.right, of: t.of, questions: t.wrong.flatMap(i => (z.questions[i] ? [{ q: z.questions[i].q, why: z.questions[i].why }] : [])) }]
  })
  const terms = [...new Map(r.terms.map(t => t.trim()).filter(Boolean).map(t => [t.toLowerCase(), t])).values()]
  return { mistakes, missed, quizzes, terms, hints: r.hints }
}

export async function collectSignals(courseId: string, topic: Topic): Promise<Signals> {
  const [files, checks, steps, quizzes, terms, hints] = await Promise.all([db.list('file', courseId), db.list('check', courseId), db.list('steps', courseId), db.list('quiz', courseId), db.list('term', courseId), db.list('hint', courseId)])
  const problems = new Set(topicProblems(files, topic).map(p => p.key)), mine = quizzes.filter(q => q.topicId === topic.id && !q.deleted)
  // Where a term of this topic can stand: its text and lessons, its problems and its quizzes.
  const places = [`${courseId}/${topic.id}/`, ...[...problems].map(k => `${k}/`), ...mine.map(q => `quiz/${q.id}/`)]
  return signalsFrom({
    checks: checks.filter(c => problems.has(c.problemId)), steps: steps.filter(s => s.topicId === topic.id), quizzes: mine,
    terms: terms.filter(t => places.some(p => t.place.startsWith(p))).sort((a, b) => b.at - a.at).map(t => t.term),
    hints: hints.filter(h => problems.has(h.id)).reduce((n, h) => n + h.list.length, 0),
  })
}

export const countSignals = (s: Signals) => s.mistakes.length + s.missed.length + s.quizzes.length + s.terms.length + s.hints
export const hasSignals = (s: Signals) => countSignals(s) > 0

const cut = (s: string, n = 300) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t }
/** The signals as the AI reads them. Each list is short, so that all of them fit. */
export function signalText(s: Signals): string {
  const part = (head: string, lines: string[]) => (lines.length ? ['', head, ...lines] : [])
  return [
    ...part('MISTAKES IN CHECKED WORK:', s.mistakes.slice(0, 10).map(m => `- ${cut(m.what)} Correct: ${cut(m.fix)}`)),
    ...part('MISSED QUESTIONS OF THE LESSONS:', s.missed.slice(0, 10).map(m => `- ${cut(m.q)} Why: ${cut(m.why)}`)),
    ...part('WEAK QUIZZES:', s.quizzes.slice(0, 5).flatMap(z => [`- ${z.title}: ${z.right} of ${z.of} right`, ...z.questions.slice(0, 5).map(q => `  - Wrong: ${cut(q.q, 200)} Why: ${cut(q.why, 200)}`)])),
    ...part('HAD THESE EXPLAINED:', s.terms.slice(0, 15).map(t => `- ${cut(t, 100)}`)),
    ...(s.hints ? ['', `HINTS ASKED FOR ON THE PROBLEMS: ${s.hints}`] : []),
  ].join('\n').trim()
}

/** The mark before the answer to the self-check, which stays folded away. */
const ANSWER = /^\W*={2,}\s*ANSWER\s*={2,}\W*$/m
export function splitAnswer(text: string): { notes: string; answer: string } {
  const [notes, ...rest] = text.split(ANSWER)
  return { notes: notes.trim(), answer: rest.join('\n').replace(/^\W*={2,}\s*END\s*={2,}\W*$/m, '').trim() }
}

const jobs = new Map<string, Promise<void>>()
/** Asks for notes and keeps them with the lesson. A second call while one runs gets the same one. */
export function adaptTopic(course: CourseRec, topic: Topic, lesson: LessonRec, signals: Signals, model?: string): Promise<void> {
  const key = `${db.account()} ${lesson.id}`, had = jobs.get(key)
  if (had) return had
  const job = adapt(course, topic, lesson, signals, model).finally(() => jobs.delete(key))
  jobs.set(key, job)
  return job
}
export const adapting = (lessonId: string) => jobs.get(`${db.account()} ${lessonId}`)
async function adapt(course: CourseRec, topic: Topic, lesson: LessonRec, signals: Signals, model?: string) {
  if (!hasSignals(signals)) return
  const account = db.account(), text = lesson.sections.find(s => s.kind === 'explanation')?.text ?? ''
  // The signals come first: what does not fit is cut off at the end.
  const context = [`COURSE: ${course.title}`, `TOPIC: ${topic.title}`, '', 'WHAT WENT WRONG FOR THE STUDENT:', signalText(signals).slice(0, 10_000), '', 'THE TEXT OF THE TOPIC, which the student already has:', text].join('\n')
  const r = await askHealed({ mode: 'adapt', model, lang: answerLang(course), title: topic.title, context, labels: [] }, []) as { text: string; model: string; cut?: boolean }
  const got = String(r.text ?? '').trim()
  if (r.cut || !splitAnswer(got).notes) throw new Error('unusable')
  const n = countSignals(signals)
  if (db.account() !== account || !(await db.get('lesson', lesson.id))) return
  await keep(lesson.id, { text: got, summary: `${n} weak ${n === 1 ? 'spot' : 'spots'}`, model: String(r.model), at: Date.now() })
}
/** Only `adapt` changes. `at` of the lesson stays, as its text did not change. */
async function keep(lessonId: string, notes: LessonRec['adapt']) {
  await db.update('lesson', lessonId, old => { const { adapt: _, ...rest } = old!; return notes ? { ...rest, adapt: notes } : rest })
  syncSoon()
}
export async function clearAdapt(lessonId: string) { if (await db.get('lesson', lessonId)) await keep(lessonId, undefined) }
