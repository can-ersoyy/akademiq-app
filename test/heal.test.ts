// Broken LaTeX of an answer goes back to the AI, at most three times, and never costs the answer.
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const asked: any[] = [], answers: (string | Error | object)[] = []
const own = vi.hoisted(() => ({ id: undefined as string | undefined }))
const next = () => { const x = answers.shift() ?? ''; if (x instanceof Error) throw x; return typeof x === 'string' ? { text: x, model: 'm', cut: false } : x }
vi.mock('../src/lib/backend', () => ({ backend: { ai: async (a: object) => { asked.push(a); return next() } } }))
vi.mock('../src/lib/local', () => ({ askLocal: async (system: string, user: string) => { asked.push({ system, user }); return next() } }))
vi.mock('../src/lib/own', () => ({ ownFor: () => own.id, PASTE: 'paste' }))
vi.mock('../src/lib/sync', () => ({ syncSoon: vi.fn() }))
import * as db from '../src/lib/db'
import { askHealed, askLocalHealed, healCourse, healTexts, readRepairs, TRIES, wrongParts } from '../src/lib/heal'
import { brokenMaths } from '../src/lib/passage'
import { prompt, WRITING } from '../worker/prompts'
import { MODES } from '../worker/ai'

const BAD = 'Half of it is $\\frac{a}{b$ here.', GOOD = 'Half of it is $\\frac{a}{b}$ here.', ask = { mode: 'explain', lang: 'en', title: 'T', labels: [] }
beforeEach(() => { asked.length = answers.length = 0; own.id = undefined; vi.spyOn(console, 'warn').mockImplementation(() => {}) })

describe('finding what is broken', () => {
  it('names only the paragraphs that KaTeX cannot read, with its message', () => {
    const t = `Fine $x^2$.\n\n${BAD}\n\n$$\na\n\n+ b\n$$\n\nAnd \\alpha alone.`, w = wrongParts(t)
    expect(w.map(p => p.text)).toEqual([BAD, 'And \\alpha alone.']); expect(w.every(p => t.slice(p.start, p.end) === p.text)).toBe(true)
    expect(w[0].errors[0]).toMatch(/Expected|end of input/); expect(w[1].errors[0]).toContain('outside')
  })
  it('sees a displayed formula that was never closed', () => { expect(brokenMaths('So $$x^2 is it')).toHaveLength(1); expect(wrongParts('So $$x^2 is it\n\nNext.').map(p => p.text)).toEqual(['So $$x^2 is it']) })
  it('keeps out of code, drawings and headings, but looks into boxes', () => {
    expect(wrongParts('```python\nprint("\\alpha $x")\n```\n\n```plot\n{"title":"\\\\frac{"}\n```')).toEqual([])
    expect(wrongParts('=== TEXT ===\nfine\n=== CODE ===\ns = "\\alpha"\n=== TEXT ===\n$\\frac{1$').map(p => p.text)).toEqual(['$\\frac{1$'])
    expect(wrongParts('```proof\nTITLE: Why\n$\\frac{1$\n```').map(p => p.text)).toEqual(['TITLE: Why\n$\\frac{1$'])
  })
  it('one open formula does not swallow the next section', () => { expect(wrongParts('=== IDEA ===\nOpen $$x\n=== EXPLANATION ===\nShown $$y$$ here').map(p => p.text)).toEqual(['Open $$x']) })
})

describe('repairing', () => {
  it('costs nothing if all is well', async () => { answers.push(GOOD); expect((await askHealed(ask, [])).text).toBe(GOOD); expect(asked).toHaveLength(1) })
  it('sends the error and the broken text, and changes nothing else', async () => {
    answers.push(`=== IDEA ===\nFirst.\n\n${BAD}\n\nLast $y$.\n=== END ===`, `=== 1 ===\n${GOOD}\n=== END ===`)
    expect((await askHealed(ask, [])).text).toBe(`=== IDEA ===\nFirst.\n\n${GOOD}\n\nLast $y$.\n=== END ===`)
    expect(asked[1]).toMatchObject({ mode: 'repair', lang: 'en', labels: [] }); expect(asked[1].context).toContain(BAD); expect(asked[1].context).toContain(brokenMaths(BAD)[0]); expect(asked[1].context).not.toContain('Last')
  })
  it('sends the new error the next time, and stops after three tries', async () => {
    const second = 'Half of it is $\\frak{a}{b$ here.'
    answers.push(BAD, `=== 1 ===\n${second}`, `=== 1 ===\n${BAD}`, `=== 1 ===\n${BAD}`, `=== 1 ===\n${GOOD}`)
    expect((await askHealed(ask, [])).text).toBe(BAD); expect(TRIES).toBe(3); expect(asked).toHaveLength(1 + TRIES)
    expect(asked[2].context).toContain(second)
  })
  it('asks again only for what is still broken', async () => {
    const send = vi.fn().mockResolvedValueOnce([GOOD, undefined]).mockResolvedValueOnce(['$x$'])
    expect(await healTexts([BAD, 'ok', '$x'], send)).toEqual([GOOD, 'ok', '$x$']); expect(send.mock.calls.map(c => c[0].length)).toEqual([2, 1])
  })
  it('keeps the answer if the repair fails or is something else', async () => {
    answers.push(BAD, new Error('daily')); expect((await askHealed(ask, [])).text).toBe(BAD); expect(asked).toHaveLength(2)
    for (const no of ['', 'x', '=== 7 ===\nzzz', '```\ncode', GOOD + ' And a lot more. '.repeat(40)]) expect(await healTexts([BAD], async () => [no])).toEqual([BAD])
    expect(await healTexts(['Q: What is $\\frac{a}{b$?\nA: Half.'], async () => ['What is $\\frac{a}{b}$? Half.'])).toEqual(['Q: What is $\\frac{a}{b$?\nA: Half.'])
  })
  it('leaves the end of an answer that broke off', async () => { answers.push({ text: `Fine.\n\n${BAD.slice(0, 20)}`, cut: true }); expect((await askHealed(ask, [])).cut).toBe(true); expect(asked).toHaveLength(1) })
  it('repairs the fields of a check', async () => {
    answers.push({ score: 3, summary: 'Good.', good: ['$x$'], wrong: [{ what: BAD, fix: 'Use $y$.' }], marks: [] }, `=== 1 ===\n${GOOD}`)
    expect(await askHealed({ ...ask, mode: 'check' }, [])).toEqual({ score: 3, summary: 'Good.', good: ['$x$'], wrong: [{ what: GOOD, fix: 'Use $y$.' }], marks: [] })
  })
  it('stays with the AI that wrote it', async () => {
    own.id = 'ollama:m'; answers.push(BAD, `=== 1 ===\n${GOOD}`); await askHealed(ask, []); expect(asked[1].model).toBe('own:ollama:m')
    asked.length = 0; answers.push(BAD, GOOD); expect((await askLocalHealed('s', 'u')).text).toBe(GOOD); expect(asked[1].user).toContain(BAD)
  })
  it('does not call cloud repair when ownFor returns PASTE', async () => {
    own.id = 'paste'; answers.push(BAD)
    expect((await askHealed(ask, [])).text).toBe(BAD)
    expect(asked).toHaveLength(1)
  })
  it('reads numbered answers', () => { expect(readRepairs('=== 2 ===\nb\n=== 1 ===\na\n=== END ===', 2, false)).toEqual(['a', 'b']); expect(readRepairs('=== 1 ===\na\n=== 2 ===\nhal', 2, true)).toEqual(['a', undefined]); expect(readRepairs('a', 1, false)).toEqual(['a']) })
  it('is a task that the server knows', () => { expect(MODES).toContain('repair'); expect(WRITING.has('repair')).toBe(true); expect(prompt({ mode: 'repair', lang: 'en', title: 'T', labels: [] })).toContain('KaTeX') })
})

describe('healing a whole course', () => {
  const course = { id: 'c-heal', title: 'Analysis', lang: 'en' as const, moodleKey: null, createdAt: 1, importedAt: 1 }
  beforeEach(() => db.openAccount('heal-' + Math.random()))

  it('returns zero without calling AI when all course texts are valid', async () => {
    await db.put('lesson', { id: 'c-heal/t0', courseId: 'c-heal', sections: [{ kind: 'idea', text: GOOD }], cards: [], images: [], model: 'm', at: 1 })
    const res = await healCourse(course)
    expect(res).toEqual({ found: 0, fixed: 0, remaining: 0, updated: 0 })
    expect(asked).toHaveLength(0)
  })

  it('finds broken LaTeX across course records, repairs it, and saves updates', async () => {
    await db.put('lesson', { id: 'c-heal/t1', courseId: 'c-heal', sections: [{ kind: 'idea', text: BAD }], cards: [{ q: 'Q', a: 'Fine $x$' }], images: [], model: 'm', at: 1 })
    await db.put('typeset', { id: 'c-heal/p1', courseId: 'c-heal', sha: 's', solutionSha: 's2', text: 'Ok $x$', solution: BAD, images: [], doubt: false, model: 'm', at: 1 })
    await db.put('aisolution', { id: 'c-heal/a1', courseId: 'c-heal', text: BAD, model: 'm', at: 1 })
    answers.push(`=== 1 ===\n${GOOD}\n=== 2 ===\n${GOOD}\n=== 3 ===\n${GOOD}\n=== END ===`)

    const progress: { done: number; total: number }[] = []
    const res = await healCourse(course, p => progress.push({ done: p.done, total: p.total }))

    expect(res).toEqual({ found: 3, fixed: 3, remaining: 0, updated: 3 })
    expect(asked).toHaveLength(1)
    expect(asked[0]).toMatchObject({ mode: 'repair', lang: 'en', title: 'Analysis' })
    expect(progress[0]).toEqual({ done: 0, total: 3 })
    expect(progress[progress.length - 1]).toEqual({ done: 3, total: 3 })
    expect((await db.get('lesson', 'c-heal/t1'))?.sections[0].text).toBe(GOOD)
    expect((await db.get('typeset', 'c-heal/p1'))?.solution).toBe(GOOD)
    expect((await db.get('aisolution', 'c-heal/a1'))?.text).toBe(GOOD)
  })
})
