import { ApiError } from './backend'
import { askHealed, askLocalHealed } from './heal'
import * as db from './db'
import { languageName } from './languages'
import type { By } from './local'
import { orCloud } from './loop'
import { aroundPassage, brokenMaths, findPassage, replacePassage, tidyPassage, type Passage } from './passage'
import { syncSoon } from './sync'
import { followEdit, piecesIn, textsOf } from './translate'
import type { Fix } from '../../worker/prompts'
import type { ChatRec, LessonRec, QuizRec, SectionKind, TermRec, TranslationRec, TypesetRec } from './types'

/*
 * Has the AI write one passage of a saved text anew. Only that passage is replaced, and only once the person has seen
 * the new version. The rest of the text, its translations and everything else in the record stay.
 */

/** Which saved text is on the screen. */
export type Target = { courseId: string; id: string; /** Set if its translation into this language is shown. */ lang?: string; /** Chapter or problem. */ title: string;
  /** The text of an official sheet or a task: its meaning may not change. */ exact?: boolean } & (
  | { kind: 'lesson'; part: SectionKind }
  | { kind: 'card'; card: number; side: 'q' | 'a' }
  | { kind: 'typeset'; part: 'text' | 'solution' }
  | { kind: 'aisolution' }
  | { kind: 'quiz'; q: number; field: 'q' | 'why' | 'option'; opt?: number }
  | { kind: 'chat'; msg: number }
  | { kind: 'term' }
)
export interface Draft { passage: Passage; text: string; model: string; /** Formulas in it that still cannot be shown. */ broken: string[] }

const gone = () => new ApiError('moved', 409)
const storeOf = (t: Target): 'lesson' | 'typeset' => (t.kind === 'typeset' ? 'typeset' : 'lesson')
const partOf = (t: Target) => (r: LessonRec | TypesetRec) =>
  t.kind === 'lesson' ? (r as LessonRec).sections.find(s => s.kind === t.part)?.text ?? ''
  : t.kind === 'card' ? (r as LessonRec).cards[t.card]?.[t.side] ?? ''
  : t.kind === 'typeset' ? (r as TypesetRec)[t.part] ?? ''
  : ''
const quizText = (r: QuizRec, t: Extract<Target, { kind: 'quiz' }>) => { const q = r.questions[t.q]; return !q ? '' : t.field === 'option' ? q.options?.[t.opt ?? -1] ?? '' : q[t.field] ?? '' }
const translationOf = (t: Target) => `${t.courseId}/${t.lang}/${storeOf(t)}/${t.id}`

/** The text as it is saved now. */
export async function sourceOf(t: Target): Promise<string> {
  if (t.kind === 'aisolution') return (await db.get('aisolution', t.id))?.text ?? ''
  if (t.kind === 'term') return (await db.get('term', t.id))?.text ?? ''
  if (t.kind === 'chat') return (await db.get('chat', t.id))?.messages[t.msg]?.text ?? ''
  if (t.kind === 'quiz') { const r = await db.get('quiz', t.id); return r ? quizText(r, t) : '' }
  const rec = await db.get(storeOf(t), t.id)
  if (!rec) return ''
  return t.lang ? piecesIn(rec, (await db.get('translation', translationOf(t)))?.texts ?? [], partOf(t)).text : partOf(t)(rec)
}
/** Where the selection stands in the saved text. Throws "moved" if it is not there. */
export async function locatePassage(t: Target, selected: string, before: number): Promise<Passage> {
  const p = findPassage(await sourceOf(t), selected, before)
  if (!p) throw gone()
  return p
}

/** Asks for a new version of the passage. Nothing is saved yet. */
export const reworkPassage = (t: Target, p: Passage, fix: Fix, wish: string, by: By, /** A version that the person did not like. */ last?: string, model?: string): Promise<Draft> => orCloud(by, by => reworkBy(t, p, fix, wish, by, last, model))
async function reworkBy(t: Target, p: Passage, fix: Fix, wish: string, by: By, last?: string, picked?: string): Promise<Draft> {
  const course = await db.get('course', t.courseId), source = await sourceOf(t)
  if (!source.startsWith(p.text, p.start)) throw gone()
  const lang = t.lang || course?.lang || 'en', wrong = brokenMaths(p.text)
  const errors = wrong.length ? `\n\nWHAT THE FORMULA PROGRAM SAYS ABOUT THE PASSAGE:\n${wrong.map(w => `- ${w}`).join('\n')}` : ''
  let answer: string, model: string
  if (by === 'device') {
    const HOW: Record<Fix, string> = { latex: 'Repair its LaTeX and Markdown. Change no words.', clarify: 'Make it clearer and easier to follow. Keep its meaning.', again: 'Write it anew with the same content. Correct mistakes.', own: `Change it like this: ${wish.slice(0, 500)}` }
    const r = await askLocalHealed(`You rewrite one passage of a university course. ${HOW[fix]} Write formulas in LaTeX between $ signs. Keep the language of the passage. Answer only with the new passage, without a comment.${t.exact ? ' It is part of a problem: never change the task, numbers or results.' : ''}`, `${aroundPassage(source, p, 500, 200)}${errors}`, Math.min(1200, Math.round(p.text.length / 2) + 300), undefined, 0, { whole: true })
    ;({ text: answer, model } = r)
  } else {
    const r = await askHealed({ mode: 'rework', model: picked, fix, lang, title: t.title.slice(0, 300), exact: t.exact || undefined, question: wish.trim().slice(0, 1000) || undefined, labels: [], context: [`COURSE: ${course?.title ?? ''}`, '', aroundPassage(source, p)].join('\n') + errors + (last ? `\n\nEARLIER ATTEMPT, which did not help:\n${last.slice(0, 4000)}` : '') }, [])
    // Half a passage would lose the other half.
    if (r.cut) throw new ApiError('unusable', 502)
    answer = String(r.text); model = String(r.model)
  }
  const text = tidyPassage(answer, source, p)
  if (text === null) throw new ApiError('unusable', 502)
  return { passage: p, text, model, broken: brokenMaths(text) }
}

type Saved = LessonRec | TypesetRec
function withPart(t: Target, r: Saved, text: string): Saved {
  // `at` of a lesson says which text a waiting rewrite or draft belongs to. It is still that text, so it stays.
  if (t.kind === 'lesson') return { ...(r as LessonRec), sections: (r as LessonRec).sections.map(s => (s.kind === t.part ? { ...s, text } : s)) }
  if (t.kind === 'card') return { ...(r as LessonRec), cards: (r as LessonRec).cards.map((c, i) => (i === t.card ? { ...c, [t.side]: text } : c)) }
  if (t.kind === 'typeset') return { ...(r as TypesetRec), at: Date.now(), [t.part]: text }
  return r
}

/** Puts the new version into the saved text. Gives back a way to undo it. */
export async function applyDraft(t: Target, d: Pick<Draft, 'passage' | 'text'>): Promise<() => Promise<void>> {
  const { passage: p, text: by } = d
  const back = () => ({ passage: { start: p.start, end: p.start + by.length, text: by }, text: p.text })
  if (t.lang && (t.kind === 'lesson' || t.kind === 'card' || t.kind === 'typeset')) await editTranslation(t, p, by)
  else if (t.kind === 'aisolution' || t.kind === 'term') {
    let ok = false
    if (!(await db.get(t.kind, t.id))) throw gone()
    await db.update(t.kind, t.id, r => { const text = replacePassage((r as { text: string }).text, p, by); ok = text !== null; return ok ? { ...r!, text: text!, at: Date.now() } as never : r! })
    if (!ok) throw gone()
  } else if (t.kind === 'chat') {
    let ok = false
    if (!(await db.get('chat', t.id))) throw gone()
    await db.update('chat', t.id, r => {
      const m = (r as ChatRec).messages[t.msg], text = m ? replacePassage(m.text, p, by) : null
      ok = text !== null
      return ok ? { ...r!, messages: (r as ChatRec).messages.map((x, i) => (i === t.msg ? { ...x, text: text! } : x)), at: Date.now() } : r!
    })
    if (!ok) throw gone()
  } else if (t.kind === 'quiz') {
    let ok = false
    if (!(await db.get('quiz', t.id))) throw gone()
    await db.update('quiz', t.id, r => {
      const cur = quizText(r as QuizRec, t), text = cur ? replacePassage(cur, p, by) : null
      ok = text !== null
      if (!ok) return r!
      const questions = (r as QuizRec).questions.map((q, i) => i !== t.q ? q : t.field === 'option' ? { ...q, options: q.options!.map((o, k) => (k === t.opt ? text! : o)) } : { ...q, [t.field]: text! })
      return { ...r!, questions, at: Date.now() }
    })
    if (!ok) throw gone()
  } else {
    const kind = storeOf(t)
    if (!(await db.get(kind, t.id))) throw gone()
    let was: Saved | null = null, now: Saved | null = null
    await db.update(kind, t.id, r => { const text = replacePassage(partOf(t)(r as Saved), p, by); if (text === null) return r!; was = r as Saved; now = withPart(t, was, text); return now as never })
    if (!was || !now) throw gone()
    const kept = await keepTranslations(t, was, now)
    syncSoon()
    return async () => { await applyDraft(t, back()); for (const o of kept) if ((await db.get('translation', o.now.id))?.sig === textsOf(was!).sig) await db.update('translation', o.now.id, () => ({ ...o.was, at: Date.now() })) }
  }
  syncSoon()
  return async () => { await applyDraft(t, back()) }
}

/** Translations belong to one exact original. They follow the change, so that only the changed paragraph is affected. */
async function keepTranslations(t: Target, was: Saved, now: Saved): Promise<{ was: TranslationRec; now: TranslationRec }[]> {
  const old = textsOf(was), next = textsOf(now), what = `${storeOf(t)}/${t.id}`
  if (old.sig === next.sig) return []
  const list = (await db.list('translation', t.courseId)).filter(x => x.what === what && x.sig === old.sig).map(x => ({ was: x, now: { ...x, texts: followEdit(x.texts, old.texts, next.texts), sig: next.sig, at: Date.now() } }))
  if (list.length) await db.put('translation', ...list.map(x => x.now))
  return list
}
async function editTranslation(t: Target, p: Passage, by: string) {
  const id = translationOf(t), rec = await db.get(storeOf(t), t.id), tr = await db.get('translation', id)
  if (!rec || !tr || tr.sig !== textsOf(rec).sig) throw gone()
  const view = piecesIn(rec, tr.texts, partOf(t)), next = replacePassage(view.text, p, by)
  // Found again in the text as it is now, which another device may have changed.
  const start = next === null ? -1 : view.text.startsWith(p.text, p.start) ? p.start : view.text.indexOf(p.text), end = start + p.text.length
  const piece = start < 0 ? undefined : view.pieces.find(x => x.start <= start && x.end >= end)
  if (start < 0) throw gone()
  // A translation is kept paragraph by paragraph.
  if (!piece) throw new ApiError('oneparagraph', 400)
  const text = view.text.slice(piece.start, start) + by + view.text.slice(end, piece.end)
  await db.update('translation', id, o => ({ ...o!, texts: textsOf(rec).texts.map((_, i) => (i === piece.i ? text : o!.texts[i] ?? null)), at: Date.now() }))
}
