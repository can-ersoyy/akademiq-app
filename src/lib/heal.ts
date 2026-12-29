import { backend } from './backend'
import * as db from './db'
import { askLocal } from './local'
import { ownFor, PASTE } from './own'
import { coverage } from './parse'
import { brokenMaths, mathsIn } from './passage'
import { syncSoon } from './sync'
import type { CourseRec } from './types'
import type { Ask } from '../../worker/prompts'

/*
 * Formulas that the AI wrote wrongly are repaired before anyone sees them. Every answer is checked by KaTeX, the program
 * that also draws the formulas. What it cannot read goes back to the AI together with its error messages, paragraph by
 * paragraph, up to three times. Whatever happens on the way, the answer itself is never lost.
 */
export const TRIES = 3
/** More than this is no slip any more, and would make a request of its own size. */
const MOST = 40

export interface Wrong { text: string; errors: string[] }
interface Part extends Wrong { start: number; end: number }

const HEAD = /^[^\w\n]*={2,}[ \t]*(.*?)[ \t]*={2,}[^\w\n]*$/, FENCE = /^[ \t]*(?:```|~~~)[ \t]*(\w*)/
/** Boxes with text inside. Everything else between fences is code or the data of a drawing. */
const PROSE = /^(?:tip|trick|proof|example|deep|markdown|md)$/

/** Pieces of prose between headings of the answer, fences and code. A formula cannot reach from one into the next. */
function slabs(text: string): [number, number][] {
  const out: [number, number][] = []
  let from = 0, at = 0, code = false, fence = false
  const close = (end: number) => { if (!code && end > from && text.slice(from, end).trim()) out.push([from, end]) }
  for (const line of text.split('\n')) {
    const f = FENCE.exec(line), h = fence ? null : HEAD.exec(line)
    if (f || h) {
      close(at)
      if (h) code = h[1] === 'CODE'
      else { fence = !fence; code = fence && !PROSE.test(f![1]) }
      from = at + line.length + 1
    }
    at += line.length + 1
  }
  close(Math.min(at, text.length))
  return out
}

/** The paragraphs whose formulas cannot be shown, with what KaTeX says about them. */
export function wrongParts(text: string): Part[] {
  return slabs(text).flatMap(([a, b]) => {
    const slab = text.slice(a, b)
    if (!brokenMaths(slab).length) return []
    // A displayed formula can have empty lines inside, and one that was never closed runs into the next paragraph.
    const maths = mathsIn(slab), cuts = [...slab.matchAll(/\n[ \t]*\n\s*/g)].filter(m => !maths.some(([s, e]) => m.index >= s && m.index < e))
    const parts: Part[] = []
    let from = 0
    for (const [end, next] of [...cuts.map(m => [m.index, m.index + m[0].length]), [slab.length, slab.length]]) {
      const raw = slab.slice(from, end), body = raw.trim(), start = a + from + raw.indexOf(body), errors = body ? brokenMaths(body) : []
      if (errors.length) parts.push({ start, end: start + body.length, text: body, errors })
      from = next
    }
    return parts
  })
}

/** What gives an answer its form: names at the start of lines, figures and links. */
const frame = (s: string) => JSON.stringify([[...s.matchAll(/^\W*?([A-Z]+)[ \t]*[:)|]/gm)].map(m => m[1]), s.match(/\]\([^)\n]*\)/g) ?? []])
/** The answer to one paragraph, if it still is that paragraph. */
function tidy(answer: string | undefined, was: string): string | null {
  const t = (answer ?? '').replace(/\r/g, '').replace(/^\s*<think>[\s\S]*?<\/think>/, '').trim().replace(/^```(?:markdown|md|latex|tex|text)?[ \t]*\n([\s\S]*?)\n```$/, '$1').trim()
  if (!t || t.length > was.length * 2 + 200 || t.length * 3 < was.length || t.split('\n').some(l => HEAD.test(l) || FENCE.test(l))) return null
  return frame(t) === frame(was) && coverage(was, t) >= 0.7 ? t : null
}

/**
 * Checks some texts and has their broken formulas repaired. `send` gets the broken paragraphs with their errors and returns
 * the new ones in the same order. A paragraph that comes back broken is sent again with its new errors. If the AI cannot
 * be reached, the texts stay as they are by then.
 */
export async function healTexts(texts: string[], send: (wrong: Wrong[]) => Promise<(string | undefined)[]>, tries = TRIES): Promise<string[]> {
  const parts = texts.map(wrongParts), all = parts.flat()
  if (!all.length || all.length > MOST) return texts
  for (let n = 0, open = all; n < tries && open.length; n++, open = open.filter(p => p.errors.length)) {
    let got: (string | undefined)[]
    try { got = await send(open.map(({ text, errors }) => ({ text, errors }))) } catch (e) { console.warn('akademiq latex', e); break }
    open.forEach((p, i) => {
      const t = tidy(got[i], p.text), errors = t === null ? [] : brokenMaths(t)
      // Never worse than before.
      if (t !== null && errors.length <= p.errors.length) { p.text = t; p.errors = errors }
    })
  }
  return texts.map((t, i) => parts[i].reduceRight((s, p) => s.slice(0, p.start) + p.text + s.slice(p.end), t))
}

/** The paragraphs with their numbers, as the AI gets them. */
export const wrongList = (wrong: Wrong[]) => wrong.map((w, i) => `=== ${i + 1} ===\nERRORS:\n${w.errors.map(e => `- ${e}`).join('\n')}\nTEXT:\n${w.text}`).join('\n')
/** Reads them again. The last one of an answer that broke off is left out. */
export function readRepairs(answer: string, count: number, cut: boolean): (string | undefined)[] {
  const parts = answer.replace(/\r/g, '').split(/^[^\w\n]*={2,}[ \t]*(\d+|END)[ \t]*={2,}[^\w\n]*$/m), out: (string | undefined)[] = Array.from({ length: count }), whole = !cut || parts.includes('END')
  for (let i = 1; i < parts.length; i += 2) { const n = Number(parts[i]); if (n >= 1 && n <= count && (whole || i < parts.length - 2)) out[n - 1] = parts[i + 1].trim().replace(/^TEXT:[ \t]*\n/, '') }
  // Some models leave the only number out.
  return count === 1 && parts.length === 1 && !cut ? [answer.trim()] : out
}

/** The repair is done by whoever wrote the answer: what stays on the own computer or goes to an own key still does. */
const byCloud = (ask: Ask) => async (wrong: Wrong[]) => {
  const own = ownFor(ask.mode, ask.model)
  const r = await backend.ai({ mode: 'repair', lang: ask.lang, title: ask.title.slice(0, 300), labels: [], context: wrongList(wrong), ...(own && own !== PASTE ? { model: `own:${own}` } : {}) } satisfies Ask, [])
  return readRepairs(String(r.text ?? ''), wrong.length, !!r.cut)
}
type Checked = { summary?: unknown; good?: unknown; wrong?: unknown }
/** Asks the cloud like `backend.ai`, and repairs the formulas of the answer. For everything whose answer is shown as text. */
export async function askHealed(ask: object, images: string[]): Promise<any> {
  const a = ask as Ask, r = await backend.ai(ask, images)
  if (a.model === PASTE || ownFor(a.mode, a.model) === PASTE) return r
  if (typeof r?.text === 'string') {
    // The end of an answer that broke off is half a formula by nature. Whoever reads it deals with that.
    const end = r.cut ? Math.max(0, r.text.lastIndexOf('\n\n')) : r.text.length
    return { ...r, text: (await healTexts([r.text.slice(0, end)], byCloud(a)))[0] + r.text.slice(end) }
  }
  if (a.mode !== 'check' || !r) return r
  // The feedback to handwriting comes in single fields.
  const { summary, good, wrong } = r as Checked, G = (Array.isArray(good) ? good : []) as string[], W = (Array.isArray(wrong) ? wrong : []) as { what: string; fix: string }[]
  const [s, ...rest] = await healTexts([summary, ...G, ...W.flatMap(w => [w.what, w.fix])].map(x => String(x ?? '')), byCloud(a)), fixes = rest.slice(G.length)
  return { ...r, summary: s, good: rest.slice(0, G.length), wrong: W.map((w, i) => ({ ...w, what: fixes[2 * i], fix: fixes[2 * i + 1] })) }
}

/** The AI on this device repairs its own formulas, one paragraph at a time. If it gets stuck there, the text stays as it is. */
async function healLocal<T extends { text: string }>(r: T): Promise<T> {
  const [text] = await healTexts([r.text], async wrong => {
    const out: (string | undefined)[] = []
    for (const w of wrong) out.push((await askLocal('You repair broken LaTeX. Answer only with the repaired text, without a comment. Change no words. Every formula stands between $ signs, and every bracket is closed.', `Errors:\n${w.errors.map(e => `- ${e}`).join('\n')}\n\nText:\n${w.text}`, Math.min(1200, Math.round(w.text.length / 2) + 150), undefined, 0, { quiet: true, whole: true })).text)
    return out
  })
  return { ...r, text }
}
/** Asks the AI on this device like `askLocal`, and lets it repair its own formulas. */
export async function askLocalHealed(...ask: Parameters<typeof askLocal>): ReturnType<typeof askLocal> { return healLocal(await askLocal(...ask)) }
/** The same for an answer in a form. `read` makes a text of it, and only that text has formulas to repair. */
export async function askLocalForm(read: (answer: string) => string, ...ask: Parameters<typeof askLocal>): ReturnType<typeof askLocal> { const r = await askLocal(...ask); return healLocal({ ...r, text: read(r.text) }) }

export interface CourseHealProgress { done: number; total: number; fixed: number; remaining: number }
export interface CourseHealResult { found: number; fixed: number; remaining: number; updated: number }

const COURSE_BATCH = 15

/**
 * Scans all saved texts of a course programmatically with KaTeX, sends only broken paragraphs and their errors to the AI
 * in batches, and saves every improved record back to the database.
 */
export async function healCourse(
  course: CourseRec,
  onProgress?: (p: CourseHealProgress) => void,
  send?: (wrong: Wrong[]) => Promise<(string | undefined)[]>,
): Promise<CourseHealResult> {
  const [lessons, typesets, aisols, quizzes, terms, chats, hints, translations] = await Promise.all([
    db.list('lesson', course.id),
    db.list('typeset', course.id),
    db.list('aisolution', course.id),
    db.list('quiz', course.id),
    db.list('term', course.id),
    db.list('chat', course.id),
    db.list('hint', course.id),
    db.list('translation', course.id),
  ])

  interface Slot { text: string; count: number; apply: (next: string) => void; save: () => Promise<void> }
  const slots: Slot[] = []
  const add = (text: string, apply: (next: string) => void, save: () => Promise<void>) => {
    const count = wrongParts(text).length
    if (count > 0) slots.push({ text, count, apply, save })
  }

  for (const r of lessons) {
    const save = () => db.put('lesson', r)
    r.sections.forEach((s, i) => add(s.text, next => { r.sections[i] = { ...r.sections[i], text: next } }, save))
    r.cards.forEach((c, i) => {
      add(c.q, next => { r.cards[i] = { ...r.cards[i], q: next } }, save)
      add(c.a, next => { r.cards[i] = { ...r.cards[i], a: next } }, save)
    })
  }
  for (const r of typesets) {
    const save = () => db.put('typeset', { ...r, at: Date.now() })
    add(r.text, next => { r.text = next }, save)
    add(r.solution, next => { r.solution = next }, save)
  }
  for (const r of aisols) {
    const save = () => db.put('aisolution', { ...r, at: Date.now() })
    add(r.text, next => { r.text = next }, save)
  }
  for (const r of quizzes) {
    if (r.deleted) continue
    const save = () => db.put('quiz', { ...r, at: Date.now() })
    r.questions.forEach((q, i) => {
      add(q.q, next => { r.questions[i] = { ...r.questions[i], q: next } }, save)
      add(q.why, next => { r.questions[i] = { ...r.questions[i], why: next } }, save)
      q.options?.forEach((o, j) => add(o, next => {
        const opts = [...(r.questions[i].options ?? [])]
        opts[j] = next
        r.questions[i] = { ...r.questions[i], options: opts }
      }, save))
    })
  }
  for (const r of terms) {
    const save = () => db.put('term', { ...r, at: Date.now() })
    add(r.text, next => { r.text = next }, save)
  }
  for (const r of chats) {
    if (r.deleted) continue
    const save = () => db.put('chat', { ...r, at: Date.now() })
    r.messages.forEach((m, i) => {
      if (m.role === 'ai') add(m.text, next => { r.messages[i] = { ...r.messages[i], text: next } }, save)
    })
  }
  for (const r of hints) {
    const save = () => db.put('hint', r)
    r.list.forEach((h, i) => add(h.text, next => { r.list[i] = { ...r.list[i], text: next } }, save))
  }
  for (const r of translations) {
    const save = () => db.put('translation', { ...r, at: Date.now() })
    r.texts.forEach((t, i) => { if (t !== null) add(t, next => { r.texts[i] = next }, save) })
  }

  const total = slots.reduce((n, s) => n + s.count, 0)
  if (!total) return { found: 0, fixed: 0, remaining: 0, updated: 0 }

  const repair: (wrong: Wrong[]) => Promise<(string | undefined)[]> = send ?? (course.by === 'device'
    ? async wrong => {
      const out: (string | undefined)[] = []
      for (const w of wrong) out.push((await askLocal('You repair broken LaTeX. Answer only with the repaired text, without a comment. Change no words. Every formula stands between $ signs, and every bracket is closed.', `Errors:\n${w.errors.map(e => `- ${e}`).join('\n')}\n\nText:\n${w.text}`, Math.min(1200, Math.round(w.text.length / 2) + 150), undefined, 0, { quiet: true, whole: true })).text)
      return out
    }
    : byCloud({ mode: 'repair', lang: course.lang, title: course.title, labels: [] }))

  const batches: Slot[][] = []
  let batch: Slot[] = [], batchCount = 0
  for (const s of slots) {
    if (batch.length && batchCount + s.count > COURSE_BATCH) { batches.push(batch); batch = []; batchCount = 0 }
    batch.push(s); batchCount += s.count
  }
  if (batch.length) batches.push(batch)

  let done = 0, fixed = 0, remaining = 0
  const saved = new Set<() => Promise<void>>()
  onProgress?.({ done: 0, total, fixed: 0, remaining: 0 })

  for (const group of batches) {
    const healed = await healTexts(group.map(s => s.text), repair)
    const dirty = new Set<() => Promise<void>>()
    group.forEach((s, i) => {
      const next = healed[i]
      if (next !== s.text) { s.apply(next); dirty.add(s.save) }
      const left = wrongParts(next).length
      fixed += Math.max(0, s.count - left)
      remaining += left
      done += s.count
    })
    for (const save of dirty) { await save(); saved.add(save) }
    if (dirty.size) syncSoon()
    onProgress?.({ done, total, fixed, remaining })
  }

  return { found: total, fixed, remaining, updated: saved.size }
}
