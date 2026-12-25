import type { CheckMark } from './types'

/*
 * What the check drew on the writing, as one red-pen line each: a circle around a line or a result, an
 * underline beneath one, a box around a block. The points are in the 0 to 1000 space of the page picture,
 * with a small wobble so it looks drawn by hand, not printed. The study page draws them straight onto the paper.
 * A mark with a line number sits on the ink of that line. Those without one are from before, and keep their old shapes.
 */

const seedOf = (m: CheckMark) => m.image * 31 + Math.round(m.box[1]) + Math.round(m.box[0])
/** The line of one mark, point by point, in the picture space of the page. */
export function markLine(m: CheckMark): [number, number][] {
  const [y0, x0, y1, x1] = m.box, w = x1 - x0, h = y1 - y0, s = seedOf(m), W = (n: number, k: number) => n + Math.sin((s + k) * 12.9898) * 7
  if (m.shape === 'underline') {
    const y = y1 - Math.min(24, h * 0.3)
    return [[W(x0, s), W(y, s + 1)], [x0 + w * .3, y + Math.max(6, h * .08)], [x0 + w * .55, y - Math.max(4, h * .05)], [W(x1, s + 2), W(y + Math.max(3, h * .04), s + 3)]]
  }
  if (m.shape === 'circle') {
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = w / 2 + 14, ry = h / 2 + 14, out: [number, number][] = []
    // A circle that does not quite close, the way a pen leaves it.
    for (let i = 0; i <= 8; i++) { const a = -0.6 + (i / 8) * (2 * Math.PI - 0.9); out.push([W(cx + Math.cos(a) * rx, s + i * 3), W(cy + Math.sin(a) * ry, s + i * 3 + 1)]) }
    return out
  }
  // A box with corners that miss each other a little, and back to where it began.
  const c = 18
  return [[W(x0 + c, s + 1), W(y0, s)], [W(x1 - c, s + 2), W(y0, s + 3)], [W(x1, s + 4), W(y0 + c, s + 5)], [W(x1, s + 6), W(y1 - c, s + 7)], [W(x1 - c, s + 8), W(y1, s + 9)], [W(x0 + c, s + 10), W(y1, s + 11)], [W(x0, s + 12), W(y1 - c, s + 13)], [W(x0, s + 14), W(y0 + c, s + 15)], [W(x0 + c, s + 16), W(y0, s + 17)]]
}
/** The same line as a path for SVG. */
export function markPath(m: CheckMark): string {
  const L = markLine(m)
  let out = `M${L[0][0].toFixed(1)} ${L[0][1].toFixed(1)}`
  for (let i = 1; i < L.length; i++) out += ` Q${((L[i - 1][0] + L[i][0]) / 2).toFixed(1)} ${((L[i - 1][1] + L[i][1]) / 2).toFixed(1)} ${L[i][0].toFixed(1)} ${L[i][1].toFixed(1)}`
  return m.shape === 'box' ? out + ' Z' : out
}

const SIGNS: Record<string, string> = { cdot: '·', times: '×', div: '÷', pm: '±', le: '≤', leq: '≤', ge: '≥', geq: '≥', ne: '≠', neq: '≠', approx: '≈', to: '→', rightarrow: '→', Rightarrow: '⇒', infty: '∞', int: '∫', sum: 'Σ', partial: '∂', in: '∈', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', Delta: 'Δ', varepsilon: 'ε', epsilon: 'ε', theta: 'θ', lambda: 'λ', mu: 'μ', pi: 'π', rho: 'ρ', sigma: 'σ', tau: 'τ', varphi: 'φ', phi: 'φ', omega: 'ω', Omega: 'Ω' }
const UP: Record<string, string> = { 0: '⁰', 1: '¹', 2: '²', 3: '³', 4: '⁴', 5: '⁵', 6: '⁶', 7: '⁷', 8: '⁸', 9: '⁹', '-': '⁻', '+': '⁺', n: 'ⁿ' }
const grouped = (s: string) => (/[-+\s·]/.test(s.trim().slice(1)) ? `(${s.trim()})` : s.trim())
/** A note is written with the pen, so formulas in it become plain signs, should the AI use LaTeX after all. */
export function plainNote(note: string): string {
  if (!/[$\\^]/.test(note)) return note.replace(/\s+/g, ' ').trim()
  let s = note.replace(/\$/g, '').replace(/\\(?:left|right|displaystyle|,|;|!|quad)(?![a-zA-Z])/g, '')
  for (let i = 0; i < 4; i++) s = s.replace(/\\[dt]?frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, (_, a, b) => `${grouped(a)}/${grouped(b)}`).replace(/\\sqrt\s*\{([^{}]*)\}/g, (_, a) => `√${grouped(a)}`).replace(/\\(?:text|mathrm|mathbf|operatorname)\s*\{([^{}]*)\}/g, '$1')
  return s.replace(/\\([a-zA-Z]+)/g, (_, w: string) => (Object.hasOwn(SIGNS, w) ? SIGNS[w] : w))
    .replace(/\^(?:\{([^{}]*)\}|(\w))/g, (_, a?: string, b?: string) => { const e = a ?? b ?? ''; return [...e].every(c => UP[c]) ? [...e].map(c => UP[c]).join('') : `^${grouped(e)}` })
    .replace(/[{}\\]/g, '').replace(/\s+/g, ' ').trim()
}

/** Breaks a note into rows. A word that is too long for a row, or a language without spaces, breaks inside. */
export function wrapNote(text: string, width: number, measure: (s: string) => number): string[] {
  const rows: string[] = []
  let row = ''
  for (const word of text.split(' ')) {
    const next = row ? `${row} ${word}` : word
    if (measure(next) <= width) { row = next; continue }
    if (row) rows.push(row)
    row = ''
    for (const c of word) { if (row && measure(row + c) > width) { rows.push(row); row = c } else row += c }
  }
  if (row) rows.push(row)
  return rows
}

/** Left, top, right, bottom, in page units from the top of the visible part. */
export type Area = [number, number, number, number]
export interface PenMark { kind: 'good' | 'wrong'; /** Lines of the pen: under the writing or beside it, and to a note that is further away. */ lines: [number, number][][];
  note?: { rows: string[]; /** Height of the letters, and from row to row. */ size: number; lead: number; /** Where the text begins, right of its tick or cross. */ x: number; box: Area; /** The tick or the cross before it, so that nobody needs the colour. */ sign: [number, number][][] } }

const over = (a: Area, b: Area) => Math.max(0, Math.min(a[2], b[2]) - Math.max(a[0], b[0])) * Math.max(0, Math.min(a[3], b[3]) - Math.max(a[1], b[1]))
/**
 * Everything the red pen writes on one page. A note goes beside or below its line, where the paper is still empty: not
 * over the writing (`ink`), not over another note, and never beyond the edge. `measure` gives the width of a text.
 */
export function penMarks(marks: CheckMark[], page: { w: number; h: number }, ink: Area[], measure: (text: string, size: number) => number): PenMark[] {
  const u = page.w / 1000, edge = 12 * u, size = 36 * u, lead = 34 * u, taken: Area[] = [], drawn = new Map<string, number>()
  const out = marks.map((m, i): PenMark & { at: Area } => {
    const [y0, x0, y1, x1] = m.box, at: Area = [(x0 / 1000) * page.w, (y0 / 1000) * page.h, (x1 / 1000) * page.w, (y1 / 1000) * page.h]
    if (m.line === undefined) { const l = markLine(m).map(([x, y]): [number, number] => [(x / 1000) * page.w, (y / 1000) * page.h]); return { kind: m.kind, lines: [l], at } }
    // Two marks at one line share its stroke. A mistake counts more than praise.
    const had = drawn.get(String(m.line)), wins = had === undefined || (m.kind === 'wrong' && marks[had].kind === 'good')
    if (wins) drawn.set(String(m.line), i)
    const w = (k: number) => Math.sin((m.line! * 7 + k) * 12.9898) * 1.6 * u
    if (m.shape === 'box') { const x = Math.max(4 * u, at[0] - 12 * u), hook = 16 * u; return { kind: m.kind, at, lines: [[[x + hook, at[1] + w(1)], [x + w(2), at[1] + w(3)], [x + w(4), (at[1] + at[3]) / 2], [x + w(5), at[3] + w(6)], [x + hook, at[3] + w(7)]]] } }
    // Short writing gets a stroke that can still be seen.
    const more = Math.max(0, 40 * u - (at[2] - at[0])) / 2, a = Math.max(4 * u, at[0] - more - 3 * u), b = Math.min(page.w - 4 * u, at[2] + more + 3 * u), y = Math.min(page.h - 4 * u, at[3] + 7 * u)
    return { kind: m.kind, at, lines: [[[a, y + w(1)], [a + (b - a) * 0.3, y + w(2)], [a + (b - a) * 0.65, y + w(3)], [b, y - 1.5 * u + w(4)]]] }
  })
  marks.forEach((m, i) => { if (m.line !== undefined && drawn.get(String(m.line)) !== i) out[i].lines = [] })
  for (const m of out) for (const l of m.lines) for (let i = 1; i < l.length; i++) taken.push([Math.min(l[i - 1][0], l[i][0]) - 2 * u, Math.min(l[i - 1][1], l[i][1]) - 2 * u, Math.max(l[i - 1][0], l[i][0]) + 2 * u, Math.max(l[i - 1][1], l[i][1]) + 2 * u])

  marks.forEach((m, i) => {
    const text = plainNote(m.note), { at } = out[i], indent = size * 0.75
    if (!text) return
    const tries = new Map<string, string[]>(), wide = page.w - 2 * edge - indent
    for (const w of [wide, 460 * u, 320 * u, 220 * u, page.w - edge - at[2] - 16 * u - indent]) if (w > 120 * u) { const r = wrapNote(text, Math.min(w, wide), t => measure(t, size)); tries.set(r.join('\n'), r) }
    let best: { cost: number; box: Area; rows: string[] } | null = null
    for (const rows of tries.values()) {
      const w = indent + Math.max(...rows.map(r => measure(r, size))), h = rows.length * lead + 4 * u, middle = (at[1] + at[3]) / 2 - h / 2
      const spots: [number, number, number][] = []
      for (let k = -3; k <= 3; k++) spots.push([at[2] + 16 * u, middle + (k * lead) / 2, Math.abs(k) * 0.4])
      for (let k = 0; k <= 8; k++) for (const x of [at[0], at[2] - w, at[2] + 16 * u, page.w - edge - w]) spots.push([x, at[3] + 12 * u + (k * lead) / 2, 0.8 + k * 0.5])
      for (let k = 0; k <= 3; k++) for (const x of [at[0], at[2] - w]) spots.push([x, at[1] - h - 4 * u - (k * lead) / 2, 1.6 + k * 0.6])
      spots.push([at[0] - w - 18 * u, middle, 1.2])
      for (const [sx, sy, far] of spots) {
        const x = Math.max(edge, Math.min(page.w - edge - w, sx)), y = Math.max(4 * u, Math.min(page.h - h - 4 * u, sy)), box: Area = [x, y, x + w, y + h]
        const cost = far + rows.length * 0.3 + (Math.abs(x - sx) + Math.abs(y - sy)) / (200 * u) + (ink.reduce((n, b) => n + over(box, b), 0) + 3 * taken.reduce((n, b) => n + over(box, b), 0)) / (lead * lead) * 4
        if (!best || cost < best.cost) best = { cost, box, rows }
      }
    }
    const { box, rows } = best!, s = size * 0.42, x = box[0] + 2 * u, y = box[1] + lead / 2 + 2 * u
    taken.push(box)
    out[i].note = { rows, size, lead, x: box[0] + indent, box, sign: m.kind === 'good' ? [[[x, y], [x + s * 0.35, y + s * 0.45], [x + s, y - s * 0.55]]] : [[[x, y - s / 2], [x + s, y + s / 2]], [[x + s, y - s / 2], [x, y + s / 2]]] }
    // A note that found no room at its line gets a thin stroke that leads to it.
    const gap = Math.max(box[1] - at[3], at[1] - box[3])
    if (gap > lead * 1.2) { const cx = Math.min(at[2], Math.max(at[0], box[0] + s / 2)), below = box[1] > at[3]; out[i].lines.push([[cx, below ? at[3] + 9 * u : at[1] - 4 * u], [box[0] + s / 2, below ? box[1] - 2 * u : box[3] + 2 * u]]) }
  })
  return out.map(({ at: _, ...m }) => m)
}
