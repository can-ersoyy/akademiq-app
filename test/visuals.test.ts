import { describe, expect, it } from 'vitest'
import { BLOCK, cleanVisuals, evaluatePlot, formatPlotPromptSpec, formula, normalizePlot, plotDefaults, plotYRange, readVisual, samplePlot } from '../src/lib/visuals'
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
    const [block] = [...formatPlotPromptSpec().matchAll(BLOCK)]
    expect(cleanVisuals(block[0])).toBe(block[0])
  })
})
