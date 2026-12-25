import { describe, expect, it } from 'vitest'
import { BLOCK, cleanVisuals, evaluatePlot, formatPlotPromptSpec, formula, formula2, formulaT, isRich, normalizePlot, plotDefaults, plotYRange, readVisual, samplePlot, type Plot } from '../src/lib/visuals'
import { figure, mix, type Paint, type View } from '../src/lib/plotfigure'
import { block } from '../src/lib/drawing'
import { mapText } from '../src/lib/translate'
import { shapeOf } from '../worker/shapes'
import { prompt, type Ask } from '../worker/prompts'

const base = { x: [-3, 3], curves: [{ f: 'x^2', name: 'square' }] }
const gauss = {
  x: [-5, 5], curves: [{ f: 'exp(-(x-mu)^2/(2*sigma^2))', name: 'bell', fill: true }],
  points: [{ x: 'mu', y: 1, name: 'peak' }, { x: 1, y: 'sigma*x', name: 'on' }],
  lines: [{ x: 'mu', name: 'mean' }, { y: 0.5, name: 'half' }],
  vars: [{ name: 'mu', value: 0, min: -2, max: 2, step: 0.1, label: 'mean' }, { name: 'sigma', value: 1, min: 0.2, max: 3, unit: 'm' }],
  presets: [{ name: 'wide', values: { sigma: 99, unknown: 1 } }, { name: 'empty', values: {} }],
}

describe('the plot format', () => {
  it('reads plots written before, unchanged', () => {
    const p = normalizePlot({ title: 'ReLU', ...base, points: [{ x: 1, y: 1, name: 'a' }], lines: [{ x: 0, name: 'zero' }] })!
    expect(p.grid).toBe(true); expect(p.vars).toBeUndefined(); expect(p.presets).toBeUndefined()
    expect(p.points).toEqual([{ x: 1, y: 1, name: 'a' }]); expect(p.lines).toEqual([{ x: 0, name: 'zero' }])
    expect(readVisual('plot', '{"x":[0,1],"curves":[{"f":"x"},],}')?.kind).toBe('plot')
    expect(readVisual('chart', '{"bars":[{"name":"a","value":1}]}')?.kind).toBe('chart')
    expect(readVisual('diagram', '{"nodes":[{"id":"a"},{"id":"b"}],"edges":[{"from":"a","to":"b"}]}')?.kind).toBe('diagram')
  })
  it('takes sliders with longer names, and presets stay within their ranges', () => {
    const p = normalizePlot(gauss)!
    expect(plotDefaults(p)).toEqual({ mu: 0, sigma: 1 }); expect(p.presets).toEqual([{ name: 'wide', values: { sigma: 3 } }])
    expect(p.curves[0].f(1)).toBeCloseTo(Math.exp(-0.5)); expect(p.points[1].y).toBe(1)
  })
  it('moves curves, points and lines with the sliders', () => {
    const p = normalizePlot(gauss)!, q = evaluatePlot(p, { mu: 1, sigma: 2 })
    expect(q.curves[0].f(1)).toBe(1); expect(q.points[0].x).toBe(1); expect(q.points[1].y).toBe(2); expect(q.lines.map(l => l.x ?? l.y)).toEqual([1, 0.5])
    expect(p.points[0].x).toBe(0)
  })
  it('refuses names of the axis, the constants and functions, and repeated ones', () => {
    for (const name of ['x', 'e', 'pi', 'exp', 'max', 'a b', 'a_1']) expect(normalizePlot({ ...base, vars: [{ name, value: 1, min: 0, max: 2 }] })!.vars).toBeUndefined()
    expect(normalizePlot({ ...base, vars: [{ name: 'k', value: 1, min: 0, max: 2 }, { name: 'K', value: 2, min: 0, max: 3 }] })!.vars).toHaveLength(1)
    expect(formula('exp(e*x) + lr', { lr: 1 })!(0)).toBe(2)
  })
  it('keeps only shading that can be drawn', () => {
    const p = normalizePlot({ x: [0, 1], curves: [{ f: 'x', to: 1 }, { f: 'x^2', shade: 0.5 }, { f: '1', to: 7 }] })!
    expect(p.curves.map(c => [c.fill, c.to])).toEqual([[undefined, 1], [0.5, undefined], [undefined, undefined]])
  })
  it('leaves out what cannot be drawn', () => {
    expect(normalizePlot(null)).toBeNull(); expect(normalizePlot({ x: [0, 1], curves: [] })).toBeNull(); expect(normalizePlot({ x: [1, 0], curves: [{ f: 'x' }] })).toBeNull()
    expect(normalizePlot({ x: [0, 1], curves: [{ f: 'a*x' }] })).toBeNull()
  })
  it('shows reference lines and baselines, and does not let a pole flatten the rest', () => {
    const p = normalizePlot({ x: [1, 2], curves: [{ f: 'x+4', fill: true }], lines: [{ y: 10, name: 'top' }] })!, [lo, hi] = plotYRange(p, samplePlot(p).ys)
    expect(lo).toBe(0); expect(hi).toBeGreaterThan(10)
    const pole = normalizePlot({ x: [-1, 1], curves: [{ f: '1/x' }] })!
    expect(plotYRange(pole, samplePlot(pole).ys)[1]).toBeLessThan(100)
  })
})

describe('the one plot specification', () => {
  const ask = (mode: Ask['mode']) => prompt({ mode, lang: 'en', title: 't', labels: [], kind: 'plot' })
  it('is shown by every mode that draws', () => { for (const m of ['chat', 'draw', 'extras', 'lesson'] as const) expect(ask(m)).toContain(formatPlotPromptSpec()) })
  it('has an example that can be drawn', () => {
    const all = [...formatPlotPromptSpec().matchAll(BLOCK)]
    expect(all.length).toBeGreaterThan(2)
    for (const [b] of all) expect(cleanVisuals(b)).toBe(b)
  })
})

describe('formulas of other variables', () => {
  it('reads x and y', () => {
    expect(formula2('x^2 - 2*y')!(3, 2)).toBe(5); expect(formula2('z = a*x*y', { a: 2 })!(3, 4)).toBe(24); expect(formula2('f(x, y) = if(x<y, max(x,y), -1)')!(1, 5)).toBe(5)
    expect(formula2('exp(-(x^2+y^2))')!(0, 0)).toBe(1); expect(formula2('7')!(1, 1)).toBe(7)
  })
  it('reads t, and an angle as theta', () => {
    expect(formulaT('2t + 1')!(3)).toBe(7); expect(formulaT('r = 1 + cos(theta)')!(0)).toBe(2); expect(formulaT('x(t) = θ')!(4)).toBe(4); expect(formulaT('a*t', { a: 3 })!(2)).toBe(6)
    expect(formulaT('theta*t', { theta: 5 })!(2)).toBe(10)
  })
  it('refuses everything else, and never runs code', () => {
    for (const bad of ['alert(1)', 'x.constructor', 'constructor(x)', 'z+1', 'x+', '', 'xy', 't']) expect(formula2(bad)).toBeNull()
    for (const bad of ['x', 'y*t', 'this', 't;t', 'a*t']) expect(formulaT(bad)).toBeNull()
    expect(formula('y')).toBeNull(); expect(formula('t')).toBeNull()
  })
})

const circle = { parametric: [{ x: 'a*cos(t)', y: 'sin(t)', t: [0, '2*pi'], name: 'Ellipse' }], vars: [{ name: 'a', value: 1, min: 1, max: 5 }], presets: [{ name: 'Flat', values: { a: 4 } }] }
const saddle = (mode?: string, more = {}) => ({ surface: { f: 'x^2 + a*y^2', x: [-3, 3], y: [-2, 2], mode, zlabel: 'height' }, vars: [{ name: 'a', value: -1, min: -2, max: 2 }], ...more })
describe('plots of other forms', () => {
  it('surface, contour and heatmap', () => {
    for (const mode of ['surface', 'contour', 'heatmap'] as const) { const p = normalizePlot(saddle(mode))!; expect(p.surface).toMatchObject({ mode, zlabel: 'height', x: [-3, 3], y: [-2, 2] }); expect([p.x, p.y]).toEqual([[-3, 3], [-2, 2]]); expect(p.curves).toEqual([]) }
    const p = normalizePlot(saddle())!; expect(p.surface!.mode).toBe('surface'); expect(p.surface!.f(2, 1)).toBe(3); expect(evaluatePlot(p, { a: 2 }).surface!.f(2, 1)).toBe(6); expect(p.surface!.f(2, 1)).toBe(3)
    expect(normalizePlot({ surface: { f: 'x+y', x: [0, 1] } })).toBeNull(); expect(normalizePlot({ surface: { f: 'x+q', x: [0, 1], y: [0, 1] } })).toBeNull(); expect(normalizePlot({ surface: { f: 'sqrt(-1-x^2-y^2)', x: [0, 1], y: [0, 1] } })).toBeNull()
  })
  it('parametric curves, whose axis follows the sliders', () => {
    const p = normalizePlot(circle)!; expect(p.parametric![0].t[1]).toBeCloseTo(2 * Math.PI); expect(p.auto).toBe(true); expect(p.x[1]).toBeGreaterThan(1); expect(p.x[1]).toBeLessThan(1.3); expect(p.presets).toHaveLength(1)
    const q = evaluatePlot(p, { a: 4 }); expect(q.parametric![0].x(0)).toBe(4); expect(q.x[1]).toBeGreaterThan(4)
    expect(evaluatePlot(normalizePlot({ ...circle, x: [-2, 2] })!, { a: 4 }).x).toEqual([-2, 2])
    expect(normalizePlot({ parametric: [{ x: 'cos(t)', y: 'sin(t)' }] })).toBeNull(); expect(normalizePlot({ parametric: [{ x: 'cos(x)', y: 'sin(t)', t: [0, 1] }] })).toBeNull()
  })
  it('polar curves', () => {
    const p = normalizePlot({ polar: [{ r: '1 + k*cos(theta)', name: 'c' }], vars: [{ name: 'k', value: 1, min: 0, max: 2 }] })!
    expect(p.polar![0].t).toEqual([0, 2 * Math.PI]); expect(p.polar![0].r(0)).toBe(2); expect(evaluatePlot(p, { k: 2 }).polar![0].r(0)).toBe(3)
    expect(normalizePlot({ polar: [{ r: 'x', t: [0, 1] }] })).toBeNull()
  })
  it('data points, also with sliders and one formula for all', () => {
    const p = normalizePlot({ scatter: [{ x: [1, '2', 3], y: [2, 4, 'k*x'], name: 'd' }, { x: [0, 1, 2], y: 'k^x', mode: 'stem' }], vars: [{ name: 'k', value: 2, min: 0, max: 3 }] })!
    expect(p.scatter![0]).toMatchObject({ mode: 'markers', x: [1, 2, 3], y: [2, 4, 6] }); expect(p.scatter![1]).toMatchObject({ mode: 'stem', y: [1, 2, 4] })
    expect(evaluatePlot(p, { k: 3 }).scatter!.map(d => d.y)).toEqual([[2, 4, 9], [1, 3, 9]])
    expect(normalizePlot({ scatter: [{ x: [1, null, 3], y: [1, 2, 3], mode: 'lines+markers' }] })!.scatter![0]).toEqual({ name: '', mode: 'lines+markers', x: [1, 3], y: [1, 3] })
    expect(normalizePlot({ scatter: [{ x: [1, 2], y: [1] }] })).toBeNull(); expect(normalizePlot({ scatter: [{ x: [], y: [] }] })).toBeNull()
  })
  it('goes together with curves, which then need no range', () => {
    const p = normalizePlot({ curves: [{ f: 'x' }], scatter: [{ x: [0, 10], y: [0, 90] }] })!
    expect(p.x[0]).toBeLessThan(0); expect(p.x[1]).toBeGreaterThan(10); expect(plotYRange(p, samplePlot(p).ys)[1]).toBeGreaterThan(90)
    expect(normalizePlot({ curves: [{ f: 'foo(x)' }], scatter: [{ x: [0], y: [0] }] })).toBeNull(); expect(isRich(p)).toBe(true); expect(isRich(normalizePlot(base)!)).toBe(false)
  })
  it('logarithmic axes, only where they are possible', () => {
    const p = normalizePlot({ x: [0.01, 100], curves: [{ f: 'x^2' }], xlog: true, ylog: true })!, { xs, ys } = samplePlot(p, 4), [lo, hi] = plotYRange(p, ys)
    expect(p).toMatchObject({ xlog: true, ylog: true }); xs.forEach((x, i) => expect(x).toBeCloseTo([0.01, 0.1, 1, 10, 100][i])); expect(lo).toBeGreaterThan(0); expect(lo).toBeLessThan(1e-4); expect(hi).toBeGreaterThan(1e4)
    const q = normalizePlot({ x: [0, 5], y: [-1, 5], curves: [{ f: '-x' }], xlog: true, ylog: true })!; expect(q.xlog).toBeUndefined(); expect(q.ylog).toBeUndefined(); expect(q.y).toEqual([-1, 5])
    expect(normalizePlot({ x: [0, 5], y: [0, 5], curves: [{ f: 'x' }], ylog: true })).toMatchObject({ ylog: true, y: undefined })
    expect(normalizePlot({ surface: { f: 'x*y', x: [0.1, 1], y: [0, 1] }, xlog: true, ylog: true })!.ylog).toBeUndefined()
  })
  it('keeps t and y free for sliders only where they mean nothing else', () => {
    const vars = [{ name: 't', value: 1, min: 0, max: 2 }, { name: 'y', value: 1, min: 0, max: 2 }]
    expect(normalizePlot({ ...base, vars })!.vars).toHaveLength(2); expect(normalizePlot({ ...circle, vars: [...circle.vars, ...vars] })!.vars!.map(v => v.name)).toEqual(['a', 'y']); expect(normalizePlot(saddle('contour', { vars: [...circle.vars, ...vars] }))!.vars!.map(v => v.name)).toEqual(['a', 't'])
  })
  it('names are translated, formulas are not', () => {
    const t = mapText('```plot\n' + JSON.stringify({ ...saddle(), scatter: [{ x: [1], y: [1], name: 'point' }] }) + '\n```', s => s.toUpperCase())
    expect(t).toContain('HEIGHT'); expect(t).toContain('POINT'); expect(t).toContain('x^2 + a*y^2')
  })
  it('the AI on a device keeps its simple drawing', () => {
    const b = block('plot', '{"title":"t","x":[0,1],"curves":[{"name":"a","f":"x"}]}')!; expect(readVisual('plot', b.split('\n')[1])).toMatchObject({ plot: { simple: true } })
  })
})

describe('the figure for Plotly', () => {
  const c: Paint = { ink: '#1a2138', soft: '#595e6e', faint: '#9a968a', grid: '#e4e9f4', paper: '#fffefa', font: 'F', hues: ['#257de0', '#f47230', '#00b894', '#8a5bd6'], gray: false }, view: View = { w: 600, h: 340, hidden: [], touch: false, gl: true }
  const fig = (spec: object, v: Partial<View> = {}, paint = c) => { const p = normalizePlot(spec)!; return figure(p, p, paint, { ...view, ...v }) as { data: any[]; layout: any } }
  const kinds = (f: { data: any[] }) => f.data.map(d => d.type)
  it('has the right kind for every form', () => {
    expect(kinds(fig(saddle('surface')))).toEqual(['surface']); expect(kinds(fig(saddle('contour')))).toEqual(['contour']); expect(kinds(fig(saddle('heatmap')))).toEqual(['heatmap']); expect(kinds(fig(saddle('surface'), { gl: false }))).toEqual(['contour'])
    expect(kinds(fig(circle))).toEqual(['scatter']); expect(fig(circle).layout.yaxis.scaleanchor).toBe('x')
    expect(kinds(fig({ polar: [{ r: 'cos(t)' }] }))).toEqual(['scatterpolar']); expect(kinds(fig({ polar: [{ r: 'cos(t)' }], scatter: [{ x: [1], y: [1] }] }))).toEqual(['scatter', 'scatter'])
    expect(kinds(fig(saddle('surface', { points: [{ x: 0, y: 0, name: 'saddle' }], parametric: [{ x: 't', y: 't', t: [-9, 9] }] })))).toEqual(['surface', 'scatter3d', 'scatter3d'])
  })
  it('a negative radius points the other way', () => { const d = fig({ polar: [{ r: '-1', t: [0, 1] }] }).data[0]; expect(d.r[0]).toBe(1); expect(d.theta[0]).toBeCloseTo(Math.PI) })
  it('stems stand on the axis', () => { const [stem, dots] = fig({ scatter: [{ x: [1, 2], y: [3, 4], mode: 'stem' }] }).data; expect(stem.y).toEqual([0, 3, null, 0, 4, null]); expect(dots.mode).toBe('markers') })
  it('no line goes across a pole, and a parabola has no gap', () => { const at = (f: string) => fig({ x: [-1, 1.001], curves: [{ f }] }).data[0].y.slice(1, -1).filter((v: unknown) => v === null).length; expect(at('1/x')).toBeGreaterThan(0); expect(at('x^2')).toBe(0) })
  it('shades every stretch by itself, and not what is hidden', () => {
    const spec = { x: [-1, 1], curves: [{ f: 'if(abs(x)<0.2, 1/0, 1)', fill: true }, { f: 'x', to: 0 }] }
    expect(fig(spec).data.filter(d => d.fill === 'tonexty')).toHaveLength(4); expect(fig(spec, { hidden: [0] }).data).toHaveLength(1)
  })
  it('gives logarithmic axes their powers', () => { const { layout } = fig({ x: [1, 1000], curves: [{ f: 'x' }], xlog: true, lines: [{ x: 10, name: 'ten' }] }); expect(layout.xaxis).toMatchObject({ type: 'log' }); expect(layout.xaxis.range[1]).toBeCloseTo(3); expect(layout.annotations[0].x).toBeCloseTo(1); expect(layout.shapes[0].x0).toBe(10) })
  it('reads no name as HTML', () => { const f = fig({ x: [0, 1], xlabel: '<a href="x">%{x}', curves: [{ f: 'x', name: 'a<b' }] }); expect(JSON.stringify(f)).not.toContain('<a'); expect(f.data[0].name).toBe('a&lt;b') })
  it('without colours, curves differ in their lines', () => { const d = fig({ x: [0, 1], curves: [{ f: 'x' }, { f: '1' }] }, {}, { ...c, gray: true }).data; expect(d.map(t => t.line.dash)).toEqual(['solid', 'dash']); expect(mix('#000', '#ffffff', 0.5)).toBe('rgb(128,128,128)') })
  it('axes never get smaller while a slider moves', () => { const p = normalizePlot({ x: [0, 1], curves: [{ f: 'a*x' }], vars: [{ name: 'a', value: 4, min: 0, max: 9 }] })!, top = (q: Plot) => (figure(q, p, c, view).layout as any).yaxis.range[1]; expect(top(evaluatePlot(p, { a: 1 }))).toBe(top(p)); expect(top(evaluatePlot(p, { a: 8 }))).toBeGreaterThan(top(p)) })
})

describe('the fields that a cloud AI fills in', () => {
  const none = { kind: 'plot', title: 'T', form: 'curves', from: 0, to: 6, low: 0, high: 0, xlabel: 'x', ylabel: 'y', zlabel: '', xlog: false, ylog: false, curves: [], data: [], points: [], lines: [], sliders: [], presets: [] }, curve = (f: string, x = '') => ({ f, x, name: 'c', dash: false, fill: '', until: -1 })
  const read = (o: object) => { const t = shapeOf({ mode: 'draw', kind: 'plot', lang: 'en', title: 't', labels: [] })!.write({ possible: true, drawing: { ...none, ...o } }, true), m = [...t.matchAll(BLOCK)][0], v = readVisual(m[1], m[2]); if (v?.kind !== 'plot') throw new Error(t); return v.plot }
  it('become a plot of every form', () => {
    expect(read({ form: 'surface', curves: [curve('a*x*y')], low: -1, high: 1, zlabel: 'z', sliders: [{ name: 'a', value: 2, min: 0, max: 3, step: 0, label: '', unit: '' }] }).surface!.f(2, 3)).toBe(12)
    expect(read({ form: 'heatmap', curves: [curve('x')], low: -1, high: 1 }).surface!.mode).toBe('heatmap')
    expect(read({ form: 'parametric', curves: [curve('sin(t)', 'cos(t)')] }).parametric![0].x(0)).toBe(1); expect(read({ form: 'polar', curves: [curve('2*t')] }).polar![0].r(2)).toBe(4)
    expect(read({ data: [{ x: '0, 1, 2', y: '1, 2.5, 4', name: 'd', mode: 'stem' }] }).scatter![0]).toMatchObject({ mode: 'stem', y: [1, 2.5, 4] }); expect(read({ data: [{ x: '0,1,2', y: 'max(x,1)', name: 'd', mode: 'markers' }] }).scatter![0].y).toEqual([1, 1, 2])
    expect(read({ from: 1, to: 100, xlog: true, ylog: true, curves: [curve('x^2')] })).toMatchObject({ xlog: true, ylog: true })
  })
})
