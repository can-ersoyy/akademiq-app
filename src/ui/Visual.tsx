import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react'
import dagre from '@dagrejs/dagre'
import { formula, type Chart, type Diagram, type Plot, type Visual as Any } from '../lib/visuals'

// The first hues of the validated chart palette, in fixed order.
const HUES = ['var(--h0)', 'var(--h1)', 'var(--h2)', 'var(--h3)']
const INK = 'var(--ink)', SOFT = 'var(--soft)', LINE = 'var(--grid)', PAPER = 'var(--paper)', FAINT = 'var(--faint)'

function useWidth() {
  const ref = useRef<HTMLDivElement>(null), [w, setW] = useState(0)
  useLayoutEffect(() => { setW(ref.current?.clientWidth ?? 0) }, [])
  useEffect(() => { const ro = new ResizeObserver(() => setW(ref.current?.clientWidth ?? 0)); ro.observe(ref.current!); return () => ro.disconnect() }, [])
  return [ref, w] as const
}
export default function Visual({ v }: { v: Any }) {
  const [ref, w] = useWidth(), [over, setOver] = useState<Record<string, number>>({})
  // The curves are built anew when a slider moves.
  const plot = useMemo(() => {
    if (v.kind !== 'plot') return null
    if (!v.plot.vars) return v.plot
    const given = { ...Object.fromEntries(v.plot.vars.map(s => [s.name, s.value])), ...over }
    return { ...v.plot, curves: v.plot.curves.map(c => ({ ...c, f: formula(c.raw, given) ?? c.f })) }
  }, [v, over])
  const title = v.kind === 'diagram' ? v.diagram.title : v.kind === 'chart' ? v.chart.title : v.plot.title
  return <figure className="visual"><div ref={ref}>{w > 0 && (v.kind === 'chart' ? <ChartView c={v.chart} /> : plot && <PlotView p={plot} w={w} /> || v.kind === 'diagram' && <DiagramView d={v.diagram} w={w} />)}</div>
    {title && <figcaption>{title}</figcaption>}
    {v.kind === 'plot' && !!v.plot.vars && <div className="sliders">{v.plot.vars.map(s => <label key={s.name}><span>{s.name} = {short(over[s.name] ?? s.value)}</span><input type="range" min={s.min} max={s.max} step={(s.max - s.min) / 100} value={over[s.name] ?? s.value} aria-label={`Slider ${s.name}`} onChange={e => setOver(o => ({ ...o, [s.name]: Number(e.target.value) }))} /></label>)}</div>}
  </figure>
}

/** A few numbers that belong to names. */
function ChartView({ c }: { c: Chart }) {
  const top = Math.max(...c.bars.map(b => Math.abs(b.value))) || 1
  return <div className="chart" role="img" aria-label={`Chart. ${c.title}. ${c.bars.map(b => `${b.name}: ${short(b.value)}`).join(', ')}`}>
    {c.bars.map(b => <div key={b.name} className="row"><span className="name">{b.name}</span><span className="meter"><i style={{ width: `${(Math.abs(b.value) / top) * 100}%` }} /></span><span className="value">{short(b.value)}{c.unit}</span></div>)}
  </div>
}

const nice = (span: number, n: number) => { const raw = span / n, p = 10 ** Math.floor(Math.log10(raw)), f = raw / p; return (f < 1.5 ? 1 : f < 3.5 ? 2 : f < 7.5 ? 5 : 10) * p }
const ticks = (a: number, b: number, n: number) => { const s = nice(b - a, n), out: number[] = []; for (let t = Math.ceil(a / s - 1e-9) * s; t <= b + s * 1e-9; t += s) out.push(Math.abs(t) < s * 1e-9 ? 0 : t); return out }
const short = (n: number) => (n === 0 ? '0' : Math.abs(n) >= 1e5 || Math.abs(n) < 1e-3 ? n.toExponential(1) : String(Number(n.toPrecision(4))))

/** The part of the y-axis worth showing. Poles would otherwise flatten everything else. */
function yRange(p: Plot, all: number[][]): [number, number] {
  if (p.y) return p.y
  const vs = [...all.flat(), ...p.points.map(q => q.y)].filter(Number.isFinite).sort((a, b) => a - b)
  let lo = vs[0], hi = vs[vs.length - 1]
  const a = vs[Math.floor(vs.length * 0.06)], b = vs[Math.floor(vs.length * 0.94)]
  if (hi - lo > 12 * Math.max(b - a, 1e-9) && b > a) { lo = a - (b - a) * 0.3; hi = b + (b - a) * 0.3 }
  if (hi - lo < 1e-9) { lo -= 1; hi += 1 }
  const pad = (hi - lo) * 0.07
  return [lo >= 0 && lo < pad * 2 ? 0 : lo - pad, hi + pad]
}
function PlotView({ p, w }: { p: Plot; w: number }) {
  const id = useId(), h = Math.round(Math.min(340, Math.max(210, w * 0.58))), N = 320, [at, setAt] = useState<number | null>(null)
  const xs = useMemo(() => Array.from({ length: N + 1 }, (_, i) => p.x[0] + ((p.x[1] - p.x[0]) * i) / N), [p])
  const ys = useMemo(() => p.curves.map(c => xs.map(c.f)), [p, xs]), y = useMemo(() => yRange(p, ys), [p, ys])
  const yt = ticks(...y, 5), L = Math.max(...yt.map(t => short(t).length)) * 7 + 14, B = p.xlabel ? 44 : 26, T = p.ylabel ? 26 : 10, R = 12
  const X = (v: number) => L + ((v - p.x[0]) / (p.x[1] - p.x[0])) * (w - L - R), Y = (v: number) => h - B - ((v - y[0]) / (y[1] - y[0])) * (h - B - T)
  const path = (c: number[]) => { let d = '', up = true, last = 0; c.forEach((v, i) => { if (!Number.isFinite(v) || Math.abs(v) > 1e12) { up = true; return } const q = Y(v); if (!up && Math.abs(q - last) > (h - B - T) * 1.2) up = true; d += `${up ? 'M' : 'L'}${X(xs[i]).toFixed(1)} ${Math.max(-2000, Math.min(4000, q)).toFixed(1)}`; up = false; last = q }); return d }
  const named = p.curves.some(c => c.name)
  const move = (e: React.PointerEvent<SVGSVGElement>) => { const r = e.currentTarget.getBoundingClientRect(), i = Math.round(((e.clientX - r.left - L) / (w - L - R)) * N); setAt(i >= 0 && i <= N ? i : null) }
  return <>
    {named && <div className="legend">{p.curves.map((c, i) => <span key={i}><svg width="22" height="8" aria-hidden><line className={`c${i}`} x1="1" x2="21" y1="4" y2="4" stroke={HUES[i]} strokeWidth="2.5" strokeDasharray={c.dash ? '5 4' : undefined} /></svg>{c.name}{at !== null && <b>{Number.isFinite(ys[i][at]) ? short(ys[i][at]) : '–'}</b>}</span>)}{at !== null && <span className="at">{p.xlabel || 'x'} = {short(xs[at])}</span>}</div>}
    <svg width={w} height={h} role="img" aria-label={`Plot. ${p.title} ${p.curves.map(c => c.name).join(', ')}`} onPointerMove={move} onPointerDown={move} onPointerLeave={() => setAt(null)}>
      <defs><clipPath id={id}><rect x={L} y={T} width={w - L - R} height={h - B - T} /></clipPath></defs>
      {yt.map(t => <g key={t}><line x1={L} x2={w - R} y1={Y(t)} y2={Y(t)} stroke={t === 0 ? FAINT : LINE} /><text x={L - 7} y={Y(t) + 4} textAnchor="end">{short(t)}</text></g>)}
      {ticks(...p.x, Math.max(4, Math.floor(w / 90))).map(t => <g key={t}>{t === 0 && <line x1={X(t)} x2={X(t)} y1={T} y2={h - B} stroke={FAINT} />}<line x1={X(t)} x2={X(t)} y1={h - B} y2={h - B + 4} stroke={FAINT} /><text x={X(t)} y={h - B + 18} textAnchor="middle">{short(t)}</text></g>)}
      {p.xlabel && <text x={(L + w - R) / 2} y={h - 5} textAnchor="middle" className="axis">{p.xlabel}</text>}{p.ylabel && <text x={4} y={14} className="axis">{p.ylabel}</text>}
      <g clipPath={`url(#${CSS.escape(id)})`}>
        {p.lines.map((l, i) => <line key={i} x1={X(l.x)} x2={X(l.x)} y1={T} y2={h - B} stroke={SOFT} strokeWidth="1.5" strokeDasharray="4 4" />)}
        {ys.map((c, i) => <path key={i} className={`c${i}`} d={path(c)} fill="none" stroke={HUES[i]} strokeWidth="2.5" strokeLinejoin="round" strokeDasharray={p.curves[i].dash ? '7 5' : undefined} />)}
        {at !== null && <line x1={X(xs[at])} x2={X(xs[at])} y1={T} y2={h - B} stroke={INK} strokeWidth="1" opacity=".5" />}{at !== null && ys.map((c, i) => Number.isFinite(c[at]) && <circle key={i} cx={X(xs[at])} cy={Y(c[at])} r="4.5" fill={HUES[i]} stroke={PAPER} strokeWidth="2" />)}
      </g>
      {p.lines.map((l, i) => l.name && l.x >= p.x[0] && l.x <= p.x[1] && <text key={i} x={X(l.x) + (X(l.x) > w * 0.7 ? -6 : 6)} y={T + 13 + 16 * i} textAnchor={X(l.x) > w * 0.7 ? 'end' : 'start'} className="tag">{l.name}</text>)}
      {p.points.filter(q => q.x >= p.x[0] && q.x <= p.x[1] && q.y >= y[0] && q.y <= y[1]).map((q, i) => <g key={i}><circle cx={X(q.x)} cy={Y(q.y)} r="5" fill={INK} stroke={PAPER} strokeWidth="2" /><text x={X(q.x) + (X(q.x) > w * 0.7 ? -9 : 9)} y={Y(q.y) < T + 22 ? Y(q.y) + 18 : Y(q.y) - 8} textAnchor={X(q.x) > w * 0.7 ? 'end' : 'start'} className="tag">{q.name}</text></g>)}
    </svg></>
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
