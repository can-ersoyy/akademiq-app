import katex from 'katex'
import { BLOCK } from './visuals'

/*
 * One selected passage of a text that the AI wrote: where it stands in the source, and how a new version gets into its
 * place. The person selects rendered text, but Markdown and LaTeX are what is stored. Both are compared by their letters
 * and digits alone, so it does not matter how broken the signs between them are. Everything else in the text stays
 * exactly as it is.
 */
export interface Passage { start: number; end: number; /** The source, exactly. */ text: string }

/** Everything that is shown as a formula, in the same way as in Rich. */
const MATHS = String.raw`\\begin\{(align|equation|gather|cases)\*?\}[\s\S]+?\\end\{\1\*?\}|\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\$[^$\n]+(?:\n(?!\s*\n)[^$\n]+)?\$`
const FIG = String.raw`!\[[^\]]*\]\([^)]*\)`
const maths = () => new RegExp(MATHS, 'g')
/** What stands in the source but not on the screen. A formula comes first, so that nothing inside of it is taken for Markdown. */
const HIDDEN = new RegExp([MATHS, FIG, String.raw`(?<=\])\([^)\s]*(?:\s+"[^"]*")?\)`, String.raw`^[ \t]*(?:\`\`\`|~~~).*$`, String.raw`^[ \t]*(?:\*\*)?TITLE(?:\*\*)?[ \t]*:`, String.raw`^[ \t>]*\d+[.)](?=[ \t])`, String.raw`&(?:[a-z]+|#\d+|#x[0-9a-f]+);`, String.raw`<\/?(?:br|b|i|em|strong|sub|sup|u|p|div|span|code)\b[^>]*>`].join('|'), 'gim')
const KEEP = /[\p{L}\p{N}]/u

/** Pieces separated by fenced blocks, matching Reader.tsx so an unclosed formula cannot reach across a box. */
function slices(source: string): [number, number][] {
  const out: [number, number][] = []
  let at = 0
  for (const m of source.matchAll(BLOCK)) {
    if (m.index > at) out.push([at, m.index])
    if (!/^(?:plot|diagram|chart)$/.test(m[1])) { const b = m[0].indexOf('\n') + 1, e = m[0].lastIndexOf('\n'); if (e > b) out.push([m.index + b, m.index + e]) }
    at = m.index + m[0].length
  }
  if (at < source.length) out.push([at, source.length])
  return out
}

/** The letters and digits of a text that can be seen, and where each of them stands. */
function letters(source: string): { text: string; at: number[] } {
  let text = ''
  const at: number[] = []
  for (const [a, b] of slices(source)) {
    const part = source.slice(a, b), skip: [number, number][] = []
    for (const m of part.matchAll(HIDDEN)) if (!/^(?:\\[[(b]|\$)/.test(m[0])) skip.push([m.index, m.index + m[0].length])
    skip.sort((x, y) => x[0] - y[0])
    for (let i = 0, s = 0; i < part.length;) {
      while (s < skip.length && skip[s][1] <= i) s++
      if (s < skip.length && skip[s][0] <= i) { i = skip[s][1]; continue }
      const c = String.fromCodePoint(part.codePointAt(i)!)
      if (KEEP.test(c)) { text += c; for (let n = 0; n < c.length; n++) at.push(a + i + n) }
      i += c.length
    }
  }
  return { text, at }
}
/** The same for text from the screen, with its formulas as LaTeX between $ signs. */
export const seen = (shown: string) => [...shown].filter(c => KEEP.test(c)).join('')

/** Parts that only make sense as a whole. `inner`: it is fine to change something inside, but not to cut off one end. */
function units(source: string): { a: number; b: number; inner: boolean }[] {
  const out: { a: number; b: number; inner: boolean }[] = []
  const add = (r: RegExp, inner: boolean) => { for (const m of source.matchAll(r)) if (!out.some(u => !u.inner && m.index >= u.a && m.index < u.b)) out.push({ a: m.index, b: m.index + m[0].length, inner }) }
  for (const [a, b] of slices(source)) {
    const part = source.slice(a, b)
    for (const m of part.matchAll(maths())) out.push({ a: a + m.index, b: a + m.index + m[0].length, inner: false })
    for (const m of part.matchAll(/^[ \t]*(```|~~~)[^\n]*\n[\s\S]*?\n[ \t]*\1[ \t]*$/gm)) { const s = a + m.index; if (!out.some(u => !u.inner && s >= u.a && s < u.b)) out.push({ a: s, b: s + m[0].length, inner: false }) }
  }
  add(new RegExp(FIG, 'g'), false)
  add(/`[^`\n]+`/g, false); add(/(?<!!)\[[^\]\n]*\]\([^)\n]*\)/g, false)
  add(/\*\*(?=\S)[^\n]+?\*\*/g, true); add(/(?<![*\w])\*(?=[^\s*])[^*\n]+\*(?!\*)/g, true); add(/(?<![\w_])__?(?=[^\s_])[^_\n]+__?(?!\w)/g, true)
  return out
}

/**
 * Finds what was selected. `before` is how many letters and digits are shown before the selection, which decides if the
 * same words are there more than once. null: it is not in this text.
 */
export function findPassage(source: string, selected: string, before = 0): Passage | null {
  const all = letters(source), want = seen(selected)
  if (!want) return null
  let best = -1
  for (let i = all.text.indexOf(want); i >= 0; i = all.text.indexOf(want, i + 1)) if (best < 0 || Math.abs(i - before) < Math.abs(best - before)) best = i
  if (best < 0) return null
  let start = all.at[best], end = all.at[best + want.length - 1] + 1
  // Signs at both ends that were selected too, such as a bracket or a full stop.
  const s = selected.trim(), lead = /^[^\p{L}\p{N}]*/u.exec(s)![0].replace(/\s/g, ''), tail = /[^\p{L}\p{N}]*$/u.exec(s)![0].replace(/\s/g, '')
  for (let i = lead.length - 1; i >= 0 && source[start - 1] === lead[i]; i--) start--
  for (let i = 0; i < tail.length && source[end] === tail[i]; i++) end++
  // LaTeX that broke out of its formula: its backslash, brackets and $ signs belong to it.
  const inside = units(source).filter(u => !u.inner), free = (i: number) => !inside.some(u => i >= u.a && i < u.b)
  while (start > 0 && free(start - 1) && /[\\$]/.test(source[start - 1])) start--
  const open = () => { let n = 0; for (let i = start; i < end; i++) if (source[i - 1] !== '\\') n += source[i] === '{' ? 1 : source[i] === '}' ? -1 : 0; return n }
  while (end < source.length && free(end) && (source[end] === '$' || (source[end] === '}' && open() > 0))) end++
  // Nothing is cut in half. One unit can reach into the next, so it looks again until nothing changes.
  const list = units(source)
  for (let changed = true; changed;) {
    changed = false
    for (const u of list) {
      if (u.b <= start || u.a >= end || (u.a >= start && u.b <= end)) continue
      const mark = /^[*_]*/.exec(source.slice(u.a, u.b))![0].length
      if (u.inner && start >= u.a + mark && end <= u.b - mark) continue
      start = Math.min(start, u.a); end = Math.max(end, u.b); changed = true
    }
  }
  const text = source.slice(start, end)
  // A selection stays inside of one box, so a passage with half of one was found in the wrong place.
  return /^[ \t]*```[ \t]*(?:plot|diagram|chart|tip|trick|proof|example|deep)\b/m.test(text) ? null : { start, end, text }
}

/** Puts something else in the place of a passage. Also finds it again if the text before it changed. null: it is gone, or no longer the only one. */
export function replacePassage(source: string, p: Passage, by: string): string | null {
  let at = p.start
  if (!source.startsWith(p.text, at)) { at = source.indexOf(p.text); if (at < 0 || source.indexOf(p.text, at + 1) >= 0) return null }
  return source.slice(0, at) + by + source.slice(at + p.text.length)
}

/** Where the formulas of a text begin and end. */
export const mathsIn = (text: string): [number, number][] => [...text.matchAll(maths())].map(m => [m.index, m.index + m[0].length])

/** What is wrong with the formulas of a text, in the words of the program that draws them. */
export function brokenMaths(text: string): string[] {
  const out: string[] = []
  const rest = text.replace(maths(), m => {
    const tex = m.startsWith('$$') || /^\\[[(]/.test(m) ? m.slice(2, -2) : m.startsWith('$') ? m.slice(1, -1) : m
    try { katex.renderToString(tex, { displayMode: !/^(?:\$[^$]|\\\()/.test(m), throwOnError: true, strict: false }) } catch (e) { out.push(String((e as Error).message).replace(/^KaTeX parse error:\s*/, '').slice(0, 200)) }
    return ' '
  }).replace(/`[^`\n]*`/g, ' ')
  const stray = /\\[a-zA-Z]{2,}/.exec(rest)
  if (stray) out.push(`${stray[0]} stands outside of $ signs`)
  if (/(?<!\\)\$\$/.test(rest)) out.push('a $$ sign has no partner')
  else if ((rest.match(/(?<!\\)\$/g)?.length ?? 0) % 2) out.push('a $ sign has no partner')
  return [...new Set(out)].slice(0, 6)
}

/** Prepares the answer of the AI for the place of the passage. null: it is no use there. */
export function tidyPassage(answer: string, source: string, p: Passage): string | null {
  let t = answer.replace(/\r/g, '').replace(/^\s*<think>[\s\S]*?<\/think>/, '').trim()
  t = t.replace(/^```(?:markdown|md|latex|tex|text)?[ \t]*\n([\s\S]*?)\n```$/, (all, inner: string) => (inner.includes('```') || p.text.startsWith('```') ? all : inner)).trim()
  t = t.replace(/^<passage>\s*([\s\S]*?)\s*<\/passage>$/i, '$1').replace(/^(?:NEW )?PASSAGE:[ \t]*\n?/, '')
  // Drawings and boxes are blocks of their own and were not part of the passage.
  t = t.replace(BLOCK, '').replace(/\n{3,}/g, '\n\n').trim()
  if (!t || t.length > p.text.length * 6 + 1500) return null
  const line = source.slice(source.lastIndexOf('\n', p.start - 1) + 1, p.start), head = /^[ \t>]*(#{1,6}|[-*+]|\d+[.)])[ \t]+$/.exec(line)?.[1]
  // The sign of a heading or list item stands before the passage already.
  if (head) t = t.replace(head[0] === '#' ? /^#{1,6}[ \t]+/ : /^(?:[-*+]|\d+[.)])[ \t]+/, '')
  // A heading or a row of a table is one line.
  if (!p.text.includes('\n') && (/^[ \t]*\|/.test(line) || head?.[0] === '#')) t = t.replace(/\s*\n\s*/g, ' ')
  const inBox = [...source.matchAll(BLOCK)].some(m => p.start > m.index && p.start < m.index + m[0].length)
  if (inBox) t = t.replace(/^([ \t]*)```/gm, '$1~~~')
  return t
}

const BEFORE = 2500, AFTER = 1500
/** The passage and the text around it, as the AI gets it. */
export function aroundPassage(source: string, p: Passage, before = BEFORE, after = AFTER): string {
  const a = source.slice(Math.max(0, p.start - before), p.start).trim(), b = source.slice(p.end, p.end + after).trim()
  return [...(a ? [`TEXT BEFORE IT (stays as it is):\n${a}\n`] : []), `PASSAGE:\n${p.text}`, ...(b ? [`\nTEXT AFTER IT (stays as it is):\n${b}`] : [])].join('\n')
}
