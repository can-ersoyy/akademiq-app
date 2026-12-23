/*
 * Visuals that the AI describes and akademiq draws. A plot is calculated from its formula, so its shape
 * is exact. Whatever cannot be read is left out: no picture is better than a wrong one.
 */
export interface Plot { title: string; x: [number, number]; y?: [number, number]; xlabel: string; ylabel: string; curves: { name: string; dash: boolean; raw: string; f: (x: number) => number }[]; points: { x: number; y: number; name: string }[]; lines: { x: number; name: string }[]; vars?: { name: string; value: number; min: number; max: number }[] }
export interface Diagram { title: string; down: boolean; nodes: { id: string; label: string; strong: boolean }[]; edges: { from: string; to: string; label: string; dash: boolean }[] }
export interface Chart { title: string; unit: string; bars: { name: string; value: number }[] }
export type Visual = { kind: 'plot'; plot: Plot } | { kind: 'diagram'; diagram: Diagram } | { kind: 'chart'; chart: Chart }

/** ```plot, ```diagram, ```chart and ```tip blocks in the text of a chapter. */
export const BLOCK = /^[ \t]*```[ \t]*(plot|diagram|chart|tip)[ \t]*\n([\s\S]*?)\n[ \t]*```[ \t]*$/gm

const FUNCTIONS: Record<string, (...a: number[]) => number> = {
  sin: Math.sin, cos: Math.cos, tan: Math.tan, asin: Math.asin, acos: Math.acos, atan: Math.atan, arctan: Math.atan, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, exp: Math.exp, ln: Math.log, log: Math.log, log2: Math.log2, log10: Math.log10, sqrt: Math.sqrt, abs: Math.abs, floor: Math.floor, ceil: Math.ceil, sign: Math.sign,
  max: Math.max, min: Math.min, sigmoid: x => 1 / (1 + Math.exp(-x)), relu: x => Math.max(0, x), step: x => (x >= 0 ? 1 : 0), if: (c, a, b) => (c ? a : b), pow: Math.pow,
}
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

export function readVisual(kind: string, body: string): Visual | null {
  let o: Record<string, unknown>
  try { o = JSON.parse(body.replace(/,\s*([\]}])/g, '$1')) } catch { return null }
  if (!o || typeof o !== 'object') return null
  if (kind === 'plot') {
    const x = range(o.x), vars = list(o.vars).slice(0, 3).map(v => ({ name: str(v.name, 12), value: num(v.value), min: num(v.min), max: num(v.max) })).filter(s => s.name && /^[a-z]$/i.test(s.name) && !/^(x|e|pi)$/i.test(s.name) && Number.isFinite(s.value) && s.max > s.min).map(s => ({ ...s, min: Math.min(s.min, s.value), max: Math.max(s.max, s.value) }))
    const given = Object.fromEntries(vars.map(v => [v.name, v.value])), raws = list(o.curves).slice(0, 4)
    const curves = raws.map(c => { const raw = str(c.f, 300); return { name: str(c.name, 40), dash: !!c.dash, raw, f: formula(raw, given) } })
    if (!x || !curves.length || curves.some(c => !c.f)) return null
    // A curve that has hardly any values in this range was meant differently.
    for (const c of curves) { let ok = 0; for (let i = 0; i <= 40; i++) if (Number.isFinite(c.f!(x[0] + ((x[1] - x[0]) * i) / 40))) ok++; if (ok < 8) return null }
    return { kind: 'plot', plot: { title: str(o.title, 120), x, y: range(o.y), xlabel: str(o.xlabel, 40), ylabel: str(o.ylabel, 40), curves: curves as Plot['curves'], points: list(o.points).map(p => ({ x: num(p.x), y: num(p.y), name: str(p.name, 40) })).filter(p => Number.isFinite(p.x) && Number.isFinite(p.y)).slice(0, 12), lines: list(o.lines).map(l => ({ x: num(l.x), name: str(l.name, 40) })).filter(l => Number.isFinite(l.x)).slice(0, 4), ...(vars.length ? { vars } : {}) } }
  }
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
export const cleanVisuals = (text: string) => text.replace(BLOCK, (all, kind: string, body: string) => (kind === 'tip' ? (body.trim() ? all : '') : readVisual(kind, body) ? all : '')).replace(/\n{3,}/g, '\n\n')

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
