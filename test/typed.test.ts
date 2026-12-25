// Answers written with the keyboard: LaTeX presets, saving and syncing, and what the AI gets to see of them.
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
;(globalThis as any).window ??= globalThis
const { ai, askLocal } = vi.hoisted(() => ({ ai: vi.fn(), askLocal: vi.fn() }))
vi.mock('../src/lib/pdf', () => ({ pdfOf: vi.fn(), loadPdf: vi.fn() }))
vi.mock('../src/lib/sync', () => ({ syncSoon: () => {}, openFile: vi.fn() }))
vi.mock('../src/lib/backend', async () => { const { ApiError } = await import('../src/lib/apierror'); return { ApiError, backend: { signedIn: () => true, ai } } })
vi.mock('../src/lib/local', () => ({ askLocal }))
import * as db from '../src/lib/db'
import { askHint, checkWork } from '../src/lib/check'
import { PRACTICE, problemsOf } from '../src/lib/course'
import { emptyProblems, grade, handIn, timeUp } from '../src/lib/exam'
import { applied, formulaAt, insertPreset, nextGap, PRESETS, type Preset } from '../src/lib/latex'
import { merge } from '../src/lib/merge'
import { workedOn } from '../src/lib/separate'
import { flushTyped, saveTyped, typedText, unsaved } from '../src/lib/typed'
import { piecesOf, prompt, type Ask } from '../worker/prompts'
import katex from 'katex'

const preset = (name: string) => PRESETS.flatMap(g => g.list).find(p => p.name === name)!
/** `[` and `]` mark the selection, `|` the cursor. */
const click = (s: string, p: string | Preset) => {
  const a = s.search(/[|[]/), plain = s.replace(/[|[]/, ''), b = s[a] === '[' ? plain.indexOf(']') : a, text = s[a] === '[' ? plain.replace(']', '') : plain
  const c = insertPreset(text, a, b, typeof p === 'string' ? preset(p) : p), out = applied(text, c)
  expect(c.start).toBe(c.end)
  return out.slice(0, c.start) + '|' + out.slice(c.start)
}

describe('LaTeX presets', () => {
  it('get $ signs in normal text and stay bare in a formula', () => {
    expect(click('so |', 'Fraction')).toBe('so $\\frac{|}{}$'); expect(click('so $x = |$', 'Fraction')).toBe('so $x = \\frac{|}{}$')
    expect(click('$$\nx = |\n$$', 'Square root')).toBe('$$\nx = \\sqrt{|}\n$$'); expect(click('$a$ and |', 'Infinity')).toBe('$a$ and $\\infty |$')
    // Formulas that are still being typed count as formulas.
    expect(click('$x |', 'Not equal')).toBe('$x \\neq |'); expect(click('$$\nx |', 'Not equal')).toBe('$$\nx \\neq |'); expect(click('$|$', 'Power')).toBe('$^{|}$')
  })
  it('take the selected text into the first gap, and the cursor goes on to the next', () => {
    expect(click('$[a+b]$', 'Fraction')).toBe('$\\frac{a+b}{|}$'); expect(click('$[a+b]$', 'Square root')).toBe('$\\sqrt{a+b|}$'); expect(click('[$a$]', 'Fraction')).toBe('$\\frac{a}{|}$')
    expect(click('$[x]$', 'Power')).toBe('$x^{|}$'); expect(click('$[a+b]$', 'Power')).toBe('${a+b}^{|}$'); expect(click('$[\\pi]$', 'Subscript')).toBe('$\\pi_{|}$')
    expect(click('[x]', 'Formula in the text')).toBe('$x|$')
  })
  it('never swallow text that fits into no formula', () => {
    expect(click('[a $b$ c] d', 'Fraction')).toBe('a $b$ c$\\frac{|}{}$ d'); expect(click('[a\n\nb]', 'Square root')).toBe('a\n\nb$\\sqrt{|}$')
  })
  it('put the cursor where the person goes on', () => {
    expect(click('$|$', 'Limit')).toBe('$\\lim_{x \\to |}$'); expect(click('$|$', 'Integral')).toBe('$\\int_{|}^{}$'); expect(click('$|$', 'Sum')).toBe('$\\sum_{i=1}^{n}|$')
  })
  it('blocks stand on lines of their own', () => {
    expect(click('|', 'Formula on its own line')).toBe('$$\n|\n$$\n'); expect(click('so |\nend', 'Formula on its own line')).toBe('so \n$$\n|\n$$\nend')
    expect(click('|', '2 by 2 matrix')).toBe('$$\n\\begin{pmatrix} | & {} \\\\ {} & {} \\end{pmatrix}\n$$\n'); expect(click('$A = |$', '2 by 2 matrix')).toBe('$A = \\begin{pmatrix} | & {} \\\\ {} & {} \\end{pmatrix}$')
    expect(click('$a|b$', 'Formula on its own line')).toBe('$ab$\n$$\n|\n$$\n')
  })
  it('every one can be shown, alone and on its button', () => {
    for (const p of PRESETS.flatMap(g => g.list)) { katex.renderToString(p.show ?? p.tex, { throwOnError: true }); katex.renderToString(p.tex.replace('▮', ''), { throwOnError: true }) }
  })
  it('Tab goes through the gaps and then out of the formula, and is free elsewhere', () => {
    const t = 'a $\\frac{x}{}$ b', first = t.indexOf('x') + 1, second = nextGap(t, first)!
    expect(t.slice(0, second)).toBe('a $\\frac{x}{'); expect(nextGap(t, second)).toBe(t.indexOf(' b')); expect(nextGap(t, t.length)).toBeNull(); expect(nextGap(t, 0)).toBeNull(); expect(nextGap('$x', 2)).toBeNull()
    expect(formulaAt('$a$ b $c$', 4)).toBeNull(); expect(formulaAt('x $$ y\n\nz', 9)).toBeNull()
  })
})

let n = 0
const course = { id: 'c', title: 'C', lang: 'en' as const, moodleKey: null, createdAt: 1, importedAt: 1 }
const marker = (id: string) => ({ id, label: id, title: 'Kernels', points: 4, page: 1, y: 0 })
const file = { id: 'f', courseId: 'c', path: 'f', name: 'Practice', folder: '', order: 0, sha: 's', size: 1, mime: PRACTICE, category: 'exercise' as const, forId: null, markers: [marker('1'), marker('2')], bands: [] }
const [one, two] = problemsOf(file)
const answer = { score: 4, good: [], wrong: [], summary: 'fine', model: 'm', marks: [] }
beforeEach(async () => {
  ai.mockReset(); ai.mockResolvedValue(answer); askLocal.mockReset(); askLocal.mockResolvedValue({ text: 'Think.', model: 'device:m' })
  db.openAccount(`typed${++n}`); await db.put('course', course); await db.put('file', file)
  await db.put('typeset', ...[one, two].map(p => ({ id: p.key, courseId: 'c', sha: 's', solutionSha: 's', text: 'Compute the value of x in the equation.', solution: 'It is 2.', images: [], doubt: false, model: 'm', at: 1 })))
})

describe('saving', () => {
  it('keeps the last of many quick changes, and it can be read before it is saved', async () => {
    for (const s of ['$', '$x', '$x$']) saveTyped(one.key, 'c', s)
    expect(unsaved(one.key)).toBe(true); expect(await typedText(one.key)).toBe('$x$'); expect(await flushTyped()).toBe(true); expect(unsaved(one.key)).toBe(false)
    expect(await db.get('typed', one.key)).toMatchObject({ id: one.key, courseId: 'c', text: '$x$' }); expect((await db.dirtyRows(99)).some(r => r.kind === 'typed')).toBe(true)
  })
  it('stays with the account it was typed in', async () => {
    const mine = db.account(); saveTyped(one.key, 'c', 'mine'); db.openAccount(mine + 'x'); expect(await typedText(one.key)).toBe('')
    await vi.waitFor(async () => { db.openAccount(mine); expect((await db.get('typed', one.key))?.text).toBe('mine') })
  })
  it('of two devices, the later change counts on both', () => {
    const rec = (text: string, at: number) => ({ id: 'k', courseId: 'c', text, at }), a = rec('old', 1), b = rec('new', 2)
    expect(merge('typed', a, b)).toEqual({ data: b, dirty: false }); expect(merge('typed', b, a)).toEqual({ data: b, dirty: true })
  })
  it('counts as work on the problem, so its sheet is not taken apart', async () => {
    saveTyped(one.key, 'c', 'x'); saveTyped(two.key, 'c', ' '); await flushTyped(); expect([...await workedOn('c')]).toEqual([one.key])
  })
})

describe('checking', () => {
  it('a typed answer is enough, without any ink', async () => {
    await expect(checkWork(course, one, [], null)).rejects.toThrow('empty'); expect(ai).not.toHaveBeenCalled()
    saveTyped(one.key, 'c', '$x = 2$')
    expect(await checkWork(course, one, [], null)).toMatchObject({ problemId: one.key, score: 4 }); expect(ai.mock.calls[0][0]).toMatchObject({ mode: 'check', typed: '$x = 2$', labels: [] })
  })
  it('hints know it too, from the cloud and on the device', async () => {
    saveTyped(one.key, 'c', '$x = 3$'); ai.mockResolvedValue({ text: 'Look again.', model: 'm' })
    await askHint(course, one, [], null); expect(ai.mock.calls[0][0]).toMatchObject({ mode: 'hint', typed: '$x = 3$' })
    await askHint(course, one, [], null, 'device'); expect(askLocal.mock.calls[0][1]).toContain('$x = 3$')
  })
  it('the AI gets it next to the pages, and rules for it only if there is one', () => {
    const ask = (a: Partial<Ask>) => ({ mode: 'check', lang: 'en', title: 't', labels: ["STUDENT'S WORK"], ...a }) as Ask, all = JSON.stringify(piecesOf(ask({ typed: 'my proof' }), ['IMG']))
    expect(all).toContain("STUDENT'S TYPED ANSWER (check this)"); expect(all).toContain('my proof'); expect(all).toContain('IMG'); expect(prompt(ask({}))).not.toContain('TYPED'); expect(prompt(ask({ mode: 'hint', typed: 'x' }))).toContain('counts like handwriting')
  })
})

describe('exams', () => {
  const attempt = { id: 'a', courseId: 'c', file, minutes: 1, startedAt: 1, used: 0, since: 1, pauses: 0, state: 'running' as const, frozen: false, marks: {}, at: 1 }
  it('grade what was typed in time, and separately what came later', async () => {
    await db.put('attempt', attempt); saveTyped('e:a:1', 'c', 'in time'); await timeUp('a')
    saveTyped('e:a:1', 'c', 'in time and more'); await handIn('a')
    expect((await emptyProblems((await db.get('attempt', 'a'))!)).map(p => p.marker.id)).toEqual(['2'])
    ai.mockResolvedValueOnce({ ...answer, score: 1 }).mockResolvedValueOnce({ ...answer, score: 3 }); await grade('a')
    expect(ai.mock.calls.map(c => [c[0].typed, c[0].exam])).toEqual([['in time', true], ['in time and more', true]])
    expect((await db.get('attempt', 'a'))!.marks).toMatchObject({ 1: { points: 1, late: { points: 3 } }, 2: { empty: true } })
  })
})

it('aka sees it only if it may look at the screen', async () => {
  const g = globalThis as any; g.document ??= { querySelectorAll: () => [] }
  const { gather } = await import('../src/lib/tutor'), at = { kind: 'problem', fileId: 'f', markerId: '1' } as const
  saveTyped(one.key, 'c', 'my typed proof')
  const k = await gather(course, at, 'Is this right?', [], true); expect(k.context).toContain('my typed proof'); expect(k.brief).toContain('my typed proof'); expect(k.saw).toContain('your typed answer')
  expect((await gather(course, at, 'Is this right?', [], false)).context).not.toContain('my typed proof')
})
