import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import dagre from '@dagrejs/dagre'
import { hueOf } from '../lib/plotfigure'
import { evaluatePlot, isRich, plotDefaults, plotSeries, plotYRange, samplePlot, steps, type Chart, type Diagram, type Plot, type Visual as Any } from '../lib/visuals'
import './visual.css'
import { PlotlyPlot } from './PlotlyPlot'
import { Button, Meter, Row } from './kit'

// The first hues of the validated chart palette, in fixed order.
const HUES = ['var(--h0)', 'var(--h1)', 'var(--h2)', 'var(--h3)']
const INK = 'var(--ink)', SOFT = 'var(--soft)', LINE = 'var(--grid)', PAPER = 'var(--paper)', FAINT = 'var(--faint)'

export function useWidth() {
  const ref = useRef<HTMLDivElement>(null), [w, setW] = useState(0)
  useLayoutEffect(() => { setW(ref.current?.clientWidth ?? 0) }, [])
  useEffect(() => { const ro = new ResizeObserver(() => setW(ref.current?.clientWidth ?? 0)); ro.observe(ref.current!); return () => ro.disconnect() }, [])
  return [ref, w] as const
}
/** `simple`: always drawn as SVG, without Plotly. */
export default function Visual({ v, simple = false }: { v: Any; simple?: boolean }) {
  // Another plot starts with its own sliders and all of its curves.
  if (v.kind === 'plot') return <PlotFrame key={v.plot.curves.map(c => c.raw).join('|') + JSON.stringify([v.plot.parametric, v.plot.polar, v.plot.surface, v.plot.scatter])} plot={v.plot} simple={simple || !!v.plot.simple} />
  return <Figure v={v} />
}
function Figure({ v }: { v: Exclude<Any, { kind: 'plot' }> }) {
  const [ref, w] = useWidth(), title = v.kind === 'diagram' ? v.diagram.title : v.chart.title
  return <figure className="visual"><div ref={ref}>{w > 0 && (v.kind === 'chart' ? <ChartView c={v.chart} /> : <DiagramView d={v.diagram} w={w} />)}</div>
    {title && <figcaption>{title}</figcaption>}
  </figure>
}

/** The one frame of every plot: title, legend, drawing, and the controls of an interactive one. */
function PlotFrame({ plot, simple }: { plot: Plot; simple: boolean }) {
  const [ref, w] = useWidth(), [over, setOver] = useState<Record<string, number>>({}), [hidden, setHidden] = useState<number[]>([])
  const p = useMemo(() => (plot.vars ? evaluatePlot(plot, over) : plot), [plot, over])
  // The axis never gets smaller than with the default values, so that a slider visibly changes the curve.
  const base = useMemo(() => plotYRange(plot, samplePlot(plot).ys), [plot])
  const values = { ...plotDefaults(plot), ...over }
  const changed = !!plot.vars?.some(s => values[s.name] !== s.value)
  const series = plotSeries(p), rich = isRich(p), svg = w > 0 && !rich && <PlotView p={p} w={w} base={base} hidden={hidden} />
  const toggle = (i: number) => setHidden(h => (h.includes(i) ? h.filter(j => j !== i) : [...h, i]))
  return <figure className="visual plot-frame">
    {p.title && <figcaption>{p.title}</figcaption>}
    {(series.length > 1 || series.some(c => c.name)) && <div className="plot-legend">{series.map((c, i) => <Button key={i} type="button" aria-pressed={!hidden.includes(i)} title={hidden.includes(i) ? 'Show this curve' : 'Hide this curve'} onClick={() => toggle(i)}><Swatch i={hueOf(p, i)} dash={c.dash} dots={c.dots} />{c.name || `Curve ${i + 1}`}</Button>)}</div>}
    <div ref={ref}>{simple && !rich ? svg : w > 0 && <PlotlyPlot p={p} first={plot} w={w} hidden={hidden}>{svg || undefined}</PlotlyPlot>}</div>
    {plot.vars && <div className="plot-controls">
      {plot.vars.map(s => {
        const value = values[s.name]!, unit = s.unit ? (/^[%°]/.test(s.unit) ? s.unit : ` ${s.unit}`) : ''
        return <label key={s.name}><span className="plot-param">{s.label || s.name}<b>{short(value)}{unit}</b></span><input type="range" min={s.min} max={s.max} step={s.step ?? (s.max - s.min) / 100} value={value} aria-label={s.label || `Slider ${s.name}`} aria-valuetext={`${short(value)}${unit}`} onChange={e => { const n = Number(e.target.value); setOver(o => ({ ...o, [s.name]: n })) }} /></label>
      })}
      <div className="plot-presets">
        {plot.presets?.map((r, i) => <Button key={i} type="button" aria-pressed={plot.vars!.every(s => values[s.name] === (r.values[s.name] ?? s.value))} onClick={() => setOver(r.values)}>{r.name}</Button>)}
        <button type="button" className="plot-reset" disabled={!changed} onClick={() => setOver({})}>Reset</button>
      </div>
    </div>}
  </figure>
}
// The same shapes as in lib/plotfigure.ts: circle, square, diamond and cross.
const DOTS = ['M7 4a4 4 0 1 0 8 0a4 4 0 1 0-8 0', 'M7.5 .5h7v7h-7z', 'M11 0l4 4l-4 4l-4-4z', 'M9 0l2 2l2-2l2 2l-2 2l2 2l-2 2l-2-2l-2 2l-2-2l2-2l-2-2z']
// The class lets a theme without colours tell the curves apart by their lines.
export const Swatch = ({ i, dash, dots }: { i: number; dash: boolean; dots?: boolean }) => <svg width="22" height="8" aria-hidden>{dots ? <path d={DOTS[i]} fill={HUES[i]} /> : <line className={`c${i}`} x1="1" x2="21" y1="4" y2="4" stroke={HUES[i]} strokeWidth="2.5" strokeDasharray={dash ? '5 4' : undefined} />}</svg>

/** A few numbers that belong to names. */
function ChartView({ c }: { c: Chart }) {
  const top = Math.max(...c.bars.map(b => Math.abs(b.value))) || 1
  return <div className="chart" role="img" aria-label={`Chart. ${c.title}. ${c.bars.map(b => `${b.name}: ${short(b.value)}`).join(', ')}`}>
    {c.bars.map(b => <Row key={b.name}><span className="name">{b.name}</span><Meter percent={(Math.abs(b.value) / top) * 100} /><span className="value">{short(b.value)}{c.unit}</span></Row>)}
  </div>
}

const nice = (span: number, n: number) => { const raw = span / n, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p; return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p }
const ticks = (a: number, b: number, n: number) => { const s = nice(b - a, n), out: number[] = []; for (let t = Math.ceil(a / s - 1e-9) * s; t <= b + s * 1e-9; t += s) out.push(Math.abs(t) < s * 1e-9 ? 0 : t); return out }
/** The marks of an axis. A logarithmic one has powers of ten, or evenly spaced values if it is short. */
const marks = (r: [number, number], n: number, log?: boolean) => { if (!log) return ticks(...r, n); const a = Math.ceil(Math.log10(r[0]) - 1e-9), b = Math.floor(Math.log10(r[1]) + 1e-9), by = Math.max(1, Math.ceil((b - a + 1) / n)); return b > a ? steps([a, b], b - a).filter((_, i) => i % by === 0).map(e => 10 ** Math.round(e)) : ticks(...r, n) }
const short = (n: number) => (n === 0 ? '0' : Math.abs(n) >= 1e5 || Math.abs(n) < 1e-3 ? n.toExponential(1) : String(Number(n.toPrecision(4))))

export function PlotView({ p, w, base, hidden }: { p: Plot; w: number; base: [number, number]; hidden: number[] }) {
  const id = useId(), h = Math.round(Math.min(340, Math.max(210, w * 0.58))), N = 320, [at, setAt] = useState<number | null>(null)
  const { xs, ys } = useMemo(() => samplePlot(p, N), [p])
  const y = useMemo((): [number, number] => { const now = plotYRange(p, ys); return p.vars ? [Math.min(base[0], now[0]), Math.max(base[1], now[1])] : now }, [p, ys, base])
  const yt = marks(y, 5, p.ylog), L = Math.max(...yt.map(t => short(t).length)) * 7 + 14, B = p.xlabel ? 44 : 26, T = p.ylabel ? 26 : 10, R = 12
  const part = (v: number, [a, b]: [number, number], log?: boolean) => (log ? Math.log(v / a) / Math.log(b / a) : (v - a) / (b - a))
  const X = (v: number) => L + part(v, p.x, p.xlog) * (w - L - R), Y = (v: number) => h - B - part(p.ylog && v <= 0 ? y[0] * 1e-9 : v, y, p.ylog) * (h - B - T)
  const spot = (i: number, v: number) => `${X(xs[i]!).toFixed(1)} ${Math.max(-2000, Math.min(4000, Y(v))).toFixed(1)}`
  /** The stretches of a curve that can be drawn in one piece: a gap or a pole ends one. */
  const runs = (c: number[]) => { const out: number[][] = []; let run: number[] | null = null, last = 0; c.forEach((v, i) => { if (!Number.isFinite(v) || Math.abs(v) > 1e12 || (p.ylog && v <= 0)) { run = null; return } const q = Y(v); if (!run || Math.abs(q - last) > (h - B - T) * 1.2) out.push(run = []); run.push(i); last = q }); return out }
  const path = (c: number[]) => runs(c).map(r => 'M' + r.map(i => spot(i, c[i]!)).join('L')).join('')
  /** The shaded area of a curve, down to a height or across to another curve. */
  const area = (i: number) => {
    const { fill, to } = p.curves[i]!
    if (to === undefined ? fill === undefined || fill === false : hidden.includes(to)) return ''
    const low = to === undefined ? xs.map(() => (typeof fill === 'number' ? fill : 0)) : ys[to]!, top = ys[i]!
    return runs(top.map((v, k) => (Number.isFinite(low[k]) ? v : NaN))).map(r => `M${r.map(k => spot(k, top[k]!)).join('L')}L${[...r].reverse().map(k => spot(k, low[k]!)).join('L')}Z`).join('')
  }
  const shown = p.curves.map((_, i) => i).filter(i => !hidden.includes(i))
  const move = (e: React.PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(), i = Math.round(((e.clientX - r.left - L) / (w - L - R)) * N); setAt(i >= 0 && i <= N ? i : null) }
  const key = (e: React.KeyboardEvent) => { if (e.key === 'Escape') setAt(null); const d = e.key === 'ArrowLeft' ? -4 : e.key === 'ArrowRight' ? 4 : 0; if (!d) return; e.preventDefault(); e.stopPropagation(); setAt(i => Math.max(0, Math.min(N, (i ?? N / 2) + d))) }
  const inX = (v: number) => v >= p.x[0] && v <= p.x[1], inY = (v: number) => v >= y[0] && v <= y[1]
  const right = (v: number) => X(v) > w * 0.7
  return <div className="plot-area">
    <svg width={w} height={h} role="img" tabIndex={0} aria-label={`Plot. ${p.title} ${p.curves.map(c => c.name).join(', ')}`} onPointerMove={move} onPointerDown={move} onPointerLeave={e => { if (e.pointerType === 'mouse') setAt(null) }} onKeyDown={key} onBlur={() => setAt(null)}>
      <defs><clipPath id={id}><rect x={L} y={T} width={Math.max(0, w - L - R)} height={Math.max(0, h - B - T)} /></clipPath></defs>
      {yt.map(t => <g key={t}>{(p.grid || t === 0) && <line x1={L} x2={w - R} y1={Y(t)} y2={Y(t)} stroke={t === 0 ? FAINT : LINE} />}<text x={L - 7} y={Y(t) + 4} textAnchor="end">{short(t)}</text></g>)}
      {marks(p.x, Math.max(4, Math.floor(w / 90)), p.xlog).map(t => <g key={t}>{(p.grid || t === 0) && <line x1={X(t)} x2={X(t)} y1={T} y2={h - B} stroke={t === 0 ? FAINT : LINE} />}<line x1={X(t)} x2={X(t)} y1={h - B} y2={h - B + 4} stroke={FAINT} /><text x={X(t)} y={h - B + 18} textAnchor="middle">{short(t)}</text></g>)}
      {p.xlabel && <text x={(L + w - R) / 2} y={h - 5} textAnchor="middle" className="axis">{p.xlabel}</text>}{p.ylabel && <text x={4} y={14} className="axis">{p.ylabel}</text>}
      <g clipPath={`url(#${CSS.escape(id)})`}>
        {shown.map(i => <path key={i} className="plot-shade" d={area(i)} fill={HUES[i]} />)}
        {p.lines.map((l, i) => l.x !== undefined ? <line key={i} className="plot-ref" x1={X(l.x)} x2={X(l.x)} y1={T} y2={h - B} /> : <line key={i} className="plot-ref" x1={L} x2={w - R} y1={Y(l.y!)} y2={Y(l.y!)} />)}
        {shown.map(i => <path key={i} className={`c${i}`} d={path(ys[i]!)} fill="none" stroke={HUES[i]} strokeWidth="2.5" strokeLinejoin="round" strokeDasharray={p.curves[i]!.dash ? '7 5' : undefined} />)}
        {at !== null && <line x1={X(xs[at]!)} x2={X(xs[at]!)} y1={T} y2={h - B} stroke={INK} strokeWidth="1" opacity=".5" />}{at !== null && shown.map(i => Number.isFinite(ys[i]![at]) && <circle key={i} cx={X(xs[at]!)} cy={Y(ys[i]![at]!)} r="4.5" fill={HUES[i]} stroke={PAPER} strokeWidth="2" />)}
      </g>
      {p.lines.map((l, i) => {
        if (!l.name) return null
        if (l.x !== undefined) return inX(l.x) && <text key={i} x={X(l.x) + (right(l.x) ? -6 : 6)} y={T + 13 + 16 * i} textAnchor={right(l.x) ? 'end' : 'start'} className="tag">{l.name}</text>
        return inY(l.y!) && <text key={i} x={w - R - 4} y={Y(l.y!) < T + 18 ? Y(l.y!) + 16 : Y(l.y!) - 6} textAnchor="end" className="tag">{l.name}</text>
      })}
      {p.points.filter(q => inX(q.x) && inY(q.y)).map((q, i) => <g key={i}><circle cx={X(q.x)} cy={Y(q.y)} r="5" fill={INK} stroke={PAPER} strokeWidth="2" /><text x={X(q.x) + (right(q.x) ? -9 : 9)} y={Y(q.y) < T + 22 ? Y(q.y) + 18 : Y(q.y) - 8} textAnchor={right(q.x) ? 'end' : 'start'} className="tag">{q.name}</text></g>)}
    </svg>
    {at !== null && <div className="plot-readout" style={X(xs[at]!) > L + (w - L - R) / 2 ? { left: L + 6, top: T + 4 } : { right: R + 6, top: T + 4 }}>
      <span>{p.xlabel || 'x'} = <b>{short(xs[at]!)}</b></span>
      {shown.map(i => <span key={i}><Swatch i={i} dash={p.curves[i]!.dash} />{p.curves[i]!.name || 'y'} <b>{Number.isFinite(ys[i]![at]) ? short(ys[i]![at]!) : '–'}</b></span>)}
    </div>}
  </div>
}

const wrap = (s: string, n: number) => { const out: string[] = []; for (const word of s.split(' ')) { const last = out[out.length - 1]; if (last !== undefined && (last + ' ' + word).length <= n) out[out.length - 1] = last + ' ' + word; else out.push(word) } return out }
function layout(d: Diagram, down: boolean, chars: number) {
  const g = new dagre.graphlib.Graph({ multigraph: true })
  g.setGraph({ rankdir: down ? 'TB' : 'LR', nodesep: 26, ranksep: 46, marginx: 4, marginy: 4 }); g.setDefaultEdgeLabel(() => ({}))
  const nodes = d.nodes.map(n => { const lines = wrap(n.label, chars); return { ...n, lines, width: Math.max(...lines.map(l => l.length)) * 8.1 + 28, height: lines.length * 19 + 20 } })
  for (const n of nodes) g.setNode(n.id, { width: n.width, height: n.height })
  d.edges.forEach((e, i) => { const lines = e.label ? wrap(e.label, 18) : []; g.setEdge(e.from, e.to, lines.length ? { width: Math.max(...lines.map(l => l.length)) * 6.9 + 10, height: lines.length * 16, labelpos: 'c' } : {}, String(i)) })
  dagre.layout(g)
  const size = g.graph() as { width?: number; height?: number }
  return { w: size.width ?? 0, h: size.height ?? 0, nodes: nodes.map(n => ({ ...n, ...(g.node(n.id) as { x: number; y: number }) })), edges: d.edges.map((e, i) => ({ ...e, lines: e.label ? wrap(e.label, 18) : [], ...(g.edge({ v: e.from, w: e.to, name: String(i) }) as { points: { x: number; y: number }[]; x?: number; y?: number }) })) }
}
function DiagramView({ d, w }: { d: Diagram; w: number }) {
  const l = useMemo(() => {
    // Left to right only where it fits.
    const wide = d.down ? null : layout(d, false, 16)
    return wide && wide.w <= w ? wide : [22, 15, 11].map(c => layout(d, true, c)).find((x, i) => x.w <= w || i === 2)!
  }, [d, w])
  const scale = Math.max(0.72, Math.min(1, w / l.w))
  return <div className="diagram"><svg width={l.w * scale} height={l.h * scale} viewBox={`0 0 ${l.w} ${l.h}`} role="img" aria-label={`Diagram. ${d.title} ${d.edges.map(e => `${d.nodes.find(n => n.id === e.from)!.label} to ${d.nodes.find(n => n.id === e.to)!.label}${e.label ? `: ${e.label}` : ''}`).join('; ')}`}>
    {l.edges.map((e, i) => {
      const p = e.points, z = p[p.length - 1], y = p[p.length - 2] ?? p[0], len = Math.hypot(z.x - y.x, z.y - y.y) || 1, ux = (z.x - y.x) / len, uy = (z.y - y.y) / len, bx = z.x - ux * 9, by = z.y - uy * 9
      const q = [...p.slice(0, -1), { x: bx, y: by }], path = q.length < 3 ? `M${q[0].x} ${q[0].y}L${bx} ${by}` : `M${q[0].x} ${q[0].y}` + q.slice(1, -1).map((c, k) => { const n = q[k + 2], last = k === q.length - 3; return `Q${c.x} ${c.y} ${last ? n.x : (c.x + n.x) / 2} ${last ? n.y : (c.y + n.y) / 2}` }).join('')
      return <g key={i}><path d={path} fill="none" stroke={SOFT} strokeWidth="1.8" strokeDasharray={e.dash ? '6 5' : undefined} /><path d={`M${z.x} ${z.y}L${bx - uy * 5} ${by + ux * 5}L${bx + uy * 5} ${by - ux * 5}Z`} fill={SOFT} />
        {e.lines.length > 0 && e.x !== undefined && <text x={e.x} y={e.y! - (e.lines.length - 1) * 8 + 4} textAnchor="middle" className="edge">{e.lines.map((t, k) => <tspan key={k} x={e.x} dy={k ? 16 : 0}>{t}</tspan>)}</text>}</g>
    })}
    {l.nodes.map(n => <g key={n.id}><rect x={n.x - n.width / 2} y={n.y - n.height / 2} width={n.width} height={n.height} rx="4" fill={n.strong ? 'var(--blue-soft)' : PAPER} stroke={n.strong ? 'var(--blue)' : FAINT} strokeWidth={n.strong ? 2 : 1.5} /><text x={n.x} y={n.y - (n.lines.length - 1) * 9.5 + 5} textAnchor="middle" className="node">{n.lines.map((t, k) => <tspan key={k} x={n.x} dy={k ? 19 : 0}>{t}</tspan>)}</text></g>)}
  </svg></div>
}
