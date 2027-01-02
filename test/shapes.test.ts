import { afterEach, describe, expect, it, test, vi } from 'vitest'
import { readLoose } from '../worker/json'
import { shapeOf } from '../worker/shapes'
import { structured, type Ask } from '../worker/prompts'
import { answerOf } from '../worker/ai'
import { joinLesson, readLesson, readOutline, readPlan, readPractice, readSorting, readStarts, readTypeset } from '../src/lib/parse'
import { readParts } from '../src/lib/depth'
import { readQuiz } from '../src/lib/quiz'
import { readNumbered } from '../src/lib/translate'
import { readNotes } from '../src/lib/video'
import { BLOCK, cleanVisuals, insertAfter, readVisual } from '../src/lib/visuals'

const ask = (a: Partial<Ask>): Ask => ({ mode: 'quiz', lang: 'de', title: 'T', labels: [], ...a }) as Ask
const write = (a: Partial<Ask>, o: object, whole = true) => shapeOf(ask(a))!.write(o as never, whole)
const val = (s: string) => readLoose(s)?.value

describe('JSON of a language model', () => {
  it('keeps formulas whose backslash was not doubled', () => {
    expect(val(String.raw`{"a":"$\frac{1}{2} \times \theta \neq \nabla \rho \beta \sum$"}`)).toEqual({ a: String.raw`$\frac{1}{2} \times \theta \neq \nabla \rho \beta \sum$` })
    expect(val(String.raw`{"a":"$\\frac{1}{2}$ and\nnow $x$\n\nnot \"b\" \u00e4 \begin{align}"}`)).toEqual({ a: '$\\frac{1}{2}$ and\nnow $x$\n\nnot "b" ä \\begin{align}' })
  })
  it('keeps what is there if the answer broke off', () => {
    expect(readLoose('{"a":[{"x":1,"y":"ab"},{"x":2,"y":"half')).toEqual({ value: { a: [{ x: 1, y: 'ab' }, { x: 2, y: 'half' }] }, whole: false })
    expect(readLoose('{"a":1,"b":')).toEqual({ value: { a: 1 }, whole: false }); expect(readLoose('{"a":tr')).toEqual({ value: {}, whole: false })
  })
  it('reads real JSON as it is, also in a fence', () => { const o = { a: [1.5, -2e3, true, null, { b: 'x\\y "q"\n$\\nu$' }], c: {} }; expect(readLoose('```json\n' + JSON.stringify(o, null, 2) + '\n```')).toEqual({ value: o, whole: true }) })
  it('refuses other text', () => { expect(readLoose('=== IDEA ===\ntext')).toBeUndefined(); expect(readLoose('{a: 1}')).toBeUndefined() })
})

const MODES: Partial<Ask>[] = [{ mode: 'check' }, { mode: 'plan' }, { mode: 'outline', base: 'web' }, { mode: 'outline', base: 'paper' }, { mode: 'outline', base: 'video' }, { mode: 'outline', base: 'more' }, { mode: 'sort' }, { mode: 'pages' }, { mode: 'split' }, { mode: 'practice' }, { mode: 'practice', base: 'exam' }, { mode: 'practice', base: 'variant', twist: 'numbers' }, { mode: 'practice', base: 'variant', twist: 'setup', points: 6, labels: ['a'] }, { mode: 'fingerprint' }, { mode: 'quiz' }, { mode: 'steps' }, { mode: 'steps', stage: 'check' }, { mode: 'notebook' }, { mode: 'extras' }, { mode: 'draw', kind: 'plot' }, { mode: 'draw', kind: 'diagram' }, { mode: 'translate' }, { mode: 'watch', video: { id: 'x', from: 0, to: 60 } as never },
  { mode: 'typeset', labels: ['a'], hasSolution: true }, { mode: 'lesson' }, { mode: 'lesson', labels: ['p'] }, { mode: 'lesson', only: ['CARDS', 'EXAMPLE'] }, { mode: 'lesson', depth: 'deep', stage: 'plan', pages: 4 }, { mode: 'lesson', depth: 'deep', stage: 'part', labels: ['p'] }, { mode: 'lesson', depth: 'full', only: ['IDEA', 'FORMULAS', 'EXAMPLE', 'MISTAKES', 'CARDS'] }]
describe('every task', () => {
  test.each(MODES)('%o has a strict schema, and no old marks in its words', a => {
    const shape = shapeOf(ask(a))!, words = structured(ask(a), shape)
    const look = (s: any): void => { if (s.anyOf) return s.anyOf.forEach(look); if (s.type === 'object') { expect(s.additionalProperties).toBe(false); expect(s.required).toEqual(Object.keys(s.properties)); Object.values(s.properties).forEach(look) } if (s.type === 'array') look(s.items) }
    look(shape.schema); expect(words).not.toMatch(/={2,}|```|TITLE:|^[A-Z]+ \|/m); expect(words).toContain('JSON object'); expect(JSON.stringify(shape.schema).length).toBeLessThan(6000); expect(words).not.toMatch(/or \$ on their own/)
  })
  it('hints, solutions and the chat stay plain text', () => { for (const mode of ['hint', 'solve', 'explain', 'simplify', 'rework', 'chat'] as const) expect(shapeOf(ask({ mode }))).toBeNull() })
})

const proof = { kind: 'proof', title: 'Why |x| works', text: 'Step $|a|$.' }, words = { kind: 'text', text: '#### Head\nText $|x|$.' }
const plot = { kind: 'plot', title: 'P', from: -3, to: 3, xlabel: 'x', ylabel: 'y', curves: [{ f: 'k*x^2', name: 'a', dash: false, fill: '0', until: -1 }, { f: 'x', name: 'b', dash: true, fill: '', until: 0 }], points: [{ x: '1', y: 'k', name: 'p' }], lines: [{ axis: 'x', at: '0', name: 'l' }], sliders: [{ name: 'k', value: 1, min: 0, max: 2, step: 0.1, label: '', unit: '' }], presets: [{ name: 'wide', values: [{ slider: 'k', value: 0.5 }] }] }
describe('the content arrives', () => {
  it('chapters with blocks and visuals', () => {
    const parts = { idea: [words], explanation: [words, proof, plot, { kind: 'figure', about: 'Loop', image: 2, top: 1, left: 2, bottom: 300, right: 400 }, { kind: 'tip', title: 'Shortcut:', text: 'Do it.' }], formulas: [words], example: [{ kind: 'example', title: 'E', text: 'Run\n```python\nx=1\n```' }], mistakes: [words] }, o = { sections: Object.entries(parts).map(([section, content]) => ({ section, content })), cards: [{ q: 'What is $|x|$?', a: 'This' }] }
    const t = write({ mode: 'lesson', labels: ['a', 'b'] }, o), l = readLesson(t)!
    expect(l.sections.map(s => s.kind)).toEqual(['idea', 'explanation', 'formulas', 'example', 'mistakes']); expect(l.cards).toEqual([{ q: 'What is $|x|$?', a: 'This' }])
    const blocks = [...l.sections[1].text.matchAll(BLOCK)]; expect(blocks.map(b => b[1])).toEqual(['proof', 'plot', 'tip']); expect(blocks[0][2]).toContain('TITLE: Why |x| works'); expect(blocks[2][2]).toBe('**Shortcut:** Do it.')
    expect(l.sections[1].text).toContain('![Loop](fig:2:1,2,300,400)'); expect(l.sections[3].text).toContain('~~~python')
    const v = readVisual('plot', blocks[1][2]); if (v?.kind !== 'plot') throw 0
    expect(v.plot.curves.map(c => [c.fill, c.to])).toEqual([[true, undefined], [undefined, 0]]); expect(v.plot.vars?.[0].name).toBe('k'); expect(v.plot.presets).toEqual([{ name: 'wide', values: { k: 0.5 } }]); expect(v.plot.points[0]).toEqual({ x: 1, y: 1, name: 'p', raw: 'k' })
    expect(joinLesson(null, t, false)!.missing).toEqual([])
  })
  it('a chapter that broke off keeps its sections, and the rest is asked for again', () => {
    const half = readLoose('{"sections":[{"section":"idea","content":[{"kind":"text","text":"I"}]},{"section":"explanation","content":[{"kind":"text","text":"All of it"}]},{"section":"formulas","content":[{"kind":"text","text":"ha')!
    const l = joinLesson(null, write({ mode: 'lesson' }, half.value as object, false), true)!
    expect(l.sections.map(s => s.text)).toEqual(['I', 'All of it', 'ha']); expect(l.missing).toEqual(['formulas', 'example', 'mistakes', 'cards'])
  })
  it('the lists of a course', () => {
    const topics = readPlan(write({ mode: 'plan' }, { topics: [{ existing: 0, title: 'A | B', summary: 'S', pages: [{ file: 1, from: 2, to: 4 }], problems: ['P1', 'P3'] }] }), [{ id: 'f', pages: 9 }], ['a', 'b', 'c'])
    expect(topics[0]).toMatchObject({ title: 'A / B', sources: [{ fileId: 'f', from: 2, to: 4 }], problems: ['a', 'c'] })
    expect(readOutline(write({ mode: 'outline', base: 'paper' }, { course: 'C', topics: [{ title: 'T', summary: 'S', search: 'bayes', pages: [{ source: 1, from: 1, to: 3 }] }] }), [{ pages: 5 }])).toEqual({ title: 'C', topics: [{ title: 'T', summary: 'S', look: 'bayes', pages: [{ file: 0, from: 1, to: 3 }] }] })
    expect(readSorting(write({ mode: 'sort' }, { course: 'C', files: [{ file: 'F1', kind: 'solution', belongs: 'S4', title: 'L' }, { file: 'F2', kind: 'exam', belongs: '', title: 'K' }] })).files.get(1)).toEqual({ category: 'solution', to: 'S4', title: 'L' })
    expect(readStarts(write({ mode: 'split' }, { problems: [{ label: '1', title: 'Bayes', points: 6, line: 12, image: 0, height: 0 }, { label: '2', title: '', points: 0, line: 0, image: 2, height: 340 }] }))).toEqual([{ label: '1', title: 'Bayes', points: 6, line: 12 }, { label: '2', title: '', points: null, image: 2, at: 340 }])
    expect(readParts(write({ mode: 'lesson', depth: 'deep', stage: 'plan', pages: 3 }, { parts: [{ title: 'A', covers: 'x', pages: [1, 2], search: 's' }, { title: 'B', covers: 'y', pages: [], search: 't' }], skip: [3] }), 3)).toEqual([{ title: 'A', about: 'x', look: 's', pages: [1, 2] }, { title: 'B', about: 'y', look: 't', pages: [] }])
  })
  it('problems, quizzes, translations, videos and tips', () => {
    expect(readPractice(write({ mode: 'practice' }, { problems: [{ title: 'G', points: 6, problem: 'P', solution: 'S' }] }), false)).toEqual([{ title: 'G', points: 6, text: 'P', solution: 'S', result: undefined }])
    const q = { problems: [{ number: 701, problem: [{ kind: 'text', text: 'P' }, { kind: 'figure', about: 'c', image: 1, top: 0, left: 0, bottom: 9, right: 9 }], solution: [] }, { number: 702, problem: [{ kind: 'text', text: 'ha' }] }] }
    expect([...readTypeset(write({ mode: 'typeset', labels: ['a'], hasSolution: true }, q, false), true)]).toEqual([[701, { text: 'P\n\n![c](fig:1:0,0,9,9)', solution: '' }]])
    const quiz = readQuiz(write({}, { questions: [{ type: 'MANY', question: 'Q $|x|$', options: [{ text: '$|a|$', right: true }, { text: 'b', right: false }, { text: 'c', right: true }], answer: [], why: 'W' }, { type: 'TRUE', question: 'S', options: [], answer: ['false'], why: '' }, { type: 'WORD', question: 'N', options: [], answer: ['a', 'b c'], why: '' }] }), false, n => Array.from({ length: n }, (_, i) => i))
    expect(quiz).toEqual([{ type: 'many', q: 'Q $|x|$', options: ['$|a|$', 'b', 'c'], right: [0, 2], why: 'W' }, { type: 'true', q: 'S', right: [1], why: '' }, { type: 'word', q: 'N', answer: ['a', 'b c'], why: '' }])
    expect([...readNumbered(write({ mode: 'translate' }, { texts: [{ number: 1, translation: 'x' }, { number: 2, translation: 'y' }] }), false)]).toEqual([[1, 'x'], [2, 'y']])
    expect(readNotes(write({ mode: 'watch' }, { sections: [{ start: '1:05', title: 'A', notes: 'N' }] }), 0, 200)).toEqual([{ at: 65, title: 'A', text: 'N' }])
    expect(insertAfter([{ text: 'one\n\ntwo' }], write({ mode: 'extras' }, { add: [{ after: 1, block: { kind: 'tip', title: 'T', text: 'x' } }, { after: 2, block: plot }] })).added).toBe(2)
    expect(cleanVisuals(write({ mode: 'draw', kind: 'plot' }, { possible: true, drawing: plot }))).toContain('```plot'); expect(write({ mode: 'draw', kind: 'plot' }, { possible: false, drawing: plot })).toBe('NONE')
  })
})

describe('asking a model', () => {
  const env = { GEMINI_API_KEY: 'k', OPENROUTER_API_KEY: 'k' } as never, sent: any[] = []
  const gem = (text: string, status = 200) => new Response(status === 200 ? JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }] }) : JSON.stringify({ error: { message: text } }), { status })
  const answers = (...list: Response[]) => { sent.length = 0; vi.stubGlobal('fetch', async (_: string, i: RequestInit) => { sent.push(JSON.parse(await (i.body as Blob).text())); return list.shift() }) }
  afterEach(() => vi.unstubAllGlobals())
  const Q = '{"questions":[{"type":"TRUE","question":"S","options":[],"answer":["true"],"why":"w"}]}'
  it('sends the schema and hands on checked content', async () => {
    answers(gem(Q)); const r = await answerOf(env, 'gemini:a', ask({}), [], 1000)
    expect(sent[0].generationConfig.responseFormat.text.schema.required).toEqual(['questions']); expect(readQuiz(r.text, r.cut)).toHaveLength(1); expect(r.cut).toBe(false)
  })
  it('asks once more in words if a model takes no schema, and remembers it', async () => {
    const old = '=== QUESTION 1 ===\nTYPE: TRUE\nS\nANSWER: true\nWHY: w\n=== END ==='
    answers(gem('Unknown name "responseFormat"', 400), gem(old), gem(old)); expect((await answerOf(env, 'gemini:b', ask({}), [], 1000)).text).toBe(old); await answerOf(env, 'gemini:b', ask({}), [], 1000)
    expect(sent.map(s => !!s.generationConfig.responseFormat)).toEqual([true, false, false])
  })
  it('a limit is no reason to ask again', async () => { answers(gem('quota', 429)); await expect(answerOf(env, 'gemini:c', ask({}), [], 1000)).rejects.toThrow('429'); expect(sent).toHaveLength(1) })
  it('shows the schema to models that may not enforce it', async () => {
    answers(new Response(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: Q.slice(0, -4) } }] }))); const r = await answerOf(env, 'openrouter:x/y', ask({}), [], 1000)
    expect(sent[0].response_format.json_schema.strict).toBe(true); expect(sent[0].messages[0].content[0].text).toContain('"additionalProperties":false'); expect(r.cut).toBe(true)
  })
})
