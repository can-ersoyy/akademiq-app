import { backend } from './backend'
import { askHealed, askLocalHealed } from './heal'
import * as db from './db'
import { askLocal, type By } from './local'
import { orCloud } from './loop'
import { newId } from '../pen/ink'
import { syncSoon } from './sync'
import { languageName } from './languages'
import { answerLang } from './translate'
import { block, FORMS, HOW, type Kind } from './drawing'
import { isBox } from './boxes'
import { BLOCK, cleanVisuals } from './visuals'
import type { TermRec } from './types'

/** A piece of text that the person selected. */
export interface Picked { place: string; start: number; quote: string; /** The same with formulas as LaTeX. */ term: string; around: string }
export interface Where { courseId: string; /** Chapter or problem. */ title: string; /** The text belongs to a problem, so nothing may be given away. */ problem?: boolean }

export const MOST = 400
const plain = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim()

/** Widens a selection to whole words. */
export function wholeWords(text: string, start: number, end: number): [number, number] {
  const word = /[\p{L}\p{M}\p{N}_]/u
  while (start < end && /\s/.test(text[start])) start++
  while (end > start && /\s/.test(text[end - 1])) end--
  if (start >= end) return [start, start]
  if (word.test(text[start])) while (start > 0 && word.test(text[start - 1])) start--
  if (word.test(text[end - 1])) while (end < text.length && word.test(text[end])) end++
  return [start, end]
}
/** Finds a saved term again, also after the text around it changed. -1: it is gone. */
export function locate(text: string, t: { start: number; quote: string }): number {
  if (text.startsWith(t.quote, t.start)) return t.start
  let best = -1
  for (let i = text.indexOf(t.quote); i >= 0; i = text.indexOf(t.quote, i + 1)) if (best < 0 || Math.abs(i - t.start) < Math.abs(best - t.start)) best = i
  return best
}

/** Texts in another language have their own places, like "c1/t1/idea@de#0". */
const langOf = (place: string) => /@([a-z]{2})#\d+$/.exec(place)?.[1] ?? ''
export const knownTerm = async (courseId: string, term: string, place: string) => (await db.list('term', courseId)).find(t => !t.simpler && plain(t.term) === plain(term) && langOf(t.place) === langOf(place))
/** Explains a term and keeps the explanation. A term that this course already explained costs no request. */
export const explain = (p: Picked, w: Where, by: By, again?: TermRec, model?: string): Promise<TermRec> => orCloud(by, by => explainBy(p, w, by, again, model))
async function explainBy(p: Picked, w: Where, by: By, again?: TermRec, picked?: string): Promise<TermRec> {
  const course = await db.get('course', w.courseId), known = again ? undefined : await knownTerm(w.courseId, p.term, p.place)
  let text = known?.text ?? '', model = known?.model ?? ''
  const near = known || by === 'cloud' ? null : await askLocalHealed(`You explain terms to a university student. Answer in ${languageName(answerLang(course))} with 2 to 4 short sentences in simple words: what it is, and why it matters here. Write formulas in LaTeX between $ signs. No heading, no introduction.${w.problem ? ' The text is a problem that the student must solve alone: explain only the words, never how to solve it.' : ''}`, `Course: ${course?.title ?? ''}\n${w.problem ? 'Problem' : 'Chapter'}: ${w.title}\nText: ${p.around.slice(0, 1200)}\n\nExplain: ${p.term}`)
  if (near) ({ text, model } = near)
  if (!known && !near) {
    const r = await askHealed({ mode: 'explain', model: picked, lang: answerLang(course), title: p.term.slice(0, 300), problem: w.problem || undefined, labels: [], context: [`COURSE: ${course?.title ?? ''}`, `${w.problem ? 'PROBLEM' : 'CHAPTER'}: ${w.title}`, `SELECTED: ${p.term}`, `TEXT AROUND IT: ${p.around}`, ...(again ? ['', `EARLIER EXPLANATION, which did not help enough: ${again.text.replace(BLOCK, '').trim()}`] : [])].join('\n') }, [])
    text = [String(r.text).trim(), ...(again?.text.match(BLOCK) ?? [])].join('\n\n'); model = String(r.model)
  }
  const rec: TermRec = { id: again?.id ?? newId(), courseId: w.courseId, place: p.place, start: p.start, quote: p.quote, term: p.term, around: p.around, text, model, at: Date.now() }
  await db.put('term', rec)
  syncSoon()
  return rec
}
/** Adds a drawing to an explained term, in place of an earlier one. */
export const drawTerm = (t: TermRec, w: Where, kind: Kind, by: By, model?: string): Promise<void> => orCloud(by, by => drawBy(t, w, kind, by, model))
async function drawBy(t: TermRec, w: Where, kind: Kind, by: By, model?: string): Promise<void> {
  const course = await db.get('course', t.courseId), words = t.text.replace(BLOCK, '').trim(), lang = answerLang(course)
  let drawn: string | null
  if (by === 'device') {
    const r = await askLocal(`${HOW[kind]}${lang === 'en' ? '' : `\nWrite title and labels in ${languageName(lang)}.`}`, `Task: ${kind === 'plot' ? 'A plot of' : 'A diagram of'} "${t.term}". ${words.slice(0, 700)}`, 450, FORMS[kind])
    drawn = block(kind, r.text)
  } else {
    const r = await backend.ai({ mode: 'draw', model, lang, title: t.term.slice(0, 300), kind, labels: [], context: [`COURSE: ${course?.title ?? ''}`, `CHAPTER: ${w.title}`, `SELECTED: ${t.term}`, `EXPLANATION: ${words}`, `TEXT AROUND IT: ${t.around}`].join('\n') }, [])
    drawn = [...cleanVisuals(String(r.text)).matchAll(BLOCK)].find(m => !isBox(m[1]))?.[0].trim() ?? null
  }
  if (!drawn) throw new Error('nodrawing')
  await db.update('term', t.id, old => ({ ...(old ?? t), text: `${words}\n\n${drawn}`, at: Date.now() }))
  syncSoon()
}
export async function forget(id: string) { await db.remove('term', id); syncSoon() }
