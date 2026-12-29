import { askHealed, askLocalHealed } from './heal'
import * as db from './db'
import type { By } from './local'
import { orCloud } from './loop'
import { newId } from '../pen/ink'
import { syncSoon } from './sync'
import { languageName } from './languages'
import { answerLang } from './translate'
import type { Picked, Where } from './terms'
import type { TermRec } from './types'

/** A selection this long is still one passage. Longer ones are too much for one answer. */
export const PASSAGE = 2000

/** The easier wording that this course already keeps for exactly this passage. */
export async function knownSimpler(courseId: string, p: Picked): Promise<TermRec | undefined> {
  return (await db.list('term', courseId)).find(t => t.simpler && t.place === p.place && t.start === p.start)
}

/** Rewrites a passage in easier words and keeps it with the passage, underlined like a term. */
export const simplify = (p: Picked, w: Where, by: By, again?: TermRec, model?: string): Promise<TermRec> => orCloud(by, by => simplifyBy(p, w, by, again, model))
async function simplifyBy(p: Picked, w: Where, by: By, again?: TermRec, picked?: string): Promise<TermRec> {
  const course = await db.get('course', w.courseId), known = again ? undefined : await knownSimpler(w.courseId, p)
  let text = known?.text ?? '', model = known?.model ?? ''
  const lang = answerLang(course)
  const near = known || by === 'cloud' ? null : await askLocalHealed(
    `You rewrite one passage of a university course in easier words for a student. Say exactly the same, but in simple words and short sentences. Keep every formula in LaTeX between $ signs. Write only the easier passage, without introduction. Answer in ${languageName(lang)}.${w.problem ? ' The passage belongs to a problem that the student still has to solve: change the words, never the task, and give nothing of the solution away.' : ''}`,
    `Passage: ${p.term}`, 700, undefined, 20, { whole: true })
  if (near) ({ text, model } = near)
  if (!known && !near) {
    const r = await askHealed({ mode: 'simplify', model: picked, lang, title: w.title.slice(0, 300), problem: w.problem || undefined, labels: [], context: [`COURSE: ${course?.title ?? ''}`, `${w.problem ? 'PROBLEM' : 'CHAPTER'}: ${w.title}`, `PASSAGE: ${p.term}`].join('\n') }, [])
    text = String(r.text).trim(); model = String(r.model)
  }
  const rec: TermRec = { id: again?.id ?? newId(), courseId: w.courseId, place: p.place, start: p.start, quote: p.quote, term: p.term, around: p.around, text, model, at: Date.now(), simpler: true }
  await db.put('term', rec)
  syncSoon()
  return rec
}
export async function forgetSimpler(id: string) { await db.remove('term', id); syncSoon() }
