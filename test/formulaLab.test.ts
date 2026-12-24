import { describe, expect, it } from 'vitest'
import katex from 'katex'
import { callouts, evaluate, inspect, plainText, poles, push, readFormula, spread, startValues, toTex, weakest, widen, yRange, type Env } from '../src/lib/formulaLab'

const r = String.raw
const lab = (tex: string) => { const l = readFormula(tex); if (!l) throw new Error('not read: ' + tex); return l }
const at = (tex: string, env: Env, minus = false) => evaluate(lab(tex), env, minus)
const ids = (tex: string) => lab(tex).vars.map(v => v.id)
const titles = (tex: string, env: Env, min = -5, max = 5) => { const l = lab(tex); return callouts(l, { ...startValues(l), ...env }, l.axis, min, max).map(c => c.title) }

describe('reading and calculating', () => {
  const cases: [string, Env, number][] = [
    [r`y = 2x^2 - 3x + 1`, { x: 2 }, 3],
    [r`y = -x^2`, { x: 3 }, -9],
    [r`y = 2^{-x}`, { x: 3 }, 0.125],
    [r`y = 2^{x^{2}}`, { x: 2 }, 16],
    [r`E_{\text{kin}} = \frac{1}{2} m v^2`, { m: 2, v: 3 }, 9],
    [r`E = \frac12 mv^2`, { m: 2, v: 3 }, 9],
    [r`E = 1/2 m v^2`, { m: 2, v: 3 }, 9],
    [r`P = RT/VN`, { R: 6, T: 4, V: 3, N: 2 }, 4],
    [r`T = 2\pi\sqrt{\frac{L}{g}}`, { L: 9.81, g: 9.81 }, 2 * Math.PI],
    [r`y = \sqrt[3]{x}`, { x: -8 }, -2],
    [r`y = x^{1/3}`, { x: -8 }, -2],
    [r`x(t) = A\,e^{-\gamma t}\cos(\omega t + \varphi)`, { A: 2, '\\gamma': 1, t: 1, '\\omega': 2, '\\varphi': 0 }, 2 * Math.exp(-1) * Math.cos(2)],
    [r`y = \sin 2\pi f t`, { f: 1, t: 0.25 }, 1],
    [r`y = \sin\frac{2\pi}{T} t`, { T: 4, t: 1 }, 1],
    [r`y = \sin x \cos x`, { x: 1 }, Math.sin(1) * Math.cos(1)],
    [r`y = \sin^2 x + \cos^2(x)`, { x: 0.7 }, 1],
    [r`y = \sin^{-1}(x)`, { x: 1 }, Math.PI / 2],
    [r`y = \ln x + \log_2 8 + \log_{10}(100) + x`, { x: 1 }, 6],
    [r`y = \exp\left(-\frac{(x-\mu)^2}{2\sigma^2}\right)`, { x: 3, '\\mu': 1, '\\sigma': 1 }, Math.exp(-2)],
    [r`\sigma(z) = \dfrac{1}{1 + e^{-z}}`, { z: 0 }, 0.5],
    [r`P(X=k) = \frac{\lambda^k e^{-\lambda}}{k!}`, { '\\lambda': 2, k: 3 }, 8 * Math.exp(-2) / 6],
    [r`P(X = k) = \binom{n}{k} p^k (1-p)^{n-k}`, { n: 4, k: 2, p: 0.5 }, 0.375],
    [r`y = |x - 3| + \left|x\right|`, { x: 1 }, 3],
    [r`y = \max(0, x)`, { x: -4 }, 0],
    [r`y = a_1 x + a_{2}`, { x: 2, a_1: 0, 'a_{1}': 3, 'a_{2}': 1 }, 7],
    [r`\Delta x = v_0 \Delta t`, { 'v_{0}': 2, '\\Delta t': 4 }, 8],
    [r`y = 1{,}5 x`, { x: 2 }, 3],
    [r`y = x \sin 30^\circ`, { x: 1 }, 0.5],
    [r`R^2 = 1 - \frac{SSR}{SST}`, { '\\mathrm{SSR}': 1, '\\mathrm{SST}': 4 }, 0.75],
    [r`f(x) = x^2, \quad x \in \mathbb{R}`, { x: 3 }, 9],
    [r`\begin{aligned} f(x) &= x^2 \\ g(x) &= x \end{aligned}`, { x: 3 }, 9],
    [r`\boxed{y = \cot x}`, { x: Math.PI / 4 }, 1],
  ]
  it.each(cases)('%s', (tex, env, want) => expect(at(tex, env)).toBeCloseTo(want, 9))

  it('leaves out what it cannot read for sure', () => {
    for (const tex of [r`\int_0^1 x\,dx = \frac{1}{2}`, r`y = \sum_{i=1}^n x_i`, r`y' = \frac{dy}{dx}`, r`F = m\vec{a}`, r`y = w^T x + b`, r`y = w^\top x`, r`P(A|B) = \frac{P(B|A)P(A)}{P(B)}`, r`g(x) = f(x) + 1`, r`y = \Phi(x + 1)`, r`x > 0`, r`a \le b + c`, r`f(x) = \begin{cases} 1 & x > 0 \\ 0 & x \le 0 \end{cases}`, r`z = e^{i\varphi}`, r`v = 9.81\,\text{m}`, r`g = 9.81`, r`f(0) = 1`, 'x', r`y = x`, r`y = (x`, r`y = \frac{x}`, '', '=', r`x = \cos x`, r`E[X] = \mu`, r`y = \constructor x`, r`y = __proto__ + x`, 'y = x^23'])
      expect(readFormula(tex), tex).toBeNull()
  })
  it('never runs a formula as code', () => { expect(readFormula('y = alert(1)')).toBeNull(); expect(readFormula('y = x; process.exit()')?.vars.map(v => v.id) ?? ['x']).toEqual(['x']) })
})

describe('variables', () => {
  it('finds the axis and gives the rest a slider', () => {
    expect(lab(r`f(x) = a x^2 + b`).axis).toBe('x')
    expect(lab(r`x(t) = x_0 + v t`)).toMatchObject({ axis: 't', name: 'x(t)' })
    expect(lab(r`P(V) = \frac{nRT}{V}`).axis).toBe('V')
    expect(ids(r`A e^{-\lambda t} = N`)).toEqual(['A', '\\lambda', 't'])
  })
  it('starts where the formula works, inside the range of its slider', () => {
    for (const tex of [r`x = \frac{-b \pm \sqrt{b^2-4ac}}{2a}`, r`y = \frac{1}{a-b} + x`, r`y = \ln(a - b) x`, r`y = a^x`, r`H = -p\log_2 p - (1-p)\log_2(1-p)`, r`T = 2\pi\sqrt{\frac{L}{g}}`]) {
      const l = lab(tex); expect(Number.isFinite(evaluate(l, startValues(l))), tex).toBe(true)
      for (const v of l.vars) { expect(v.min).toBeLessThan(v.max); expect(v.value).toBeGreaterThanOrEqual(v.min); expect(v.value).toBeLessThanOrEqual(v.max) }
    }
  })
  it('names them without LaTeX', () => { expect(plainText('\\omega_{0}')).toBe('ω₀'); expect(plainText('\\Delta t')).toBe('Δt'); expect(plainText('\\mathrm{SSR}')).toBe('SSR'); expect(plainText('E_{\\text{kin}}')).toBe('E_kin') })
})

describe('equations with more than a name on the left', () => {
  it('solves for one variable', () => {
    expect(lab('PV = nRT')).toMatchObject({ name: 'P' }); expect(at('PV = nRT', { V: 2, n: 1, R: 8, T: 3 })).toBe(12)
    const l = lab(r`ax + b = 0`); expect(l.name).toBe('x'); expect(evaluate(l, { a: 2, b: 4 })).toBe(-2)
  })
  it('turns an equation around when the result is on the right', () => { expect(lab('a^2 + b^2 = c^2').name).toBe('c^2'); expect(at('a^2 + b^2 = c^2', { a: 3, b: 4 })).toBe(25) })
  it('looks for zeros when nothing can be solved', () => { expect(at('x^2 - 5x + 6 = 0', { x: 2 })).toBe(0); expect(lab('x^2 - 5x + 6 = 0').notes.join()).toContain('crosses 0') })
  it('keeps both branches of a plus-minus', () => { const t = r`x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}`, env = { a: 1, b: -5, c: 6 }; expect(lab(t).two).toBe(true); expect(at(t, env)).toBe(3); expect(at(t, env, true)).toBe(2) })
})

describe('writing', () => {
  it('gives LaTeX that means the same and that KaTeX can draw', () => {
    for (const [tex] of [[r`y = -(a - b) - (c - x)`], [r`y = \frac{-b - \sqrt[3]{x}}{2^{-x}}`], [r`y = (a+b)(x-1)^2`], [r`y = (2^x)^3 + |x| + \ln(x^2) + x!`], [r`y = a - (-x)`]]) {
      const l = lab(tex), env = { a: 2, b: 3, c: 5, x: 2 }
      expect(evaluate(lab('y = ' + toTex(l.expr)), env), tex).toBeCloseTo(evaluate(l, env), 9)
      for (const t of [toTex(l.expr), toTex(l.expr, { ...env, a: -2, b: 1.2e9 })]) expect(() => katex.renderToString(t, { throwOnError: true })).not.toThrow()
    }
    expect(toTex(lab('y = a^x').expr, { a: -2, x: 2 })).toBe('{\\left(-2\\right)}^{2}')
  })
})

describe('breaking it', () => {
  const inverse = r`y = \frac{a}{x - b}`
  it('names what is not allowed', () => {
    const kinds = (tex: string, env: Env) => inspect(lab(tex), env).issues.map(i => i.kind)
    expect(inspect(lab(inverse), { a: 1, b: 2, x: 2 }).issues).toEqual([{ kind: 'zero', tex: 'x - b' }])
    expect(kinds(r`y = \frac{\sin x}{x}`, { x: 0 })).toEqual(['hole']); expect(kinds(r`y = \sqrt{x} + 1`, { x: -1 })).toEqual(['root']); expect(kinds(r`y = 2\ln x`, { x: 0 })).toEqual(['log'])
    expect(kinds(r`y = x^{0.5} + 1`, { x: -1 })).toEqual(['power']); expect(kinds(r`y = \arcsin(x)`, { x: 2 })).toEqual(['domain']); expect(kinds(r`y = \tan x`, { x: Math.PI / 2 })).toEqual(['zero']); expect(kinds(r`y = 3x^{-1}`, { x: 0 })).toEqual(['zero'])
    expect(kinds(r`y = \frac{x}{10^{-34}}`, { x: 1 })).toEqual([])
  })
  it('finds poles between the samples, touching ones, and holes', () => {
    const xs = (tex: string, env: Env = {}) => poles(lab(tex), env, 'x', -5, 5).map(p => Number(p.x.toFixed(6)))
    expect(xs(inverse, { a: 1, b: 1.2345 })).toEqual([1.2345]); expect(xs(r`y = \frac{1}{x^2 - 2}`)).toEqual([-1.414214, 1.414214]); expect(xs(r`y = \frac{1}{(x-1.01)^2}`)).toEqual([1.01]); expect(xs(r`y = \frac{1}{x^2 + 1}`)).toEqual([]); expect(xs(r`y = \tan x`)).toEqual([-4.712389, -1.570796, 1.570796, 4.712389])
    expect(poles(lab(r`y = \frac{x^2 - 1}{x - 1}`), {}, 'x', -5, 5)).toMatchObject([{ x: 1, hole: true }]); expect(poles(lab(inverse), { a: 1, b: 0 }, 'x', -5, 5)).toMatchObject([{ x: 0, hole: false }])
  })
  it('says what happened to the curve', () => {
    expect(titles(inverse, { b: 2, x: 2 })).toEqual(expect.arrayContaining(['Division by zero', 'Asymptote']))
    expect(titles(r`y = a x^2`, { a: 0 })).toContain('Everything is gone'); expect(titles(r`y = a x + b`, { a: 0 })).toContain('Flat'); expect(titles(r`y = a x^2`, { a: -1 })).toContain('Sign flip')
    expect(titles(r`y = e^{k x}`, { k: 100 })).toContain('Explosive growth'); expect(titles(r`y = e^{k x}`, { k: 1000, x: 5 })).toContain('Too large'); expect(titles(r`y = \sqrt{x - a}`, { a: 100 })).toContain('No curve left'); expect(titles(r`y = \ln(x)`, {})).toContain('Part of the curve is missing')
    expect(titles(r`y = a x + b`, {})).toEqual([])
  })
  it('pushes values further each time and gives the slider room', () => {
    expect([push(2, 'zero'), push(2, 'flip'), push(0, 'flip'), push(2, 'extreme'), push(-100, 'extreme'), push(1e6, 'extreme')]).toEqual([0, -2, -1, 100, -1000, 1e6])
    expect(widen({ min: -10, max: 10 }, 100)).toEqual({ min: -100, max: 100 }); expect(widen({ min: 0, max: 10 }, 42)).toEqual({ min: 0, max: 50 }); expect(widen({ min: 0, max: 10 }, -3)).toEqual({ min: -10, max: 10 })
    expect(weakest(lab(r`y = \frac{a x}{b}`), { a: 1, b: 1, x: 1 })).toBe('b')
  })
  it('keeps the axes calm', () => {
    expect(spread(-5, 5, 400)[200]).toBe(0)
    const [lo, hi] = yRange(spread(-5, 5, 400).map(x => 1 / x)); expect(lo).toBeGreaterThan(-20); expect(hi).toBeLessThan(20)
    const flat = yRange([1e11, 1e11 + 2e-5]); expect(flat[1] - flat[0]).toBeCloseTo(1e11, 0); expect(yRange([NaN, Infinity])).toEqual([-1, 1])
  })
})
