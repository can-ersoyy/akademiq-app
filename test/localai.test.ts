import { beforeEach, describe, expect, it, vi } from 'vitest'

/* The AI on this device without a model: a stand-in for the worker, and everything around it is real. */
const { store, workers, script, me } = vi.hoisted(() => {
  const store = new Map<string, string>(), g = globalThis as any
  g.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
  g.window = g; g.addEventListener ??= () => {}
  store.set('akademiq-local', 'bonsai')
  const me = { online: true, signedIn: true, nav: {} as Record<string, unknown> }
  Object.defineProperty(g, 'navigator', { configurable: true, value: { get onLine() { return me.online }, get deviceMemory() { return me.nav.deviceMemory }, get userAgent() { return me.nav.userAgent ?? '' }, get maxTouchPoints() { return me.nav.maxTouchPoints }, gpu: { requestAdapter: async () => ({ features: { has: () => true } }) } } })
  const workers: any[] = [], script: any[] = []
  g.Worker = class {
    asked: any[] = []; onmessage: any; dead = false; load: any
    constructor() { workers.push(this) }
    postMessage(m: any) { if (m.load) { this.load = m; queueMicrotask(() => this.onmessage({ data: { ready: true, window: m.window } })) } else { this.asked.push(m); const a = script.shift(); queueMicrotask(() => this.onmessage({ data: { ask: m.ask, ...(typeof a === 'string' ? { answer: a } : a) } })) } }
    terminate() { this.dead = true }
  }
  return { store, workers, script, me }
})
vi.mock('../src/lib/backend', () => ({ backend: { signedIn: () => me.signedIn } }))
vi.mock('../src/lib/awake', () => ({ stayAwake: () => () => {} }))

import { fitPrompt, shorten } from '../src/lib/fit'
import { parseForm } from '../src/lib/forms'
import { printText, readFingerprint } from '../src/lib/forensics'
import { askLocal, LoopError, loopIn, looping, onStuck, orCloud, sleep, UseCloud, windowFor, localState, type Stuck, type Way } from '../src/lib/local'
import { loopWatch } from '../src/lib/loop'
import { readPractice } from '../src/lib/parse'
import { problemsText } from '../src/lib/practice'
import { quizForm, quizText, readQuiz } from '../src/lib/quiz'
import { portions } from '../src/lib/translate'

const STUCK = 'The derivative says how fast a function changes. ' + 'It is the slope of the tangent line. '.repeat(12), FINE = 'The derivative says how fast a function changes at one point.'

describe('finding a loop by counting', () => {
  it.each([
    ['a sentence', STUCK],
    ['a word', 'So we get ' + 'very '.repeat(40)],
    ['a paragraph', 'Start.\n\n' + 'First we compute the gradient of the loss with respect to every weight. Then we take a small step against it, and look at the new loss.\n\n'.repeat(4)],
    ['lines with rising numbers', Array.from({ length: 12 }, (_, i) => `${i + 1}. The student learns the topic.`).join('\n')],
    ['two lines in turns', 'We look at the first case now.\nWe look at the other case now.\n'.repeat(6)],
    ['a phrase with small changes', Array.from({ length: 14 }, (_, i) => `The matrix is important because it is used in the field of ${['optics', 'physics', 'biology'][i % 3]} and`).join(' ')],
    ['spaces in a form', '{"title":"A"' + ' '.repeat(400)],
  ])('%s', (_, t) => expect(looping(t)).toBe(true))
  it.each([
    ['an ordinary text', 'Gradient descent looks for a minimum. In every step it goes a little way against the gradient, because the function falls fastest there. If the step is too large, it jumps over the minimum. If it is too small, it takes very long. In practice the step size becomes smaller over time, or it is adapted for each weight, as Adam does. A momentum term helps to get through flat regions, where the gradient says little about the way to go.'],
    ['a table', '| Method | Speed | Memory |\n|--------------------------------|--------------------------------|--------------------------------|\n| SGD | slow | little |\n| Adam | fast | more |'],
    ['a matrix of zeros', '$$\\begin{pmatrix}' + Array.from({ length: 6 }, () => '0 & 0 & 0 & 0 & 0 & 0').join(' \\\\ ') + '\\end{pmatrix}$$'],
    ['the steps of a calculation', Array.from({ length: 9 }, (_, i) => `Step ${i + 1}: the gradient is ${(2 * .8 ** i).toFixed(3)}, so $w_{${i + 1}} = ${(.8 ** i).toFixed(3)} - 0.1 \\cdot ${(2 * .8 ** i).toFixed(3)} = ${(.8 ** (i + 1)).toFixed(3)}$.`).join('\n')],
    ['code with several plots', ['loss', 'gradient', 'weights', 'accuracy'].map(n => `plt.figure(figsize=(8, 4))\nplt.plot(steps, ${n})\nplt.xlabel("step")\nplt.ylabel("${n}")\nplt.grid(True)\nplt.show()`).join('\n')],
    ['a drawing', JSON.stringify({ title: 'Net', nodes: 'abcdefg'.split('').map(id => ({ id, label: `Layer ${id}` })), edges: ['ab', 'bc', 'cd', 'de', 'ef', 'fg', 'ga', 'ac', 'ce'].map(([from, to]) => ({ from, to, label: '' })) })],
    ['multiple choice', Array.from({ length: 6 }, (_, i) => `=== QUESTION ${i + 1} ===\nTYPE: ONE\nWhat is ${i} plus ${i + 3}?\nA) ${2 * i + 1}\nB) ${2 * i + 3}\nC) ${2 * i + 5}\nANSWER: B\nWHY: Because ${i} and ${i + 3} make ${2 * i + 3}.`).join('\n')],
  ])('leaves %s alone', (_, t) => expect(loopIn(t)).toBe(false))
  it('hears it while the answer is being written, long before the end', () => {
    const hears = loopWatch(), all = STUCK + STUCK.slice(50).repeat(5)
    let at = 0
    while (at < all.length && !hears(all.slice(at, at + 4))) at += 4
    expect(at).toBeLessThan(350)
  })
  it('also finds one that ended', () => { const t = STUCK + FINE.repeat(1) + ' And here is something else that comes after it, with enough words of its own to hide it from the end of the text.'; expect(loopIn(t)).toBe(true) })
})

describe('when the model got stuck', () => {
  let asked: Stuck[] = [], ways: Way[] = []
  beforeEach(() => { sleep(); asked = []; ways = []; script.length = 0; workers.length = 0; me.online = me.signedIn = true; me.nav = { deviceMemory: 8 }; store.delete('akademiq-local-window'); vi.spyOn(console, 'warn').mockImplementation(() => {}); return onStuck(async s => { asked.push(s); return ways.shift()! }) })
  it('asks nothing if all is well', async () => { script.push(FINE); expect((await askLocal('s', 'u')).text).toBe(FINE); expect(asked).toEqual([]) })
  it('a second try avoids repetitions more strongly, with the same model', async () => {
    script.push({ loop: true }, FINE); ways.push('retry')
    expect((await askLocal('s', 'u')).text).toBe(FINE)
    expect(asked).toEqual([{ cloud: true, retry: true }]); expect(workers).toHaveLength(1); expect(workers[0].dead).toBe(false)
    expect(workers[0].asked.map((m: any) => m.again)).toEqual([false, true])
  })
  it('a loop that the worker did not stop is found too, and there is only one second try', async () => {
    script.push(STUCK, STUCK); ways.push('retry', 'cancel')
    await expect(askLocal('s', 'u')).rejects.toThrow(LoopError); expect(asked).toEqual([{ cloud: true, retry: true }, { cloud: true, retry: false }])
  })
  it('the cloud does only this task, and only if the person says so', async () => {
    script.push({ loop: true }); ways.push('cloud')
    const by: string[] = []
    expect(await orCloud('device', async b => { by.push(b); return b === 'device' ? (await askLocal('s', 'u')).text : 'from the cloud' })).toBe('from the cloud'); expect(by).toEqual(['device', 'cloud'])
    script.push({ loop: true }); ways.push('cancel')
    await expect(orCloud('device', async b => (b === 'device' ? askLocal('s', 'u') : 'never'))).rejects.toThrow('loop')
    await expect(orCloud('device', async () => { throw new Error('local') })).rejects.toThrow('local')
  })
  it('does not offer the cloud without an account or connection', async () => {
    me.online = false; script.push({ loop: true }, { loop: true }); ways.push('retry')
    // After the second loop nothing is left to choose.
    await expect(askLocal('s', 'u')).rejects.toThrow('loop'); expect(asked).toEqual([{ cloud: false, retry: true }])
  })
  it('asks one question at a time', async () => {
    let open = 0, most = 0
    onStuck(async () => { most = Math.max(most, ++open); await new Promise(r => setTimeout(r, 5)); open--; return 'cloud' })
    script.push({ loop: true }, { loop: true })
    const r = await Promise.allSettled([askLocal('s', 'a'), askLocal('s', 'b')])
    expect(r.every(x => x.status === 'rejected' && x.reason instanceof UseCloud)).toBe(true); expect(most).toBe(1)
  })
  it('never asks for a help on the side, or without a page', async () => {
    script.push({ loop: true }); await expect(askLocal('s', 'u', 400, undefined, 20, { quiet: true })).rejects.toThrow('loop')
    onStuck(async () => 'cloud')(); script.push({ loop: true }); await expect(askLocal('s', 'u')).rejects.toThrow('loop'); expect(asked).toEqual([])
  })
  it('repeating a text that repeats itself is no loop', async () => {
    script.push(STUCK); expect((await askLocal('s', STUCK, 400, undefined, 0, { whole: true })).text).toBe(STUCK.trim()); expect(workers[0].asked[0].guard).toBe(false)
  })
  it('other errors still end the model, and a text that is too long does not', async () => {
    script.push({ error: 'toolong' }); await expect(askLocal('s', 'u')).rejects.toThrow('toolong'); expect(workers[0].dead).toBe(false)
    script.push({ error: 'GPU out of memory' }); await expect(askLocal('s', 'u')).rejects.toThrow('local'); expect(workers[0].dead).toBe(true)
    // The next start takes less memory.
    script.push(FINE); await askLocal('s', 'u'); expect(workers[1].load.window).toBe(2048); expect(localState().window).toBe(2048)
  })
})

describe('the window', () => {
  it('is only large where there is memory for it', () => {
    store.delete('akademiq-local-window')
    const at = (nav: object) => { me.nav = { ...nav }; return windowFor() }
    expect(at({ deviceMemory: 8 })).toBe(4096); expect(at({ deviceMemory: 4 })).toBe(2048)
    expect(at({ userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' })).toBe(2048); expect(at({ userAgent: 'Mozilla/5.0 (Macintosh)', maxTouchPoints: 5 })).toBe(2048); expect(at({ userAgent: 'Mozilla/5.0 (Macintosh)', maxTouchPoints: 0 })).toBe(4096)
    store.set('akademiq-local-window', '1'); expect(at({ deviceMemory: 8 })).toBe(2048); store.delete('akademiq-local-window')
  })
  const count = (t: string) => Math.ceil(t.length / 3), long = 'A sentence about the topic. '.repeat(600)
  it('leaves alone what fits', async () => expect(await fitPrompt({ system: 'rules', user: 'question', max: 400 }, 2048, count)).toEqual({ system: 'rules', user: 'question', max: 400, cut: false }))
  it.each([2048, 4096])('question and answer fit into %i together, and the end of the question stays', async window => {
    const f = await fitPrompt({ system: 'The rules.', user: long + '\n\nExplain: gradient', max: 1800 }, window, count)
    expect(count(f.system) + count(f.user) + f.max).toBeLessThanOrEqual(window - 64); expect(f.cut).toBe(true); expect(f.system).toBe('The rules.')
    expect(f.user).toMatch(/^A sentence/); expect(f.user).toContain('[…]'); expect(f.user).toMatch(/Explain: gradient$/); expect(f.max).toBeGreaterThan(800)
  })
  it('cuts a long system text at its end', async () => {
    const f = await fitPrompt({ system: 'The rules. ' + long, user: 'Why?', max: 500 }, 2048, count)
    expect(f.user).toBe('Why?'); expect(f.system).toMatch(/^The rules\./); expect(count(f.system) + count(f.user) + f.max).toBeLessThanOrEqual(2048 - 64)
  })
  it('refuses to shorten what has to stay whole', async () => { await expect(fitPrompt({ system: 's', user: long, max: 500, whole: true }, 2048, count)).rejects.toThrow('toolong') })
  it('cuts between sentences', () => expect(shorten('One is here. Two is here. Three is here. Four.', 34, 0)).toBe('One is here. Two is here.\n[…]\n'))
  it('long texts are translated in pieces, and no formula is torn apart', () => {
    const t = `First. <m1>$a < b. c$</m1> goes on. ${'Another one here. '.repeat(20)}\nLast`, p = portions(t, 60)
    expect(p.join('')).toBe(t); expect(p.length).toBeGreaterThan(5); expect(p.filter(x => /<m1>/.test(x))).toEqual(p.filter(x => /<\/m1>/.test(x))); expect(portions('Short')).toEqual(['Short'])
  })
})

describe('answers in a form', () => {
  it('repairs formulas that JSON would swallow, and closes what broke off', () => {
    expect(parseForm('{"a":"$\\frac{1}{2} \\nabla f \\theta$ and\\nnow"}')).toEqual({ a: '$\\frac{1}{2} \\nabla f \\theta$ and\nnow' })
    expect(parseForm('{"a":"$\\alpha \\\\beta \\underline{x}$"}')).toEqual({ a: '$\\alpha \\beta \\underline{x}$' })
    expect(parseForm('Sure: {"a":[{"b":1},{"b":')).toEqual({ a: [{ b: 1 }] }); expect(parseForm('no form')).toEqual({})
  })
  it('a quiz follows the same rules as one from the cloud', () => {
    const q = (type: string, question: string, options: string[], answer: string) => ({ type, question, options, answer, why: 'So it is.' })
    const read = readQuiz(quizText(JSON.stringify({ questions: [q('ONE', 'What is $1+1$?', ['A) $1$', 'B) $2$'], 'B'), q('ONE', 'Which one?', ['this', 'that'], 'that'), q('MANY', 'Which are even?', ['2', '3', '4'], 'A, C'), q('TRUE', 'Norms are convex.', [], 'true'), q('NUMBER', 'Half?', [], '0.5'), q('ONE', 'No such letter', ['1', '2'], 'F')] })), false, n => Array.from({ length: n }, (_, i) => i))
    expect(read.map(x => [x.type, x.right ?? x.answer])).toEqual([['one', [1]], ['one', [1]], ['many', [0, 2]], ['true', [0]], ['number', ['0.5']]]); expect(read[0]).toMatchObject({ q: 'What is $1+1$?', options: ['$1$', '$2$'], why: 'So it is.' })
    expect(quizText('=== QUESTION 1 ===')).toBe('=== QUESTION 1 ===')
    expect((quizForm('truth', 4) as any).properties.questions).toMatchObject({ maxItems: 4, items: { properties: { type: { enum: ['TRUE'] } } } })
  })
  it('practice problems keep their result apart', () => {
    const [a, b] = readPractice(problemsText(JSON.stringify({ problems: [{ title: 'One step', points: 4, problem: 'Compute.\nThen stop.', solution: 'It is $0.8$.', result: '0.8' }, { title: 'Proof', points: 3, problem: 'Show it.', solution: 'Clear.', result: '' }] })), false)
    expect(a).toEqual({ title: 'One step', points: 4, text: 'Compute.\nThen stop.', solution: 'It is $0.8$.', result: '0.8' }); expect(b).toMatchObject({ title: 'Proof', result: undefined })
  })
  it('the description of the exams', () => {
    const r = readFingerprint(printText(JSON.stringify({ habits: ['Short parts.'], traps: [{ title: 'Signs | units', text: 'They get lost.' }], likely: [{ topic: 'T2', level: 'high', why: 'In all exams.' }] })), false, [{ id: 'a', title: 'Bayes' }, { id: 'b', title: 'Kernels' }])
    expect(r).toMatchObject({ habits: ['Short parts.'], traps: [{ title: 'Signs / units', text: 'They get lost.' }], likely: [{ topic: { id: 'b' }, level: 'high' }] })
  })
})
