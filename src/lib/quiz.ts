import { askHealed, askLocalForm } from './heal'
import * as db from './db'
import { flat, form, list, listOf, oneOf, parseForm, SLASHES, str, text } from './forms'
import { languageName } from './languages'
import { orCloud } from './loop'
import { newId } from '../pen/ink'
import { LEVELS } from './level'
import { near, value } from './practice'
import { syncSoon } from './sync'
import { answerLang } from './translate'
import type { CourseRec, Level, QuizQuestion, QuizRec, QuizTry, Topic } from './types'
import { onlyWords } from './visuals'

/** What a quiz can consist of. */
export const QUIZZES = { choice: 'Multiple choice', truth: 'True or false', short: 'Short answers', mixed: 'Mixed quiz' } as const
export type QuizKind = keyof typeof QUIZZES
export const KINDS: Record<QuizKind, string> = { choice: 'only the types ONE and MANY, mostly ONE', truth: 'only the type TRUE', short: 'only the types NUMBER and WORD', mixed: 'all types, mixed' }

const TYPES: Record<string, QuizQuestion['type']> = { ONE: 'one', MANY: 'many', TRUE: 'true', NUMBER: 'number', WORD: 'word' }
/** The types that fit a kind of quiz. */
const OF: Record<QuizKind, string[]> = { choice: ['ONE', 'MANY'], truth: ['TRUE'], short: ['NUMBER', 'WORD'], mixed: Object.keys(TYPES) }
/** The form that a small model fills in. */
export const quizForm = (kind: QuizKind, count: number) => form({ questions: list(form({ type: oneOf(OF[kind]), question: text, options: list(text, 0, 5), answer: text, why: text }), 1, Math.max(1, Math.min(30, count))) })
/** The filled in form as the text that `readQuiz` reads, so that both are checked by the same rules. */
export function quizText(answer: string): string {
  const questions = listOf(parseForm<{ questions: { type: string; question: string; options: string[]; answer: string; why: string }[] }>(answer).questions)
  if (!questions.length) return answer
  return [...questions.map((q, n) => {
    const options = (Array.isArray(q.options) ? q.options : []).map(o => flat(o).replace(/^[A-H][).]\s+/, '')).filter(Boolean), type = str(q.type).toUpperCase(), choice = type === 'ONE' || type === 'MANY'
    // Some write out the right option instead of its letter.
    const same = choice ? options.indexOf(flat(q.answer).replace(/^[A-H][).]\s+/, '')) : -1
    return [`=== QUESTION ${n + 1} ===`, `TYPE: ${type}`, str(q.question), ...(choice ? options.map((o, i) => `${String.fromCharCode(65 + i)}) ${o}`) : []), `ANSWER: ${same < 0 ? flat(q.answer) : String.fromCharCode(65 + same)}`, `WHY: ${str(q.why)}`].join('\n')
  }), '=== END ==='].join('\n')
}
/** Reads the questions of the AI. One that cannot be graded for sure is left out. `mix` gives the order of the options. */
export function readQuiz(text: string, cut: boolean, mix: (n: number) => number[] = shuffled): QuizQuestion[] {
  const parts = text.replace(/\r/g, '').split(/^\W*===\s*(?:QUESTION\s*\d+|END)\s*===\W*$/mi).slice(1), out: QuizQuestion[] = []
  const ended = /===\s*END\s*===/i.test(text)
  parts.forEach((p, n) => {
    // The last one may have stopped in the middle.
    if (cut && !ended && n === parts.length - 1) return
    const type = TYPES[/^\W*TYPE\W*:\W*(\w+)/mi.exec(p)?.[1]?.toUpperCase() ?? ''], answer = /^\W{0,4}ANSWER\W{0,4}:[ \t*]*(.+?)[ \t*]*$/mi.exec(p)
    if (!type || !answer) return
    const body = p.slice(0, answer.index).replace(/^\W*TYPE\W*:.*$/mi, ''), why = p.slice(answer.index + answer[0].length).replace(/^\s*\W{0,4}WHY\W{0,4}:[ \t*]*/i, '').trim()
    if (type === 'one' || type === 'many') {
      const first = body.search(/^[ \t>*-]*A[).][ \t]/m), q = body.slice(0, first).trim()
      if (first < 0 || !q) return
      const options = body.slice(first).split(/^[ \t>*-]*[A-H][).][ \t]+/m).slice(1).map(o => o.trim().replace(/\*\*$/, '')).filter(Boolean)
      const right = [...new Set([...answer[1].replace(/\band\b|\bund\b/gi, ',').matchAll(/(?:^|[\s,;])([A-H])(?=$|[\s,;.)])/g)].map(m => m[1].charCodeAt(0) - 65))]
      if (options.length < 2 || !right.length || right.some(r => r >= options.length) || (type === 'one' && right.length > 1) || new Set(options).size < options.length) return
      const order = mix(options.length)
      out.push({ type, q, options: order.map(i => options[i]), right: right.map(r => order.indexOf(r)).sort((a, b) => a - b), why })
    } else if (type === 'true') {
      const a = answer[1].toLowerCase(), yes = /^(true|wahr|richtig|yes)\b/.test(a)
      if (body.trim() && (yes || /^(false|falsch|no)\b/.test(a))) out.push({ type, q: body.trim(), right: [yes ? 0 : 1], why })
    } else if (type === 'number') {
      const a = answer[1].replace(/\$/g, '').trim()
      if (body.trim() && value(a) !== null) out.push({ type, q: body.trim(), answer: [a], why })
    } else {
      const a = answer[1].split('|').map(x => x.trim()).filter(Boolean)
      if (body.trim() && a.length) out.push({ type, q: body.trim(), answer: a, why })
    }
  })
  return out
}
function shuffled(n: number): number[] { const a = Array.from({ length: n }, (_, i) => i); for (let i = n - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]] } return a }
export const orderOf = shuffled

/** What was answered: the numbers of the options, or a text. */
export type Pick = number[] | string
const plain = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ß/g, 'ss').replace(/[$*_`"'„“”.,;:!?()\-\s]+/g, ' ').trim()
/** null: nothing was answered. A word that is not known is counted as wrong, but the person can say that it was right. */
export function isRight(q: QuizQuestion, a: Pick | undefined): boolean | null {
  if (a === undefined || a.length === 0 || (typeof a === 'string' && !a.trim())) return null
  if (typeof a !== 'string') return JSON.stringify([...a].sort((x, y) => x - y)) === JSON.stringify(q.right)
  if (q.type === 'number') { const got = value(a.replace(/^\s*\w+\s*=/, '')), want = value(q.answer![0]); return got !== null && want !== null && near(got, want) }
  return q.answer!.some(x => plain(x) === plain(a))
}

/** Lets the AI write a quiz for a topic. Uses one request, and none while it is taken. */
export async function makeQuiz(course: CourseRec, topic: Topic, kind: QuizKind, level: Level, count: number, by: 'cloud' | 'device', model?: string): Promise<QuizRec> {
  const [lesson, all] = await Promise.all([db.get('lesson', `${course.id}/${topic.id}`), db.list('quiz', course.id)])
  const old = all.filter(q => q.topicId === topic.id && !q.deleted), chapter = lesson ? onlyWords(lesson.sections.map(s => s.text).join('\n\n').replace(/!\[[^\]]*\]\(fig:[^)]*\)/g, '')) : ''
  const asked = old.flatMap(q => q.questions.map(x => `- ${x.q.replace(/\s+/g, ' ').slice(0, 200)}`)).slice(-50)
  const material = (room: number) => [`Number of questions: ${count}`, `Types: ${KINDS[kind]}`, `Difficulty: ${LEVELS[level].ask}`, ...(course.info ? ['NOTES FROM THE STUDENT ABOUT THE COURSE:', course.info] : []), '', 'WHAT THE TOPIC IS ABOUT:', topic.summary, ...(chapter ? ['', 'THE CHAPTER:', chapter.slice(0, room)] : []), ...(asked.length ? ['', 'QUESTIONS THAT ALREADY EXIST:', ...asked] : [])].join('\n')
  const r = await orCloud(by, async by => by === 'device' ? { ...await askLocalForm(quizText, LOCAL(languageName(answerLang(course))), `Topic: ${topic.title}\n${material(8000)}`, 1400, quizForm(kind, count)), cut: false } : await askHealed({ mode: 'quiz', level, model, lang: course.lang, title: topic.title, context: material(90_000), labels: [] }, []))
  const questions = readQuiz(r.text, r.cut).slice(0, 30)
  if (!questions.length) throw new Error('no questions')
  const n = old.length + 1, rec: QuizRec = { id: `z${newId()}`, courseId: course.id, topicId: topic.id, title: `${QUIZZES[kind]}${n > 1 ? ` (${n})` : ''}`, questions, tries: [], model: String(r.model), at: Date.now(), level }
  await db.put('quiz', rec); syncSoon()
  return rec
}
const LOCAL = (language: string) => `You write quiz questions for a university student about one topic. Write in ${language}. Answer as JSON.
"type" is ONE (one option is right), MANY (several options are right), TRUE (a statement that is true or false), NUMBER (the answer is a number) or WORD (the answer is a word).
"options" has 3 or 4 different answers for ONE and MANY, and is empty for the other types.
"answer" is the letter of the right option for ONE, like B, the letters for MANY, like A, C, and otherwise true or false, a number like 2.5, or a word.
"why" is one sentence that says why. ${SLASHES}

This is the form, with an example about cooking. Never copy its content:
{"questions":[{"type":"ONE","question":"What makes bread rise?","options":["Salt","Yeast","Oil"],"answer":"B","why":"Yeast makes gas."},{"type":"TRUE","question":"Water boils at 50 degrees.","options":[],"answer":"false","why":"It boils at 100 degrees."}]}`

export const saveTry = async (id: string, t: QuizTry) => { await db.update('quiz', id, q => ({ ...q!, tries: [...q!.tries, t].slice(-50) })); syncSoon() }
export const dropQuiz = async (id: string) => { await db.update('quiz', id, q => ({ ...q!, deleted: true })); syncSoon() }

/** A quiz that is being taken. It is kept on the device, so that closing the page loses nothing, and the clock goes on. */
export interface Going { at: number; /** The numbers of the questions, in the order of this try. */ order: number[]; i: number; picks: Record<number, Pick>; /** Said to be right by the person. */ own: number[]; /** Shown after each question, without a clock. */ seen: number[]; limit: number }
const place = (id: string) => `akademiq-quiz-${id}`
export function going(id: string): Going | null { try { const g = JSON.parse(localStorage.getItem(place(id)) ?? 'null') as Going | null; return g && Array.isArray(g.order) ? g : null } catch { return null } }
export function keepGoing(id: string, g: Going | null) { try { if (g) localStorage.setItem(place(id), JSON.stringify(g)); else localStorage.removeItem(place(id)) } catch { /* private mode: then it only lasts as long as the page */ } }
