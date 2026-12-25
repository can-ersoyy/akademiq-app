import { isRich, mostOf, plotSeries, plotYRange, samplePlot, steps, trace, type Plot } from './visuals'

/*
 * Turns a plot into a figure for Plotly: its data and its layout. Knows nothing of the page, so it can be tested.
 * What is true of the drawing in SVG is true here too: the same colours, the same ranges, and no line across a pole.
 */

/** The colours of the theme, as they are in styles/tokens.css. */
export interface Paint { ink: string; soft: string; faint: string; grid: string; paper: string; font: string; hues: string[]; /** Without colours, curves differ in their lines and dots. */ gray: boolean }
export interface View { w: number; h: number; hidden: number[]; /** Moved with a finger: a finger scrolls the page. */ touch: boolean; /** Without WebGL, a surface is shown from above. */ gl: boolean }
type O = Record<string, unknown>
export interface PlotFigure { data: O[]; layout: O }
type Range = [number, number]

/** The colour of a curve. On a surface, which has the first colour itself, they start with the second. */
export const hueOf = (p: Plot, i: number) => (i + (p.surface ? 1 : 0)) % 4
/** The page shows through, since a section can have a colour of its own. */
const CLEAR = 'rgba(0,0,0,0)'
const DASHES = ['solid', 'dash', 'dot', 'dashdot'], DOTS = ['circle', 'square', 'diamond', 'x']

/** Plotly reads names as a kind of HTML, and %{...} as a value. */
const safe = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/%\{/g, '% {')
/** One hex colour with a share of another. */
export function mix(a: string, b: string, share: number): string {
  const rgb = (c: string) => { const h = c.trim().replace('#', ''), full = h.length === 3 ? [...h].map(x => x + x).join('') : h; return [0, 2, 4].map(i => parseInt(full.slice(i, i + 2), 16) || 0) }
  const p = rgb(a), q = rgb(b)
  return `rgb(${p.map((v, i) => Math.round(v + (q[i] - v) * share)).join(',')})`
}
const both = (a: Range, b: Range): Range => [Math.min(a[0], b[0]), Math.max(a[1], b[1])]
const axisRange = (r: Range, log?: boolean): Range => (log ? [Math.log10(r[0]), Math.log10(r[1])] : r)
/** What Plotly leaves out. */
const real = (v: number) => (Number.isFinite(v) && Math.abs(v) < 1e12 ? v : null)

/** `first` is the plot before a slider was moved: axes never get smaller than with it, so that a slider visibly changes something. */
export function figure(p: Plot, first: Plot, c: Paint, view: View): PlotFigure {
  const range = (q: Plot) => plotYRange(q, samplePlot(q).ys), y: Range = p.surface ? p.surface.y : both(range(first), range(p))
  const series = plotSeries(p), shown = (i: number) => !view.hidden.includes(i), hue = (i: number) => c.hues[hueOf(p, i)]
  const line = (i: number) => ({ color: hue(i), width: p.surface ? 3.5 : 2.5, dash: c.gray && hueOf(p, i) ? DASHES[hueOf(p, i)] : series[i].dash ? 'dash' : 'solid' })
  const marker = (i: number) => ({ color: hue(i), size: 8, symbol: DOTS[hueOf(p, i)], line: { color: c.paper, width: 1 } })
  const name = (i: number) => safe(series[i].name || (series[i].dots ? 'Data' : `Curve ${i + 1}`))
  const deep = !!p.surface && p.surface.mode === 'surface' && view.gl, round = !!p.polar && !p.curves.length && !p.parametric && !p.scatter && !p.surface
  const xName = safe(p.xlabel || 'x'), yName = safe(p.ylabel || 'y'), zName = safe(p.surface?.zlabel || 'z')
  const data: O[] = []

  // The function of two variables ------------------------------------------------
  let z: Range = [0, 1]
  if (p.surface) {
    const s = p.surface, n = deep ? 60 : 100, xs = steps(s.x, n, p.xlog), ys = steps(s.y, n, p.ylog)
    const grid = (f: (x: number, y: number) => number) => ys.map(b => xs.map(a => real(f(a, b))))
    const now = grid(s.f), numbers = (g: (number | null)[][]) => g.flat().filter((v): v is number => v !== null)
    z = mostOf(numbers(now)) ?? z
    if (p !== first && first.surface) z = both(z, mostOf(numbers(grid(first.surface.f))) ?? z)
    if (z[1] - z[0] < 1e-9) z = [z[0] - 1, z[1] + 1]
    const h0 = c.hues[0], scale = [[0, mix(c.paper, h0, 0.12)], [0.35, mix(c.paper, h0, 0.5)], [0.7, mix(c.paper, h0, 0.92)], [1, mix(h0, c.ink, 0.8)]]
    const colorbar = { title: { text: s.zlabel ? zName : '', side: 'right' }, thickness: 12, outlinewidth: 0, tickfont: { color: c.soft }, exponentformat: 'power' }
    const common = { x: xs, y: ys, z: now, colorscale: scale, colorbar, showscale: !deep || view.w > 480, hovertemplate: `${xName} = %{x:.4~g}<br>${yName} = %{y:.4~g}<br>${zName} = <b>%{z:.4~g}</b><extra></extra>` }
    data.push(deep ? { ...common, type: 'surface', cmin: z[0], cmax: z[1], contours: { z: { show: true, color: mix(c.paper, c.ink, 0.6), width: 1, start: z[0], end: z[1], size: (z[1] - z[0]) / 12 } }, lighting: { ambient: 0.8, diffuse: 0.4, specular: 0.05, roughness: 0.9 } }
      : s.mode === 'heatmap' ? { ...common, type: 'heatmap', zmin: z[0], zmax: z[1], zsmooth: 'best' }
        : { ...common, type: 'contour', zmin: z[0], zmax: z[1], ncontours: 16, line: { color: mix(c.paper, c.ink, 0.6), width: 0.8 } })
  }
  /** Puts a line or dots into the figure, on a surface at its height. */
  const put = (i: number, xs: number[], ys: (number | null)[], look: O, text: string) => {
    const t = { name: name(i), showlegend: true, ...look }
    if (!deep) { data.push({ ...t, type: 'scatter', x: xs.map(real), y: ys, hovertemplate: text }); return }
    const s = p.surface!, up = (z[1] - z[0]) * 0.012
    const at = ys.map((b, k) => (b === null || xs[k] < s.x[0] || xs[k] > s.x[1] || b < s.y[0] || b > s.y[1] ? null : s.f(xs[k], b)))
    data.push({ ...t, type: 'scatter3d', x: xs.map(real), y: ys, z: at.map(v => (v === null || v < z[0] || v > z[1] ? null : v + up)), hovertemplate: `${name(i)}<br>${zName} = %{z:.4~g}<extra></extra>` })
  }

  // Curves of x -------------------------------------------------------------------
  const { xs, ys } = samplePlot(p, 800), high = p.ylog ? Math.log10(y[1] / y[0]) : y[1] - y[0], seen = (v: number) => (p.ylog ? Math.log10(v) : v)
  /** A curve with a gap at every pole. */
  const broken = (vs: number[]) => vs.map((v, k) => (real(v) === null || (p.ylog && v <= 0) || (k > 0 && Math.abs(seen(v) - seen(vs[k - 1])) > high * 1.2 && (seen(v) > seen(y[1]) || seen(v) < seen(y[0]))) ? null : v))
  const cut = ys.map(broken)
  if (!deep) p.curves.forEach(({ fill, to }, i) => {
    if (!shown(i) || (to === undefined ? fill === undefined || fill === false : !shown(to))) return
    const low = to === undefined ? xs.map(() => { const at = typeof fill === 'number' ? fill : 0; return p.ylog && at <= 0 ? y[0] : at }) : cut[to]
    // Every stretch without a gap is filled by itself.
    let run: number[] = []
    const end = () => {
      if (run.length > 1) for (const [k, side] of [low, cut[i]].entries()) data.push({ type: 'scatter', mode: 'lines', x: run.map(j => xs[j]), y: run.map(j => side[j]), line: { width: 0, color: hue(i) }, ...(k ? { fill: 'tonexty', fillcolor: mix(c.paper, hue(i), 1).replace('rgb', 'rgba').replace(')', ',0.16)') } : {}), hoverinfo: 'skip', showlegend: false })
      run = []
    }
    xs.forEach((_, j) => { if (cut[i][j] === null || low[j] === null) end(); else run.push(j) }); end()
  })
  const only = p.curves.length > 0 && !isRich(p)
  p.curves.forEach((_, i) => { if (shown(i)) put(i, xs, cut[i], { mode: 'lines', line: line(i) }, only ? '<b>%{y:.4~g}</b>' : `${name(i)}<br>${xName} = %{x:.4~g}<br>${yName} = %{y:.4~g}<extra></extra>`) })

  // Parametric and polar curves ----------------------------------------------------
  let i = p.curves.length
  for (const q of [...(p.parametric ?? []), ...(p.polar ?? [])]) {
    const k = i++
    if (!shown(k)) continue
    const { t, x, y: b } = trace(q, 800), look = { mode: 'lines', line: line(k), customdata: t }
    if ('r' in q && round) {
      // A negative radius points the other way. Plotly would leave it out.
      const r = t.map(q.r)
      data.push({ ...look, type: 'scatterpolar', thetaunit: 'radians', name: name(k), showlegend: true, r: r.map(v => real(Math.abs(v))), theta: t.map((a, j) => (r[j] < 0 ? a + Math.PI : a)), customdata: t.map((a, j) => [a, r[j]]), hovertemplate: `${name(k)}<br>θ = %{customdata[0]:.3~f}<br>r = <b>%{customdata[1]:.4~g}</b><extra></extra>` })
    } else put(k, x, b.map(real), look, `${name(k)}<br>t = %{customdata:.3~f}<br>${xName} = %{x:.4~g}<br>${yName} = %{y:.4~g}<extra></extra>`)
  }

  // Data --------------------------------------------------------------------------
  for (const d of p.scatter ?? []) {
    const k = i++
    if (!shown(k)) continue
    const foot = p.ylog ? y[0] : 0
    if (d.mode === 'stem' && !deep) data.push({ type: 'scatter', mode: 'lines', x: d.x.flatMap(v => [real(v), real(v), null]), y: d.y.flatMap(v => [real(v) === null ? null : foot, real(v), null]), line: { color: hue(k), width: 2 }, hoverinfo: 'skip', showlegend: false })
    put(k, d.x, d.y.map(real), { mode: d.mode === 'lines+markers' ? 'lines+markers' : 'markers', marker: deep ? { ...marker(k), size: 5 } : marker(k), line: { ...line(k), width: 2 }, cliponaxis: false }, `${name(k)}<br>${xName} = %{x:.4~g}<br>${yName} = <b>%{y:.4~g}</b><extra></extra>`)
  }

  // Labelled dots -------------------------------------------------------------------
  const inside = p.points.filter(q => (q.x >= p.x[0] && q.x <= p.x[1] && q.y >= y[0] && q.y <= y[1]) || round)
  if (inside.length) {
    const right = (v: number) => (p.xlog ? Math.log(v / p.x[0]) / Math.log(p.x[1] / p.x[0]) : (v - p.x[0]) / (p.x[1] - p.x[0])) > 0.7
    const look = { mode: 'markers+text', text: inside.map(q => safe(q.name)), textposition: inside.map(q => (right(q.x) ? 'top left' : 'top right')), textfont: { color: c.ink, size: 13 }, showlegend: false, name: '', marker: { color: c.ink, size: deep ? 5 : 10, line: { color: c.paper, width: 2 } }, cliponaxis: false }
    if (round) data.push({ ...look, type: 'scatterpolar', thetaunit: 'radians', r: inside.map(q => Math.hypot(q.x, q.y)), theta: inside.map(q => Math.atan2(q.y, q.x)), hoverinfo: 'text' })
    else if (deep) data.push({ ...look, type: 'scatter3d', cliponaxis: undefined, x: inside.map(q => q.x), y: inside.map(q => q.y), textposition: 'top center', z: inside.map(q => real(p.surface!.f(q.x, q.y) + (z[1] - z[0]) * 0.03)), customdata: inside.map(q => p.surface!.f(q.x, q.y)), hovertemplate: `%{text}<br>${xName} = %{x:.4~g}<br>${yName} = %{y:.4~g}<br>${zName} = %{customdata:.4~g}<extra></extra>` })
    else data.push({ ...look, type: 'scatter', x: inside.map(q => q.x), y: inside.map(q => q.y), hovertemplate: `%{text}<br>${xName} = %{x:.4~g}<br>${yName} = %{y:.4~g}<extra></extra>` })
  }
  if (deep) for (const t of data) delete t.cliponaxis

  // The frame -----------------------------------------------------------------------
  const layout: O = {
    width: view.w, height: view.h, paper_bgcolor: CLEAR, plot_bgcolor: CLEAR, showlegend: false, hovermode: only ? 'x unified' : 'closest', dragmode: deep ? 'turntable' : view.touch ? false : 'zoom',
    font: { family: c.font, size: 13, color: c.soft }, hoverlabel: { bgcolor: c.paper, bordercolor: c.faint, font: { family: c.font, size: 13, color: c.ink } },
    modebar: { bgcolor: CLEAR, color: c.faint, activecolor: c.ink },
    // A zoom or a turned surface stays when a slider moves.
    uirevision: 'stay',
  }
  const axis = { gridcolor: c.grid, zerolinecolor: c.faint, linecolor: c.faint, tickfont: { color: c.soft }, showgrid: p.grid, exponentformat: 'power' }
  if (deep) {
    const wall = { ...axis, showbackground: false, showspikes: false, nticks: view.w < 480 ? 4 : 6 }, side = (text: string, r: Range, log?: boolean) => ({ ...wall, title: { text }, type: log ? 'log' : 'linear', range: axisRange(r, log) }), far = view.w < 480 ? 1.25 : 1
    layout.margin = { l: 0, r: 0, t: 30, b: 0 }
    layout.scene = { xaxis: side(xName, p.x, p.xlog), yaxis: side(yName, y, p.ylog), zaxis: side(zName, z), aspectmode: 'manual', aspectratio: { x: 1, y: 1, z: 0.75 }, camera: { eye: { x: 1.35 * far, y: -1.35 * far, z: 0.85 * far }, center: { x: 0, y: 0, z: -0.12 } } }
  } else if (round) {
    layout.margin = { l: 40, r: 40, t: 40, b: 30 }
    layout.polar = { bgcolor: CLEAR, angularaxis: { ...axis, thetaunit: 'radians' }, radialaxis: { ...axis, angle: 45, tickangle: 0, rangemode: 'tozero', showline: false } }
  } else {
    layout.margin = { l: p.ylabel ? 58 : 46, r: 14, t: 34, b: p.xlabel ? 48 : 30 }
    const side = (text: string, r: Range, log?: boolean) => ({ ...axis, automargin: true, title: { text: safe(text), standoff: 8 }, type: log ? 'log' : 'linear', range: axisRange(r, log), hoverformat: '.4~g', ticks: 'outside', tickcolor: c.faint, ticklen: 4, ...(log && Math.log10(r[1] / r[0]) >= 2 ? { dtick: Math.ceil(Math.log10(r[1] / r[0]) / 6) } : {}) })
    // A circle looks round, unless the axes measure very different things.
    const wide = (p.x[1] - p.x[0]) / (y[1] - y[0]), square = !p.curves.length && !p.scatter && !p.surface && !p.xlog && !p.ylog && !p.y && wide > 1 / 3 && wide < 3
    layout.xaxis = { ...side(p.xlabel, p.x, p.xlog), ...(only ? { showspikes: true, spikemode: 'across', spikethickness: 1, spikedash: 'solid', spikecolor: c.faint } : {}) }
    layout.yaxis = { ...side(p.ylabel, y, p.ylog), ...(square ? { scaleanchor: 'x', scaleratio: 1 } : {}) }
    const lines = p.lines.filter(l => (l.x !== undefined ? l.x >= p.x[0] && l.x <= p.x[1] : l.y! >= y[0] && l.y! <= y[1])), at = (v: number, log?: boolean) => (log ? Math.log10(v) : v)
    layout.shapes = lines.map(l => ({ type: 'line', layer: p.surface ? 'above' : 'below', line: { color: c.soft, width: 1.5, dash: 'dash' }, ...(l.x !== undefined ? { x0: l.x, x1: l.x, yref: 'paper', y0: 0, y1: 1 } : { y0: l.y, y1: l.y, xref: 'paper', x0: 0, x1: 1 }) }))
    // The names of vertical lines stand below each other.
    layout.annotations = lines.map((l, k) => ({ text: safe(l.name), showarrow: false, font: { color: c.ink, size: 13 }, ...(l.x !== undefined ? { x: at(l.x, p.xlog), yref: 'paper', y: 1, yanchor: 'top', yshift: -18 * k, ...(at(l.x, p.xlog) > at(p.x[0], p.xlog) + (at(p.x[1], p.xlog) - at(p.x[0], p.xlog)) * 0.7 ? { xanchor: 'right', xshift: -4 } : { xanchor: 'left', xshift: 4 }) } : { xref: 'paper', x: 1, xanchor: 'right', y: at(l.y!, p.ylog), yanchor: 'bottom' }) })).filter(a => a.text)
  }
  return { data, layout }
}
