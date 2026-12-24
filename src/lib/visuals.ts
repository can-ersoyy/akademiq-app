/*
 * Visuals that the AI describes and akademiq draws. A plot is calculated from its formula, so its shape
 * is exact. Whatever cannot be read is left out: no picture is better than a wrong one.
 *
 * One declarative Plot framework drives every plot, static or interactive: the same JSON fields, the same
 * validation, the same evaluation and the same polished frame in the UI. Validation (`normalizePlot`),
 * evaluation (`evaluatePlot`) and the prompt text (`formatPlotPromptSpec`) are decoupled from rendering,
 * so every cloud AI that draws a plot goes through the exact same mechanism.
 */

import { isBox, readBox } from './boxes'

/** The version of the plot schema. Bump it when the format changes in a way that matters. */
export const PLOT_SCHEMA_VERSION = '1'

/** One curve of a plot. `raw` is the formula as written, `f` its compiled form for the current parameters. */
export interface Curve {
  name: string
  dash: boolean
  raw: string
  f: (x: number) => number
  /** Shade under the curve: true = down to y=0, a number = down to that y value. */
  fill?: boolean | number
  /** Shade the area between this curve and the curve at this index. */
  to?: number
}
/** A labelled dot. `raw` / `rawX` are set only when `y` / `x` were given as formulas instead of numbers. */
export interface Point { x: number; y: number; name: string; raw?: string; rawX?: string }
/** A reference line: a vertical line has `x`, a horizontal line has `y`. `raw` is its position when written as a formula. */
export interface PlotLine { name: string; x?: number; y?: number; raw?: string }
/** An interactive parameter slider. Names may be several letters, but never x, e, pi or a function name. */
export interface PlotVar { name: string; value: number; min: number; max: number; step?: number; label?: string; unit?: string }
/** A quick-select set of parameter values. */
export interface PlotPreset { name: string; values: Record<string, number> }
export interface Plot {
  title: string; x: [number, number]; y?: [number, number]; xlabel: string; ylabel: string; grid: boolean
  curves: Curve[]; points: Point[]; lines: PlotLine[]; vars?: PlotVar[]; presets?: PlotPreset[]
}
export interface Diagram { title: string; down: boolean; nodes: { id: string; label: string; strong: boolean }[]; edges: { from: string; to: string; label: string; dash: boolean }[] }
export interface Chart { title: string; unit: string; bars: { name: string; value: number }[] }
export type Visual = { kind: 'plot'; plot: Plot } | { kind: 'diagram'; diagram: Diagram } | { kind: 'chart'; chart: Chart }

/** Drawn blocks (```plot, ```diagram, ```chart) and blocks of text (```tip, ```proof and the others in boxes.ts) in a chapter. */
export const BLOCK = /^[ \t]*```[ \t]*(plot|diagram|chart|tip|trick|proof|example|deep)[ \t]*\n([\s\S]*?)\n[ \t]*```[ \t]*$/gm

const FUNCTIONS: Record<string, (...a: number[]) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, arctan: Math.atan, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, exp: Math.exp, ln: Math.log, log: Math.log, log2: Math.log2, log10: Math.log10, sqrt: Math.sqrt, abs: Math.abs, floor: Math.floor, ceil: Math.ceil, sign: Math.sign,
  max: Math.max, min: Math.min, sigmoid: x => 1 / (1 + Math.exp(-x)), relu: x => Math.max(0, x), step: x => (x >= 0 ? 1 : 0), if: (c, a, b) => (c ? a : b), pow: Math.pow,
}
/** Names a slider can never take: the axis, the constants, and every function the parser knows. */
const RESERVED = new Set(['x', 'e', 'pi', ...Object.keys(FUNCTIONS)])

type Fn = (x: number) => number
/** Reads a formula in x, with fixed numbers under their own names. Never runs it as code. null: it uses something unknown. */
export function formula(text: string, vars?: Record<string, number>): Fn | null {
  const src = text.replace(/\*\*/g, '^').replace(/[−–]/g, '-').replace(/[·×]/g, '*').replace(/π/g, 'pi').replace(/^\s*(?:y|f\(x\))\s*=(?!=)/, '')
  const tokens = src.match(/\d+\.?\d*(?:e[+-]?\d+(?![a-z]))?|\.\d+|[a-z][a-z0-9]*|<=|>=|[-+*/^(),<>]|\S/gi) ?? []
  let i = 0
  const eat = (t: string) => (tokens[i] === t ? (i++, true) : false), need = (t: string) => { if (!eat(t)) throw 0 }
  const compare = (): Fn => { const a = sum(), op = tokens[i]; if (!['<', '>', '<=', '>='].includes(op)) return a; i++; const b = sum(); return x => { const p = a(x), q = b(x); return +(op === '<' ? p < q : op === '>' ? p > q : op === '<=' ? p <= q : p >= q) } }
  const sum = (): Fn => { let a = product(); for (;;) { const p = a; if (eat('+')) { const b = product(); a = x => p(x) + b(x) } else if (eat('-')) { const b = product(); a = x => p(x) - b(x) } else return a } }
  // "2x" and "2(x+1)" are products too.
  const product = (): Fn => { let a = signed(); for (;;) { const p = a; if (eat('*')) { const b = signed(); a = x => p(x) * b(x) } else if (eat('/')) { const b = signed(); a = x => p(x) / b(x) } else if (i < tokens.length && /^[a-z(]/i.test(tokens[i])) { const b = power(); a = x => p(x) * b(x) } else return a } }
  const signed = (): Fn => { if (eat('-')) { const a = signed(); return x => -a(x) } eat('+'); return power() }
  const power = (): Fn => { const a = atom(); if (!eat('^')) return a; const b = signed(); return x => a(x) ** b(x) }
  const atom = (): Fn => {
    const t = tokens[i++]
    if (t === undefined) throw 0
    if (t === '(') { const a = compare(); need(')'); return a }
    if (/^[\d.]/.test(t)) { const n = Number(t); if (!Number.isFinite(n)) throw 0; return () => n }
    const n = t.toLowerCase()
    if (n === 'x') return x => x
    if (n === 'pi') return () => Math.PI
    if (n === 'e') return () => Math.E
    if (vars && Object.hasOwn(vars, n)) { if (!Number.isFinite(vars[n])) throw 0; const v = vars[n]!; return () => v }
    const f = Object.hasOwn(FUNCTIONS, n) ? FUNCTIONS[n] : undefined
    if (!f) throw 0
    need('('); const args = [compare()]; while (eat(',')) args.push(compare()); need(')')
    return x => f(...args.map(a => a(x)))
  }
  try { const f = compare(); return i === tokens.length ? f : null } catch { return null }
}

const str = (v: unknown, n = 60) => (typeof v === 'string' || typeof v === 'number' ? String(v) : '').replace(/\s+/g, ' ').trim().slice(0, n)
const num = (v: unknown): number => (typeof v === 'number' ? v : typeof v === 'string' ? formula(v)?.(0) ?? NaN : NaN)
const list = (v: unknown): Record<string, unknown>[] => (Array.isArray(v) ? v.filter(x => x && typeof x === 'object') : [])
const range = (v: unknown): [number, number] | undefined => { const [a, b] = Array.isArray(v) ? v.map(num) : []; return Number.isFinite(a) && Number.isFinite(b) && b > a ? [a, b] : undefined }

/** Turns one raw slider object into a validated variable: lower-cased, within its range, with a safe name. */
function readVar(v: Record<string, unknown>): PlotVar | null {
  const name = str(v.name, 12).toLowerCase()
  if (!name || !/^[a-z][a-z0-9]*$/.test(name) || RESERVED.has(name)) return null
  const value = num(v.value), min = num(v.min), max = num(v.max)
  if (!Number.isFinite(value) || !Number.isFinite(min) || !Number.isFinite(max) || max <= min) return null
  const step = num(v.step), label = str(v.label, 40), unit = str(v.unit, 12)
  return { name, value, min: Math.min(min, value), max: Math.max(max, value), ...(Number.isFinite(step) && step > 0 ? { step } : {}), ...(label ? { label } : {}), ...(unit ? { unit } : {}) }
}

/** The default value of every slider of a plot, by name. */
export const plotDefaults = (p: Plot): Record<string, number> => Object.fromEntries((p.vars ?? []).map(v => [v.name, v.value]))

/** A formula as written, or undefined when a plain number was given. */
const written = (v: unknown): string | undefined => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
/** The number that a position stands for. A formula may use the sliders, and for a `y` also the `x` of its point. */
const place = (v: unknown, vars: Record<string, number>, x = 0): number => (typeof v === 'number' ? v : typeof v === 'string' ? formula(v, vars)?.(x) ?? NaN : NaN)

/** Rebuilds a plot's functions, points and lines for the given parameter values. Static plots pass through unchanged. */
export function evaluatePlot(p: Plot, values: Record<string, number>): Plot {
  const all = { ...plotDefaults(p), ...values }
  const curves = p.curves.map(c => ({ ...c, f: formula(c.raw, all) ?? c.f }))
  const points = p.points.map(q => {
    const x = q.rawX === undefined ? q.x : place(q.rawX, all)
    return { ...q, x, y: q.raw === undefined ? q.y : place(q.raw, all, x) }
  })
  const lines = p.lines.map(l => (l.raw === undefined ? l : l.x !== undefined ? { ...l, x: place(l.raw, all) } : { ...l, y: place(l.raw, all) }))
  return { ...p, curves, points, lines }
}

/** `n` + 1 evenly spaced x values, and the value of every curve at each of them. */
export function samplePlot(p: Plot, n = 320): { xs: number[]; ys: number[][] } {
  const xs = Array.from({ length: n + 1 }, (_, i) => p.x[0] + ((p.x[1] - p.x[0]) * i) / n)
  return { xs, ys: p.curves.map(c => xs.map(c.f)) }
}

/** The part of the y-axis worth showing. Poles would otherwise flatten everything else. */
export function plotYRange(p: Plot, ys: number[][]): [number, number] {
  if (p.y) return p.y
  const vs = [...ys.flat(), ...p.points.map(q => q.y)].filter(Number.isFinite).sort((a, b) => a - b)
  let lo = vs[0] ?? 0, hi = vs[vs.length - 1] ?? 1
  const a = vs[Math.floor(vs.length * 0.06)] ?? lo, b = vs[Math.floor(vs.length * 0.94)] ?? hi
  if (hi - lo > 12 * Math.max(b - a, 1e-9) && b > a) { lo = a - (b - a) * 0.3; hi = b + (b - a) * 0.3 }
  // Horizontal lines and the baselines of shaded areas always stay in view.
  const baselines = p.curves.map(c => (c.to !== undefined || c.fill === undefined || c.fill === false ? undefined : c.fill === true ? 0 : c.fill))
  for (const r of [...p.lines.map(l => l.y), ...baselines]) if (r !== undefined && Number.isFinite(r)) { lo = Math.min(lo, r); hi = Math.max(hi, r) }
  if (hi - lo < 1e-9) { lo -= 1; hi += 1 }
  const pad = (hi - lo) * 0.07
  return [lo >= 0 && lo < pad * 2 ? 0 : lo - pad, hi + pad]
}

/**
 * Validates a raw plot object (as the AI wrote it) and compiles it into a `Plot`, or null when it cannot
 * be drawn. This is the single source of truth for reading a plot, shared by every block that can hold one.
 */
export function normalizePlot(spec: unknown): Plot | null {
  if (!spec || typeof spec !== 'object') return null
  const o = spec as Record<string, unknown>
  const x = range(o.x)
  const vars = list(o.vars).map(readVar).filter((s): s is PlotVar => !!s).filter((s, i, all) => all.findIndex(t => t.name === s.name) === i).slice(0, 4)
  const given = Object.fromEntries(vars.map(v => [v.name, v.value]))
  const curves = list(o.curves).slice(0, 4).map(c => {
    const raw = str(c.f, 300), fillRaw = c.fill ?? c.shade
    let fill: boolean | number | undefined
    if (typeof fillRaw === 'number' && Number.isFinite(fillRaw)) fill = fillRaw
    else if (fillRaw === true || fillRaw === 'true') fill = true
    let to: number | undefined
    if (typeof c.to === 'number' && Number.isInteger(c.to)) to = c.to
    return { name: str(c.name, 40), dash: !!c.dash, raw, f: formula(raw, given), ...(fill !== undefined ? { fill } : {}), ...(to !== undefined ? { to } : {}) } as Curve
  })
  if (!x || !curves.length || curves.some(c => !c.f)) return null
  // A curve that has hardly any values in this range was meant differently.
  for (const c of curves) { let ok = 0; for (let i = 0; i <= 40; i++) if (Number.isFinite(c.f(x[0] + ((x[1] - x[0]) * i) / 40))) ok++; if (ok < 8) return null }
  // A "to" must point at a different curve that exists.
  for (let i = 0; i < curves.length; i++) if (curves[i].to !== undefined && (curves[i].to! < 0 || curves[i].to! >= curves.length || curves[i].to === i)) delete curves[i].to
  const points = list(o.points).map((p): Point | null => {
    const px = place(p.x, given), y = place(p.y, given, px), rawX = written(p.x), raw = written(p.y)
    return Number.isFinite(px) && Number.isFinite(y) ? { x: px, y, name: str(p.name, 40), ...(raw ? { raw } : {}), ...(rawX ? { rawX } : {}) } : null
  }).filter((p): p is Point => !!p).slice(0, 12)
  const lines = list(o.lines).map((l): PlotLine | null => {
    const name = str(l.name, 40), x = place(l.x, given), y = place(l.y, given), rawX = written(l.x), rawY = written(l.y)
    if (Number.isFinite(x)) return { name, x, ...(rawX ? { raw: rawX } : {}) }
    if (Number.isFinite(y)) return { name, y, ...(rawY ? { raw: rawY } : {}) }
    return null
  }).filter((l): l is PlotLine => !!l).slice(0, 4)
  const presets = list(o.presets).map(pr => {
    const name = str(pr.name, 40)
    if (!name || !pr.values || typeof pr.values !== 'object') return null
    const values: Record<string, number> = {}
    for (const v of vars) { const n = num((pr.values as Record<string, unknown>)[v.name]); if (Number.isFinite(n)) values[v.name] = Math.max(v.min, Math.min(v.max, n)) }
    return Object.keys(values).length ? { name, values } : null
  }).filter((p): p is PlotPreset => !!p).slice(0, 8)
  return { title: str(o.title, 120), x, y: range(o.y), xlabel: str(o.xlabel, 40), ylabel: str(o.ylabel, 40), grid: o.grid !== false, curves, points, lines, ...(vars.length ? { vars } : {}), ...(presets.length ? { presets } : {}) }
}

export function readVisual(kind: string, body: string): Visual | null {
  let o: Record<string, unknown>
  try { o = JSON.parse(body.replace(/,\s*([\]}])/g, '$1')) } catch { return null }
  if (!o || typeof o !== 'object') return null
  if (kind === 'plot') { const plot = normalizePlot(o); return plot ? { kind: 'plot', plot } : null }
  if (kind === 'chart') {
    const bars = list(o.bars).slice(0, 12).map(b => ({ name: str(b.name, 40), value: num(b.value) })).filter(b => b.name && Number.isFinite(b.value))
    if (!bars.length) return null
    return { kind: 'chart', chart: { title: str(o.title, 120), unit: str(o.unit, 12), bars } }
  }
  const nodes = list(o.nodes).map(n => ({ id: str(n.id), label: str(n.label || n.id, 80), strong: !!n.strong })).filter(n => n.id), ids = new Set(nodes.map(n => n.id))
  const edges = list(o.edges).map(e => ({ from: str(e.from), to: str(e.to), label: str(e.label, 50), dash: !!e.dash }))
  if (nodes.length < 2 || nodes.length > 16 || ids.size !== nodes.length || !edges.length || edges.length > 30 || edges.some(e => !ids.has(e.from) || !ids.has(e.to))) return null
  return { kind: 'diagram', diagram: { title: str(o.title, 120), down: o.dir === 'down', nodes, edges } }
}
/** Leaves out visuals that cannot be drawn. */
export const cleanVisuals = (text: string) => text.replace(BLOCK, (all, kind: string, body: string) => (isBox(kind) ? (readBox(body).text ? all : '') : readVisual(kind, body) ? all : '')).replace(/\n{3,}/g, '\n\n')

/** The headings of the parts of a long text. */
export const headings = (text: string) => [...text.replace(/^[ \t]*```[\s\S]*?^[ \t]*```/gm, '').matchAll(/^###\s+(.+)$/gm)].map(m => m[1].trim())
/** Without drawings. Blocks of text become part of the text around them. */
export const onlyWords = (text: string) => text.replace(BLOCK, (_, kind: string, body: string) => { if (!isBox(kind)) return ''; const b = readBox(body); return (b.title ? `**${b.title}**\n\n` : '') + b.text })

/** The one plot specification every cloud AI is shown, whether it draws a plot in chat, in a chapter, or on its own. */
export function formatPlotPromptSpec(): string {
  return `\`\`\`plot
{"title": "LeakyReLU lets small negative values through", "x": [-3, 3], "xlabel": "x", "ylabel": "f(x)", "curves": [{"f": "max(0,x)", "name": "ReLU"}, {"f": "max(0.1*x,x)", "name": "LeakyReLU", "dash": true}], "points": [{"x": 0, "y": 0, "name": "kink"}], "lines": []}
\`\`\`
Every plot, static or interactive, uses this one JSON form.
- "x": [from, to] is required. "title", "xlabel" and "ylabel" are plain text without LaTeX.
- "curves": at most 4, each with "f" (a formula of x) and "name". Optional: "dash": true for a dashed line; "fill": true to shade under the curve down to y=0, or a number to shade down to that y; "to": the index of another curve (the first is 0), to shade the area between the two.
- "f" uses only x, numbers, pi, e, + - * / ^, comparisons and these functions: sin cos tan exp ln log2 log10 sqrt abs max min tanh sigmoid relu step if(condition,a,b). Never write "y =", and never use LaTeX.
- "points": optional labelled dots, each with "x", "y" (a number or a formula of x, like "sin(x)") and "name".
- "lines": optional reference lines. A vertical line has "x" and "name", a horizontal line has "y" and "name".
- For an interactive plot, add up to 3 sliders: "vars": [{"name": "mu", "value": 0, "min": -2, "max": 2, "step": 0.1, "label": "mean", "unit": ""}]. A name may be several letters (mu, sigma, lr, a, b, k), but never x, e, pi or a function name. The formulas, and the "x" and "y" of points and lines, may then use it as a fixed number (like "x": "mu"), like "exp(-(x-mu)^2/(2*sigma^2))". "step", "label" and "unit" are optional.
- "presets": optional quick choices, like [{"name": "Underdamped", "values": {"zeta": 0.2}}].
- "grid": false hides the grid (default true).
Put in numbers for everything that is not a slider. The JSON must be valid.`
}

/** Paragraphs of a text, never cut inside a displayed formula or a block. */
export function paragraphs(text: string): string[] {
  const out: string[] = []
  let open = false
  for (const p of text.split(/\n\s*\n/)) {
    if (open) out[out.length - 1] += '\n\n' + p; else if (p.trim()) out.push(p)
    if ((p.match(/\$\$/g)?.length ?? 0) % 2) open = !open
    if ((p.match(/^[ \t]*```/gm)?.length ?? 0) % 2) open = !open
  }
  return out
}
/** Puts what the AI added behind the paragraphs that it named. The text itself stays word for word. */
export function insertAfter<S extends { text: string }>(sections: S[], answer: string): { sections: S[]; added: number } {
  const add = new Map<number, string[]>()
  const parts = answer.replace(/\r/g, '').split(/^[^\w\n]*={2,}[ \t]*AFTER[ \t]+(\d+)[ \t]*={2,}[^\w\n]*$/m)
  for (let i = 1; i < parts.length; i += 2) for (const m of cleanVisuals(parts[i + 1]).matchAll(BLOCK)) add.set(Number(parts[i]), [...(add.get(Number(parts[i])) ?? []), m[0].trim()])
  let n = 0, added = 0
  const out = sections.map(s => ({ ...s, text: paragraphs(s.text).map(p => { const x = add.get(++n) ?? []; added += x.length; return [p, ...x].join('\n\n') }).join('\n\n') }))
  return { sections: out, added }
}
