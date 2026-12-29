import { askHealed, askLocalForm } from './heal'
import { isPractice, PRACTICE, problemsOf, type Problem } from './course'
import * as db from './db'
import { newId } from '../pen/ink'
import { readPractice, type PracticeProblem } from './parse'
import { answerLang } from './translate'
import { languageName } from './languages'
import { flat, form, list, listOf, parseForm, SLASHES, str, text } from './forms'
import { UseCloud } from './loop'
import { formula, onlyWords } from './visuals'
import { syncSoon } from './sync'
import type { CheckRec, CourseRec, FileRec, Topic, TypesetRec } from './types'

export type Hardness = 'easy' | 'mixed' | 'hard'
export const HOW: Record<Hardness, string> = { easy: 'easy, to get used to the topic', mixed: 'from easy to exam level, in rising order', hard: 'at the level of the hardest problems of a university exam' }

/** The set that the writer makes by itself has a fixed name, so two devices never make it twice. */
export const firstSet = (topic: Topic, courseId: string) => `q${courseId}-${topic.id}`

/** Saves a set of practice problems as a file with texts. Both writers use it. */
async function keep(course: CourseRec, topic: Topic, made: PracticeProblem[], model: string): Promise<void> {
  const now = await db.list('file', course.id), first = firstSet(topic, course.id), id = now.some(f => f.id === first) ? `q${newId()}` : first, sha = `practice-${id}`, n = now.filter(f => f.topicId === topic.id && isPractice(f) && !f.variantOf).length + 1
  const file: FileRec = {
    id, courseId: course.id, path: `practice/${id}`, name: `${topic.title}${n > 1 ? ` (${n})` : ''}`, folder: course.lang === 'de' ? 'Übungen von AI' : 'AI practice', order: 1e6 + now.length, sha, size: 0, mime: PRACTICE,
    category: 'exercise', forId: null, sortedByHand: true, topicId: topic.id, bands: [],
    markers: made.map((p, i) => ({ id: `${i + 1}`, label: `${i + 1}`, title: p.title, points: p.points, page: 1, y: 0 })),
  }
  await db.put('typeset', ...made.map((p, i): TypesetRec => ({ id: `${id}/${i + 1}`, courseId: course.id, sha, solutionSha: 'ai', text: p.text, solution: p.solution, result: p.result, images: [], doubt: false, model, at: Date.now() })))
  await db.put('file', file)
  syncSoon()
}

/** Lets the AI write practice problems with solutions for one topic. Uses one request. */
export async function writePractice(course: CourseRec, topic: Topic, how: Hardness = 'mixed', count = 5, model?: string): Promise<void> {
  const [lesson, files, typeset] = await Promise.all([db.get('lesson', `${course.id}/${topic.id}`), db.list('file', course.id), db.list('typeset', course.id)])
  const texts = new Map(typeset.map(t => [t.id, t.text])), own = files.filter(f => f.topicId === topic.id && isPractice(f))
  const old = [...topic.problems, ...own.filter(f => !f.deleted).flatMap(f => problemsOf(f).map(p => p.key))].flatMap(k => texts.get(k)?.replace(/\s+/g, ' ').slice(0, 350) ?? []).slice(0, 30)
  const context = [`Number of problems: ${count}`, `Difficulty: ${HOW[how]}`, ...(course.info ? ['NOTES FROM THE STUDENT ABOUT THE COURSE:', course.info] : []), '', 'WHAT THE TOPIC IS ABOUT:', topic.summary, '',
    ...(lesson ? ['THE CHAPTER:', onlyWords(lesson.sections.map(s => s.text).join('\n\n').replace(/!\[[^\]]*\]\(fig:[^)]*\)/g, '')).slice(0, 90_000)] : []),
    ...(old.length ? ['', 'PROBLEMS THAT ALREADY EXIST:', ...old.map(t => `- ${t}`)] : [])].join('\n')
  const r = await askHealed({ mode: 'practice', model, lang: course.lang, title: topic.title, context, labels: [] }, [])
  const made = readPractice(r.text, r.cut)
  if (!made.length) throw new Error('no problems')
  await keep(course, topic, made, String(r.model))
}

/** The form in which a small model writes problems. */
export const problemForm = (count: number) => form({ problems: list(form({ title: text, points: { type: 'integer' }, problem: text, solution: text, result: text }), count, count) })
export const PROBLEM_RULES = `"title" has 2 to 6 words. "problem" is the text of the problem, with every number it needs. "solution" goes step by step and is short. "result" is the final result as one formula of numbers only, like 12.5 or 3*pi/4, or "" if it is no number. ${SLASHES}

This is the form, with an example about cooking. Never copy its content:
{"problems":[{"title":"Baking for more people","points":4,"problem":"A cake for 4 people needs 200 g of flour. How much is needed for 6 people?","solution":"One person needs $\\\\frac{200}{4} = 50$ g. Six people need $6 \\\\cdot 50 = 300$ g.","result":"300"}]}`
/** The filled in form as the text that `readPractice` reads. */
export function problemsText(answer: string): string {
  const problems = listOf(parseForm<{ problems: { title: string; points: number; problem: string; solution: string; result: string }[] }>(answer).problems)
  if (!problems.length) return answer
  return [...problems.flatMap((p, i) => [`=== PROBLEM ${i + 1} ===`, `TITLE: ${flat(p.title)}`, `POINTS: ${flat(p.points)}`, str(p.problem), `=== SOLUTION ${i + 1} ===`, str(p.solution), ...(flat(p.result) ? [`RESULT: ${flat(p.result)}`] : [])]), '=== END ==='].join('\n')
}

/** Lets the AI on the device write 2 practice problems, offline and without a request. They carry their final result, so that it can be checked by calculation. */
export async function writePracticeLocal(course: CourseRec, topic: Topic, how: Hardness = 'mixed'): Promise<void> {
  const [lesson, files] = await Promise.all([db.get('lesson', `${course.id}/${topic.id}`), db.list('file', course.id)])
  const old = files.filter(f => f.topicId === topic.id && isPractice(f) && !f.deleted).flatMap(f => problemsOf(f).map(p => p.marker.title)).filter(Boolean).slice(0, 12)
  const r = await askLocalForm(problemsText,
    `You write practice problems for a university student about one topic. Answer in ${languageName(answerLang(course))}. Answer as JSON with 2 different problems. Choose numbers that work out well. "points" is between 2 and 15. ${PROBLEM_RULES}`,
    `Topic: ${topic.title}\nWhat it is about: ${topic.summary}\nDifficulty: ${HOW[how]}${lesson ? `\n\nWhat the chapter taught:\n${onlyWords(lesson.sections.map(s => s.text).join('\n\n')).slice(0, 8000)}` : ''}${old.length ? `\n\nProblems that already exist, do not repeat them:\n${old.join('\n')}` : ''}`,
    1400, problemForm(2)).catch(e => { if (e instanceof UseCloud) return null; throw e })
  if (!r) return writePractice(course, topic, how)
  const made = readPractice(r.text, false)
  if (!made.length) throw new Error('no problems')
  await keep(course, topic, made, r.model)
}

/** A formula of numbers only, as the student or the AI wrote it. null: it is not one. */
export function value(s: string): number | null {
  const t = s.replace(/π/g, 'pi').replace(/,/g, '.').trim()
  const f = formula(t)
  if (!f) return null
  const a = f(0), b = f(1)
  return Number.isFinite(a) && Math.abs(a - b) < 1e-9 ? a : null
}
/** How far a result may be off: half a percent, but never less than a rounding to 3 places. */
export const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(0.005, Math.abs(b) * 0.005)
/** A result in about 3 readable digits: 1.5707963 becomes 1.571. */
export function round(n: number): number { const d = n === 0 ? 0 : Math.max(0, Math.min(6, -Math.floor(Math.log10(Math.abs(n))) + 3)); return Number(n.toFixed(d)) }

/** Checks the final result of a practice problem by calculation, without AI and without the internet. */
export async function checkResultWork(course: CourseRec, p: Problem, given: string): Promise<CheckRec> {
  const t = await db.get('typeset', p.key), want = t?.result ? value(t.result) : null
  if (want === null) throw new Error('noresult')
  const got = value(given)
  if (got === null) throw new Error('notanumber')
  const right = near(got, want)
  const rec: CheckRec = { id: newId(), courseId: course.id, problemId: p.key, at: Date.now(), score: right ? 5 : 2.5, good: right ? ['The result is right.'] : [], wrong: right ? [] : [{ what: 'The final result', fix: `It should be about **${round(want)}**.` }], summary: right ? 'The result is right.' : `The result is not right: it should be about **${round(want)}**. Compare the steps with the solution.`, model: 'calculation', official: false }
  await db.put('check', rec)
  syncSoon()
  return rec
}

export async function dropPractice(file: FileRec) { await db.update('file', file.id, f => ({ ...f!, deleted: true })); syncSoon() }
