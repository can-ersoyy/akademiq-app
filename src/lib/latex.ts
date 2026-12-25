/*
 * Putting LaTeX into a typed answer. Everything works on plain text and positions in it, so that it can be tested
 * without a page. What counts as a formula is the same as in `Rich` (ui/bits.tsx), which shows it.
 */

/** As much as is sent to the AI, so no more can be typed. */
export const MOST_TYPED = 20_000

export interface Preset {
  name: string
  /** What is put in. `{}` is a gap to fill, and CARET says where the cursor goes if that is not the first gap. */
  tex: string
  /** What the button shows, if the snippet itself says too little. */
  show?: string
  /** `after`: the selected text stays in front, as the base of a power. `block`: a formula on its own lines. */
  kind?: 'after' | 'block'
}
export const CARET = '▮'

export const PRESETS: { name: string; list: Preset[] }[] = [
  { name: 'Common', list: [
    { name: 'Formula in the text', tex: '', show: '\\$x\\$' }, { name: 'Fraction', tex: '\\frac{}{}', show: '\\frac{a}{b}' }, { name: 'Power', tex: '^{}', show: 'x^{n}', kind: 'after' }, { name: 'Subscript', tex: '_{}', show: 'x_{i}', kind: 'after' }, { name: 'Square root', tex: '\\sqrt{}', show: '\\sqrt{x}' },
    { name: 'Plus or minus', tex: '\\pm' }, { name: 'Times', tex: '\\cdot', show: 'a\\cdot b' }, { name: 'Not equal', tex: '\\neq' }, { name: 'Less than or equal', tex: '\\leq' }, { name: 'Greater than or equal', tex: '\\geq' }, { name: 'Approximately', tex: '\\approx' }] },
  { name: 'Calculus', list: [
    { name: 'Integral', tex: '\\int_{}^{}', show: '\\int_a^b' }, { name: 'Sum', tex: '\\sum_{i=1}^{n}', show: '\\sum_{i=1}^{n}' }, { name: 'Limit', tex: `\\lim_{x \\to ${CARET}}`, show: '\\lim_{x\\to a}' }, { name: 'Derivative', tex: '\\frac{d}{dx}' }, { name: 'Partial derivative', tex: '\\partial' }, { name: 'Infinity', tex: '\\infty' }] },
  { name: 'Greek and logic', list: [
    ...['alpha', 'beta', 'gamma', 'theta', 'lambda', 'pi'].map(n => ({ name: n[0].toUpperCase() + n.slice(1), tex: '\\' + n })),
    { name: 'Implies', tex: '\\Rightarrow' }, { name: 'If and only if', tex: '\\iff' }, { name: 'Element of', tex: '\\in' }, { name: 'For all', tex: '\\forall' }, { name: 'There exists', tex: '\\exists' }] },
  { name: 'Blocks', list: [
    { name: 'Formula on its own line', tex: '', show: '\\$\\$\\,x\\,\\$\\$', kind: 'block' }, { name: '2 by 2 matrix', tex: `\\begin{pmatrix} ${CARET} & {} \\\\ {} & {} \\end{pmatrix}`, show: '\\begin{pmatrix}a&b\\\\c&d\\end{pmatrix}', kind: 'block' }, { name: 'Cases', tex: `\\begin{cases} ${CARET} & \\text{if } {} \\\\ {} & \\text{otherwise} \\end{cases}`, show: '\\begin{cases}a\\\\b\\end{cases}', kind: 'block' }] },
]

const FORMULA = /\$\$([\s\S]*?)\$\$|\\\[([\s\S]*?)\\\]|\\\(([\s\S]*?)\\\)|\$((?:[^$\n]|\n(?!\s*\n))*?)\$/g
/** The formula around a position: where its content begins and ends, and where it ends with its signs. null: normal text. */
export function formulaAt(text: string, at: number): { from: number; to: number; end: number } | null {
  let done = 0
  for (const m of text.matchAll(FORMULA)) {
    const sign = m[4] === undefined ? 2 : 1, end = m.index + m[0].length
    if (m.index + sign > at) break
    if (at <= end - sign) return { from: m.index + sign, to: end - sign, end }
    // A $$ without its partner: the formula goes on until the paragraph ends.
    if (m[0] === '$$' && !/\n\s*\n/.test(text.slice(end, at))) return { from: end, to: at, end: at }
    done = end
  }
  // Begun with a $ that is not closed yet.
  const line = Math.max(done, text.lastIndexOf('\n', at - 1) + 1), open = text.slice(line, at).lastIndexOf('$')
  return done > at || open < 0 ? null : { from: line + open + 1, to: at, end: at }
}

export interface Change { /** This part is replaced by `put`. */ from: number; to: number; put: string; /** The selection afterwards, in the new text. */ start: number; end: number }
export const applied = (text: string, c: Change) => text.slice(0, c.from) + c.put + text.slice(c.to)

/**
 * What a click on a preset does. Selected text goes into the first gap. In normal text the snippet gets its $ signs,
 * and inside of a formula it stays bare, so what comes out can always be shown.
 */
export function insertPreset(text: string, a: number, b: number, p: Preset): Change {
  let from = Math.min(a, b), to = Math.max(a, b), chosen = text.slice(from, to)
  // A whole formula was selected: its content is what is meant.
  const whole = /^(\$\$?)([^$]+)\1$/.exec(chosen)
  if (whole) chosen = whole[2].trim()
  // Text with formulas in it, or whole paragraphs, fits into no formula. It stays, and the snippet comes after it.
  else if (/\$|\\[()[\]]|\n\s*\n/.test(chosen)) { from = to; chosen = '' }
  let room = formulaAt(text, from)
  if (room && to > room.to) { from = to; chosen = ''; room = formulaAt(text, from) }
  // A new formula cannot stand inside of another one, so it comes after it.
  if (room && !p.tex) { from = to = Math.max(to, room.end); chosen = ''; room = null }

  let put: string, caret: number
  if (!p.tex) { put = chosen; caret = chosen.length }
  else if (p.kind === 'after') {
    const base = !chosen || /^([^\\]|\\[a-zA-Z]+|\{[^{}]*\})$/.test(chosen) ? chosen : `{${chosen}}`
    put = base + p.tex; caret = base.length + p.tex.indexOf('{}') + 1
  } else {
    const mark = p.tex.indexOf(CARET), gap = p.tex.indexOf('{}'), bare = p.tex.replace(CARET, ''), spot = mark >= 0 ? mark : gap + 1
    if (mark < 0 && gap < 0) {
      // A letter right behind a command would become a part of its name.
      put = bare + (/\\[a-zA-Z]+$/.test(bare) ? ' ' : ''); caret = put.length
    } else {
      put = bare.slice(0, spot) + chosen + bare.slice(spot); caret = spot + chosen.length
      // The first gap is filled already, so the cursor goes on to the next one.
      const next = chosen ? put.indexOf('{}', caret) : -1
      if (next >= 0) caret = next + 1
    }
  }
  if (!room) {
    let before = '$', after = '$'
    if (p.kind === 'block') {
      const head = text.slice(0, from), tail = text.slice(to)
      before = `${!head || /\n[ \t]*$/.test(head) ? '' : '\n'}$$\n`; after = `\n$$${/^[ \t]*\n/.test(tail) ? '' : '\n'}`
    }
    put = before + put + after; caret += before.length
  }
  return { from, to, put, start: from + caret, end: from + caret }
}

/** Where Tab goes inside of a formula: into the next empty gap, or out of the formula. null: Tab does what it always does. */
export function nextGap(text: string, at: number): number | null {
  const f = formulaAt(text, at)
  if (!f || f.end === at) return null
  const gap = text.slice(at, f.to).search(/\{\}/)
  return gap >= 0 ? at + gap + 1 : f.end
}
