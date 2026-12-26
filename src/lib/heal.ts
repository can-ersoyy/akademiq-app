import { backend } from './backend'
import { askLocal } from './local'
import { ownFor } from './own'
import { coverage } from './parse'
import { brokenMaths, mathsIn } from './passage'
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
  const r = await backend.ai({ mode: 'repair', lang: ask.lang, title: ask.title.slice(0, 300), labels: [], context: wrongList(wrong), ...(own ? { model: `own:${own}` } : {}) } satisfies Ask, [])
  return readRepairs(String(r.text ?? ''), wrong.length, !!r.cut)
}
type Checked = { summary?: unknown; good?: unknown; wrong?: unknown }
/** Asks the cloud like `backend.ai`, and repairs the formulas of the answer. For everything whose answer is shown as text. */
export async function askHealed(ask: object, images: string[]): Promise<any> {
  const a = ask as Ask, r = await backend.ai(ask, images)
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
