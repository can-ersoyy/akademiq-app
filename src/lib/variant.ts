import { newId } from '../pen/ink'
import { asText, officialShots, shots } from './check'
import { isPractice, PRACTICE, pretty, problemsOf, regionOf, type Problem } from './course'
import * as db from './db'
import { askHealed, askLocalForm } from './heal'
import { languageName } from './languages'
import type { By } from './local'
import { orCloud } from './loop'
import { readPractice, type PracticeProblem } from './parse'
import { PROBLEM_RULES, problemForm, problemsText } from './practice'
import { syncSoon } from './sync'
import { answerLang } from './translate'
import { LEVELS } from './level'
import type { CourseRec, FileRec, Level } from './types'
import { problemText } from './writer'

/*
 * The same exercise once more with other numbers, so that somebody who has seen the solution can still solve this type
 * of problem alone. All variants of one exercise are kept together, as practice problems with solutions.
 */

/** numbers: only the values change. setup: the situation or what is asked changes a little too. */
export type Twist = 'numbers' | 'setup'

/** The exercise that a problem is a variant of. A variant of a variant belongs to the first one. */
export const originOf = (p: Problem) => p.file.variantOf ?? p.key
/** The file with the variants of an exercise. */
export const variantsFile = (files: FileRec[], origin: string) => files.find(f => f.variantOf === origin && !f.deleted)
/** A sheet with separate problems is too much for one variant. */
export const canVary = (p: Problem) => p.index >= 0 || !p.file.markers.some(m => !m.skip)

const flat = (s: string) => s.replace(/\s+/g, ' ').trim()

/** Lets an AI write one more exercise of the same type, with its solution. Uses one request. Returns the new problem. Other numbers alone make nothing harder, so a `level` only counts if the setup changes too. Without one it stays as hard as the original. */
export const writeVariant = (course: CourseRec, p: Problem, solution: FileRec | null, twist: Twist, by: By = 'cloud', model?: string, level?: Level): Promise<Problem> => orCloud(by, by => variantBy(course, p, solution, twist, by, model, twist === 'setup' ? level : undefined))
async function variantBy(course: CourseRec, p: Problem, solution: FileRec | null, twist: Twist, by: By, model?: string, level?: Level): Promise<Problem> {
  const origin = originOf(p), had = variantsFile(await db.list('file', course.id), origin)
  const texts = had ? (await Promise.all(problemsOf(had).map(v => db.get('typeset', v.key)))).flatMap(t => (t ? [flat(t.text)] : [])) : []
  const own = await db.get('typeset', p.key), before = texts.slice(-6).map(t => `- ${t.slice(0, 400)}`)
  let made: PracticeProblem[], wrote: string
  if (by === 'device') {
    const r = await askLocalForm(problemsText,
      `You write a new version of an exercise for a university student, to practise the same method again. ${twist === 'numbers' ? 'Keep the situation and the questions. Change all numbers.' : 'Change the numbers, and change the situation a little.'}${level ? ` The new version is ${LEVELS[level].ask}.` : ''} Choose numbers that work out well. Answer in ${languageName(answerLang(course))}. Answer as JSON with 1 problem. ${PROBLEM_RULES}`,
      `The exercise:\n${await problemText(p)}${before.length ? `\n\nVersions that already exist, use other numbers:\n${before.slice(-2).join('\n')}` : ''}`, 1100, problemForm(1))
    made = readPractice(r.text, false); wrote = r.model
  } else {
    const written = await asText(p, solution), problem = written?.textual ? [] : await shots(await regionOf(p.file, p.index), 6), solved = await officialShots(p, solution)
    // Without an official solution, the one that AI wrote at least shows the method.
    const ai = !isPractice(p.file) && !solution ? (await db.get('aisolution', p.key))?.text : undefined
    const context = [p.file.category === 'exercise' && !written && p.file.intro, written?.context, ai && `SOLUTION WRITTEN BY AI, it can be wrong:\n${ai.slice(0, 12_000)}`, before.length > 0 && `VERSIONS THAT ALREADY EXIST:\n${before.join('\n')}`].filter(Boolean).join('\n\n')
    const r = await askHealed({ mode: 'practice', base: 'variant', twist, level, model, lang: course.lang, title: `${p.marker.label} ${p.marker.title}`.trim() || pretty(p.file.name), points: p.marker.points, context: context || undefined, labels: [...problem.map(() => 'PROBLEM STATEMENT'), ...solved.labels] }, [...problem, ...solved.images])
    made = readPractice(String(r.text), !!r.cut); wrote = String(r.model)
  }
  const one = made[0]
  // A copy of what is already there would help nobody.
  if (!one || [own?.text ?? '', ...texts].some(t => t && flat(t) === flat(one.text))) throw new Error('no variant')
  return keep(course, p, origin, one, wrote, level ?? p.marker.level)
}

async function keep(course: CourseRec, p: Problem, origin: string, made: PracticeProblem, model: string, level?: Level): Promise<Problem> {
  // Looked up again, because writing took a while.
  const [files, plan] = await Promise.all([db.list('file', course.id), db.get('plan', course.id)]), had = variantsFile(files, origin)
  const topicId = plan?.topics.find(t => t.problems.includes(origin))?.id ?? p.file.topicId
  const id = had?.id ?? `v${newId()}`, marker = newId()
  await db.put('typeset', { id: `${id}/${marker}`, courseId: course.id, sha: `practice-${id}`, solutionSha: 'ai', text: made.text, solution: made.solution, result: made.result, images: [], doubt: false, model, at: Date.now() })
  const fresh: FileRec = {
    id, courseId: course.id, path: `practice/${id}`, name: `Similar to ${pretty(p.file.name)}${p.marker.label || p.marker.title ? `, ${`${p.marker.label} ${p.index < 0 ? '' : p.marker.title}`.trim()}` : ''}`.replace(/, $/, ''), folder: course.lang === 'de' ? 'Übungen von AI' : 'AI practice', order: 1e6 + files.length, sha: `practice-${id}`, size: 0, mime: PRACTICE,
    category: 'exercise', forId: null, sortedByHand: true, variantOf: origin, ...(topicId ? { topicId } : {}), bands: [], markers: [],
  }
  await db.update('file', id, f => { const old = f ?? fresh, n = `${old.markers.length + 1}`; return { ...old, markers: [...old.markers, { id: marker, label: n, title: made.title || p.marker.title, points: p.marker.points ?? made.points, page: 1, y: 0, ...(level ? { level } : {}) }] } })
  syncSoon()
  return problemsOf((await db.get('file', id))!).find(x => x.marker.id === marker)!
}
