import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { FileRec, Marker, Topic } from '../src/lib/types'

// Just enough of a browser for the address, its history and the scroll position.
const store = new Map<string, string>(), storage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
const h1 = { textContent: '', closest: () => null, focus: () => {} }
const entries: { hash: string; state: unknown }[] = [{ hash: '', state: null }]
let at = 0, tall = 5000
const bus = new EventTarget(), say = (old: string) => { const e = new Event('hashchange') as Event & { oldURL: string }; e.oldURL = old; bus.dispatchEvent(e) }
const G = globalThis as any
Object.assign(G, {
  window: G, localStorage: storage, sessionStorage: storage, innerHeight: 800, innerWidth: 400, scrollY: 0,
  addEventListener: bus.addEventListener.bind(bus), removeEventListener: bus.removeEventListener.bind(bus), dispatchEvent: bus.dispatchEvent.bind(bus),
  HashChangeEvent: class extends Event { oldURL = '' },
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  scrollTo: (_x: number, y: number) => { G.scrollY = Math.min(y, Math.max(0, tall - 800)); bus.dispatchEvent(new Event('scroll')) },
  document: { title: '', visibilityState: 'visible', activeElement: null, addEventListener() {}, removeEventListener() {}, compatMode: 'CSS1Compat', querySelector: (s: string) => (s === 'main h1' ? h1 : null), documentElement: { get scrollHeight() { return tall }, dataset: {}, style: { setProperty() {} } } },
  location: { get hash() { return entries[at].hash }, set hash(h: string) { h = h.startsWith('#') ? h : '#' + h; if (h === entries[at].hash) return; entries.splice(++at, 99, { hash: h, state: null }); say('old') } },
  history: { get length() { return entries.length }, get state() { return entries[at].state }, replaceState(s: unknown, _: string, u?: string) { entries[at] = { hash: u ?? entries[at].hash, state: s } }, back() { if (at) { at--; say('old') } } },
})

const noted: unknown[][] = []
vi.mock('../src/lib/log', () => ({ note: (...a: unknown[]) => { noted.push(a) } }))
vi.mock('../src/lib/pdf', () => ({ pdfOf: vi.fn(), loadPdf: vi.fn() }))
vi.mock('../src/lib/sync', () => ({ syncSoon() {}, openFile: async () => { throw new Error('a file was opened') }, syncState: () => ({ state: 'idle', note: '', at: 0 }), onSync: () => () => {} }))
vi.mock('../src/lib/backend', () => { class ApiError extends Error {} return { ApiError, backend: { signedIn: () => true, ai: async () => { if (G.usedUp) throw new Error('daily'); return { text: 'Look at part b.', model: 'm' } } } } })
vi.mock('../src/lib/tutor', async o => ({ ...(await o<object>()), gather: async () => ({ context: '', images: [], labels: [], saw: [], links: new Map(), brief: '' }) }))
const PRACTICE_ANSWER = vi.hoisted(() => `=== PROBLEM 1 ===
TITLE: One step
POINTS: 4
Compute one step of gradient descent from w = 1 with learning rate 0.1 for f(w) = w^2.
=== SOLUTION 1 ===
The gradient of $f$ is $2w$. One step: $w_1 = w_0 - 0.1 \\cdot 2 w_0 = 1 - 0.2 = 0.8$.
RESULT: 0.8
=== PROBLEM 2 ===
TITLE: Quarter circle
POINTS: 3
How large is an angle of a quarter of the full circle, in radians?
=== SOLUTION 2 ===
A quarter of $2\\pi$ is $\\pi/2$.
RESULT: pi/2
=== END ===`)
vi.mock('../src/lib/local', async o => ({ ...(await o<object>()), askLocal: async () => ({ text: PRACTICE_ANSWER, model: 'device:m' }) }))

const mark = (id: string, points: number | null = null): Marker => ({ id, label: id, title: 'T' + id, points, page: 1, y: 0 })
const file = (id: string, order: number, markers: Marker[], more: Partial<FileRec> = {}): FileRec => ({ id, courseId: 'c', path: id, name: id + '.pdf', folder: '', order, sha: id, size: 1, mime: 'application/pdf', category: 'exercise', forId: null, markers, bands: [], ...more })
const A = file('a', 1, [mark('1'), mark('2'), mark('3')]), B = file('b', 2, [mark('1'), mark('2')]), X = file('x', 3, [mark('1')], { category: 'exam' })
const topic = (problems: string[]): Topic => ({ id: 't1', title: 'T', summary: '', sources: [], problems })

describe('the list behind Previous and Next', async () => {
  const { link, openAfter, topicProblems } = await import('../src/ui/steps'), { problemsOf } = await import('../src/lib/course')
  it('is the topic, sheet by sheet, as its page shows it', () => {
    const list = topicProblems([A, B, X, { ...B, id: 'gone', deleted: true }], topic(['a/3', 'b/2', 'a/1', 'x/1', 'gone/1', 'a/9']))
    expect(list.map(p => p.key)).toEqual(['a/3', 'a/1', 'b/2', 'x/1'])
  })
  it('is part of the address, and old addresses stay as they were', () => { const p = problemsOf(A)[0]; expect(link(p)).toBe('/c/c/p/a/1'); expect(link(p, 't1')).toBe('/c/c/p/a/1/t1') })
  it('offers an open problem at its end, first here, then in a later sheet of the same kind', () => {
    const l = problemsOf(A), last = l[2], files = [X, B, A]
    expect(openAfter(l, last, new Set(), files)?.key).toBe('a/1'); expect(openAfter(l, last, new Set(['a/1']), files)?.key).toBe('a/2')
    expect(openAfter(l, last, new Set(['a/1', 'a/2']), files)?.key).toBe('b/1'); expect(openAfter(l, last, new Set(['a/1', 'a/2', 'b/1', 'b/2']), files)).toBeUndefined()
    expect(openAfter(l, last, new Set(['a/1', 'a/2']))).toBeUndefined()
  })
  it('finds the lecture of a problem: the topic it was opened from, its own, else that of its sheet', async () => {
    const { lectureTopics } = await import('../src/ui/steps'), t = (id: string, problems: string[]) => ({ ...topic(problems), id }), ts = [t('t1', ['a/1']), t('t2', ['a/2', 'a/1', 'x/9']), t('t3', ['b/all'])], ids = (p: any, o?: string) => lectureTopics(ts, p, o).map(x => x.id)
    const [a1, a2, a3] = problemsOf(A)
    expect(ids(a1)).toEqual(['t1', 't2']); expect(ids(a1, 't2')).toEqual(['t2', 't1']); expect(ids(a2)).toEqual(['t2']); expect(ids(a3)).toEqual(['t2', 't1']); expect(ids(problemsOf(B)[0])).toEqual(['t3'])
    expect(ids(problemsOf(X)[0])).toEqual([])
  })
  it('never offers the whole sheet as an open problem', () => { const w = { ...A, whole: true }, l = problemsOf(w); expect(l).toHaveLength(4); expect(openAfter(l, l[2], new Set(['a/1', 'a/2']))).toBeUndefined() })
})

describe('results', async () => {
  const { inPoints } = await import('../src/ui/steps')
  it('are shown in the points of the problem', () => { expect(inPoints(5, 8)).toEqual({ got: 8, of: 8 }); expect(inPoints(2.5, 8)).toEqual({ got: 4, of: 8 }); expect(inPoints(3, 12)).toEqual({ got: 7, of: 12 }); expect(inPoints(3)).toEqual({ got: 3, of: 5 }); expect(inPoints(3, null)).toEqual({ got: 3, of: 5 }) })
  it('never round to full points or to nothing', () => { expect(inPoints(4.5, 1)).toEqual({ got: 0.5, of: 1 }); expect(inPoints(4.5, 2).got).toBe(1.5); expect(inPoints(0.5, 1).got).toBe(0.5); expect(inPoints(0, 9).got).toBe(0) })
})

describe('moving between pages', async () => {
  const { back, cameFrom, pageOf, watchPages } = await import('../src/ui/nav'), { go } = await import('../src/ui/hooks')
  const later = (ms: number) => new Promise(f => setTimeout(f, ms))
  it('sees the tabs of a course as one page', () => { expect(pageOf('/c/1/exams')).toBe('/c/1'); expect(pageOf('/c/1')).toBe('/c/1'); expect(pageOf('/c/1/t/t1')).toBe('/c/1/t/t1') })
  it('returns to the place where a page was left, also after stepping through a list', async () => {
    watchPages(); expect(cameFrom()).toBe('')
    go('/c/1'); go('/c/1/t/t1'); G.scrollTo(0, 1200)
    go('/c/1/p/a/1/t1'); expect(G.scrollY).toBe(0); go('/c/1/p/a/2/t1', true); go('/c/1/p/a/3/t1', true); expect(cameFrom()).toBe('/c/1/t/t1')
    tall = 900; back('/c/1/t/t1', true); expect(entries[at].hash).toBe('#/c/1/t/t1')
    await later(60); expect(G.scrollY).toBe(0); tall = 5000; await later(60); expect(G.scrollY).toBe(1200); await later(450)
  })
  it('goes back only if that is the right page, else it opens it', () => {
    back('/c/1'); expect(entries[at].hash).toBe('#/c/1'); expect(at).toBe(1)
    go('/analytics'); go('/c/2/t/t1'); const n = at; back('/c/2'); expect(entries[at].hash).toBe('#/c/2'); expect(at).toBe(n + 1)
  })
})

describe('evidence for the study coach', async () => {
  const db = await import('../src/lib/db'), { askTutor } = await import('../src/lib/chat')
  beforeEach(async () => { noted.length = 0; db.openAccount('u' + Math.random()); await db.put('course', { id: 'c', title: 'C', lang: 'en', moodleKey: null, createdAt: 0, importedAt: 0 }); await db.put('file', A) })
  const ask = (spot: Parameters<typeof askTutor>[0]['spot']) => askTutor({ courseId: 'c', chatId: 'x' + Math.random(), text: 'How do I start?', spot, screen: false, by: 'cloud' })
  it('counts help from aka only for a problem that is not done', async () => {
    await ask({ kind: 'problem', fileId: 'a', markerId: '2' }); await vi.waitFor(() => expect(noted).toEqual([['c', 'a/2', 'help']]))
    await ask({ kind: 'problem', fileId: 'a', markerId: '' }); await vi.waitFor(() => expect(noted[1]).toEqual(['c', 'a/1', 'help']))
    await db.put('progress', { id: 'a/2', courseId: 'c', status: 'done', pages: 1, at: 1 }); await ask({ kind: 'problem', fileId: 'a', markerId: '2' }); await ask({ kind: 'course' })
    await new Promise(f => setTimeout(f, 50)); expect(noted).toHaveLength(2)
  })
  it('counts the seconds in which something was used, and stops when nobody is there', async () => {
    const { countUse } = await import('../src/lib/clock'); vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] })
    const got: number[] = [], stop = countUse(s => got.push(s)); vi.advanceTimersByTime(90_000); stop(); expect(got).toEqual([90])
    const idle = countUse(s => got.push(s)); vi.advanceTimersByTime(3_600_000); idle(); expect(got[1]).toBeLessThanOrEqual(240); vi.useRealTimers()
  })
})

describe('the daily limit in the chat', async () => {
  const db = await import('../src/lib/db'), { askTutor, chatState } = await import('../src/lib/chat')
  it('says until when asking again is of no use', async () => {
    db.openAccount('u' + Math.random()); await db.put('course', { id: 'c', title: 'C', lang: 'en', moodleKey: null, createdAt: 0, importedAt: 0 }); G.usedUp = true; noted.length = 0
    await askTutor({ courseId: 'c', chatId: 'x', text: 'Why?', spot: { kind: 'course' }, screen: false, by: 'cloud' }); G.usedUp = false
    const { error } = chatState(); expect(error?.text).toContain('resets tomorrow'); expect(error!.until! % 86_400_000).toBe(0); expect(error!.until! - Date.now()).toBeGreaterThan(0); expect(error!.until! - Date.now()).toBeLessThanOrEqual(86_400_000)
  })
})

describe('videos', async () => {
  const { renderToStaticMarkup } = await import('react-dom/server'), { createElement } = await import('react'), { OtherFile } = await import('../src/ui/Viewer')
  it('are never played or loaded inside the app', () => {
    for (const f of [file('v', 1, [], { name: 'Lecture 5.mp4', mime: 'video/mp4' }), file('v', 1, [], { name: 'Lecture 5.MKV', mime: 'application/octet-stream' })]) { const html = renderToStaticMarkup(createElement(OtherFile, { file: f })); expect(html).toContain('Lecture 5'); expect(html).toContain('not in akademiq'); expect(html).not.toContain('<video') }
  })
})

describe('the best model of the drawing test', async () => {
  const { best } = await import('../src/lib/lab')
  const run = (right: number, n: number, each: number, end = '') => ({ at: 1, start: 1000, end, drawn: Array.from({ length: n }, (_, i) => ({ answer: 'x', right: i < right, ms: each * 1000 })) })
  it('is the one that drew right most often, and never one that closed the app', () => {
    expect(best({}, null)).toBe(null)
    expect(best({ bonsai: run(6, 8, 2, 'closed the app while drawing 3') }, null)).toBe(null)
    expect(best({ bonsai: run(6, 8, 2, 'closed the app while drawing 3'), tiny: run(2, 8, 9) }, null)).toBe('tiny')
    expect(best({ bonsai: run(3, 8, 2), tiny: run(6, 8, 4) }, null)).toBe('tiny')
  })
  it('prefers the faster one when both are as right, and keeps the one that is already on', () => {
    expect(best({ bonsai: run(6, 8, 2), tiny: run(6, 8, 4) }, null)).toBe('bonsai')
    expect(best({ bonsai: run(6, 8, 2), tiny: run(6, 8, 2.5) }, 'bonsai')).toBe(null)
    expect(best({ bonsai: run(6, 8, 2), tiny: run(8, 8, 9) }, 'bonsai')).toBe('tiny')
  })
})

describe('practice problems on the device', async () => {
  const db = await import('../src/lib/db'), { PRACTICE } = await import('../src/lib/course'), { checkResultWork, value, writePracticeLocal } = await import('../src/lib/practice'), { readPractice } = await import('../src/lib/parse')
  it('the device writes a set whose final results are kept apart', async () => {
    const made = readPractice(PRACTICE_ANSWER, false)
    expect(made.map(p => p.result)).toEqual(['0.8', 'pi/2']); expect(made[0].solution).not.toContain('RESULT'); expect(made[0].title).toBe('One step')
    db.openAccount('u' + Math.random())
    const course = { id: 'c2', title: 'C', lang: 'en' as const, moodleKey: null, createdAt: 0, importedAt: 0 }
    await writePracticeLocal(course, { id: 't1', title: 'Gradient descent', summary: 'Update rule', sources: [], problems: [] })
    const [file] = await db.list('file', 'c2')
    expect(file?.mime).toBe(PRACTICE); expect(file?.markers).toHaveLength(2)
    const sets = await db.list('typeset', 'c2')
    expect(sets.map(t => t.result)).toEqual(['0.8', 'pi/2']); expect(sets.every(t => t.model.startsWith('device:'))).toBe(true)
  })
  it('a result may be a number, a fraction or a formula of numbers', () => {
    for (const [s, n] of [['0.8', 0.8], ['3,5', 3.5], ['3/4', .75], ['2^3', 8], ['pi/2', Math.PI / 2], ['−4', -4]] as [string, number][]) expect(value(s)).toBeCloseTo(n, 6)
    for (const s of ['x+1', 'about 4', 'w = 0.8', '']) expect(value(s)).toBe(null)
  })
  it('is checked by calculation, without AI, and kept as a check', async () => {
    db.openAccount('u' + Math.random())
    await db.put('course', { id: 'c', title: 'C', lang: 'en', moodleKey: null, createdAt: 0, importedAt: 0 })
    await db.put('typeset', { id: 'q/1', courseId: 'c', sha: 'practice-q', solutionSha: 'ai', text: 'p', solution: 's', result: 'pi/2', images: [], doubt: false, model: 'device:m', at: 1 })
    const problem = { key: 'q/1', file: { id: 'q', courseId: 'c' }, marker: { id: '1' }, index: 0 } as any
    const right = await checkResultWork({ id: 'c' } as any, problem, '1,5708')
    expect(right.score).toBe(5); expect(right.model).toBe('calculation')
    const wrong = await checkResultWork({ id: 'c' } as any, problem, '3')
    expect(wrong.score).toBe(2.5); expect(wrong.wrong[0].fix).toContain('1.571')
    expect((await db.list('check', 'c')).map(c => c.score).sort()).toEqual([2.5, 5])
  })
})

describe('backup of everything', async () => {
  const db = await import('../src/lib/db'), { makeBackup, restoreBackup, backupName } = await import('../src/lib/backup')
  it('goes out as one file and comes back whole, even into another account', async () => {
    db.openAccount('first' + Math.random())
    await db.put('course', { id: 'c', title: 'C', lang: 'en', moodleKey: null, createdAt: 0, importedAt: 0, info: 'my own' })
    await db.put('term', { id: 't', courseId: 'c', place: 'p#0', start: 0, quote: 'q', term: 'gradient', around: '', text: 'slope', model: 'm', at: 1 })
    await db.putBlob('sha1', new Blob(['PDF']))
    const b = await makeBackup()
    expect(b.rows.map(r => r.kind).sort()).toEqual(['course', 'term'])
    expect(b.files).toEqual([{ sha: 'sha1', mime: 'application/octet-stream', data: 'UERG' }])
    expect(backupName(Date.parse(b.made))).toMatch(/^akademiq backup, /)
    db.openAccount('second' + Math.random())
    const n = await restoreBackup(JSON.parse(JSON.stringify(b)))
    expect(n).toBe(2)
    expect((await db.get('course', 'c'))?.info).toBe('my own'); expect(await db.getBlob('sha1')).toBeTruthy()
    expect(await db.get('term', 't')).toBeTruthy()
    await expect(restoreBackup({ version: 99, made: '', rows: [], files: [] } as never)).rejects.toThrow('unknown')
  })
})

describe('more visuals', async () => {
  const { readVisual, formula } = await import('../src/lib/visuals')
  it('a chart shows a few numbers with their names', () => {
    const v = readVisual('chart', '{"title":"Steps","unit":" ms","bars":[{"name":"Forward","value":12},{"name":"Bad","value":null},{"name":"","value":2},{"name":"Backward","value":34}]}')
    expect(v && v.kind === 'chart' && v.chart.bars.map(b => b.name)).toEqual(['Forward', 'Backward'])
    expect(readVisual('chart', '{"bars":[]}')).toBe(null)
  })
  it('a plot can have sliders, and the formula follows them', () => {
    const v = readVisual('plot', '{"title":"Parabola","x":[-3,3],"curves":[{"f":"a*x^2","name":"f"}],"vars":[{"name":"a","value":1,"min":0,"max":3}]}')
    expect(v && v.kind === 'plot' && v.plot.vars).toHaveLength(1)
    const f = formula('a*x^2', { a: 2 })
    expect(f!(3)).toBe(18)
    expect(formula('a*x^2', { a: NaN })).toBe(null)
    expect(readVisual('plot', '{"title":"P","x":[-3,3],"curves":[{"f":"a*x^2"}]}')).toBe(null)
  })
})

describe('both languages next to each other', async () => {
  const { zipTexts } = await import('../src/lib/translate')
  it('go paragraph by paragraph, and the shorter side stays empty', () => {
    expect(zipTexts('First one.\n\nSecond one.', 'Erster.\n\nZweiter.')).toEqual([['First one.', 'Erster.'], ['Second one.', 'Zweiter.']])
    expect(zipTexts('A\n\nB', 'nur einer')).toEqual([['A', 'nur einer'], ['B', null]])
  })
})

describe('languages from the right to the left', async () => {
  const { isRtl, isLang, LANGUAGES } = await import('../src/lib/languages'), { HEADINGS } = await import('../src/lib/languages') as any
  it('are known, and the texts know their direction', () => {
    for (const l of ['ar', 'fa', 'he', 'ur']) expect(isLang(l)).toBe(true)
    expect(isRtl('ar')).toBe(true); expect(isRtl('he')).toBe(true); expect(isRtl('en')).toBe(false); expect(isRtl(undefined)).toBe(false)
    expect(Object.keys(HEADINGS)).toHaveLength(Object.keys(LANGUAGES).length)
  })
})

describe('who does which AI work', async () => {
  const local = await import('../src/lib/local')
  beforeEach(() => { store.delete('akademiq-local-choices') })
  it('keeps a choice for each task on its own, apart from the one for everything', () => {
    expect(local.choiceOf('hint')).toBe('')
    local.chooseTask('hint', 'cloud'); expect(local.choiceOf('hint')).toBe('cloud'); expect(local.choiceOf('explain')).toBe('')
    local.chooseTask('explain', 'ask'); expect(local.choiceOf('explain')).toBe('ask')
    local.chooseTask('hint', ''); expect(local.choiceOf('hint')).toBe('')
  })
  it('without an AI on this device, the cloud does every task', () => {
    local.chooseTask('hint', 'device')
    expect(local.route('hint')).toBe('cloud'); expect(local.route()).toBe('cloud')
  })
})

describe('the quota and what the keys have left', async () => {
  const q = await import('../src/lib/quota')
  it('what the keys have left stays when one more request is counted', () => {
    q.setQuota({ checks: { used: 1, limit: 10 }, writes: { used: 0, limit: 250 }, providers: { openrouter: { used: 7, limit: 50, remaining: 43 }, gemini: [{ model: 'gemini:x', used: 3, cap: 1400, exact: true }] } })
    q.setQuota(null)
    q.setQuota({ checks: { used: 1, limit: 10 }, writes: { used: 0, limit: 250 } })
    expect(q.quota()?.providers).toBeUndefined()
    q.setProviders({ openrouter: { used: 7, limit: 50, remaining: 43 }, gemini: [] })
    q.hearQuota('checks;2;10')
    expect(q.quota()?.checks).toEqual({ used: 2, limit: 10 }); expect(q.quota()?.providers?.openrouter?.remaining).toBe(43)
  })
})

describe('marks stay with their page', async () => {
  const { pinned } = await import('../src/lib/check')
  it('keeps the page and the part of it that the check saw, and drops marks without a page', () => {
    const marks = [
      { image: 1, box: [100, 200, 150, 320] as [number, number, number, number], shape: 'circle' as const, note: 'sign', kind: 'wrong' as const },
      { image: 5, box: [0, 0, 10, 10] as [number, number, number, number], shape: 'box' as const, note: 'gone', kind: 'wrong' as const },
    ]
    const out = pinned(marks as any, [{ page: { key: 'p:a/1:0' } as any }, { page: { key: 'w:q/1:0' } as any }])
    expect(out?.[0]).toMatchObject({ page: 'w:q/1:0', band: [0, 1] })
    expect(out?.[1].page).toBeUndefined()
  })
})

describe('marks on the writing', async () => {
  const { markPath, markLine } = await import('../src/lib/marks')
  type CheckMark = import('../src/lib/types').CheckMark
  const m = (shape: 'circle' | 'underline' | 'box', box: [number, number, number, number], kind: 'good' | 'wrong' = 'wrong'): CheckMark => ({ image: 0, box, shape, note: 'n', kind })
  it('a circle goes around, an underline along the bottom, a box with corners that miss', () => {
    const circle = markPath(m('circle', [100, 100, 200, 400]))
    expect(circle).toMatch(/^M/); expect(circle).toContain('Q')
    // The circle leaves the box by the width of the pen, but not far.
    expect(circle.split(/(?=[MT])/).map(p => p.split(' ').map(Number).filter(n => Number.isFinite(n))).flat().every(n => n > 70 && n < 430)).toBe(true)
    const under = markPath(m('underline', [100, 100, 200, 400]))
    expect(Number(under.split(' ').filter((_, i) => i % 2)[0])).toBeGreaterThan(150)
    expect(markPath(m('box', [0, 0, 500, 500]))).toMatch(/^M/); expect(markPath(m('box', [0, 0, 500, 500]))).toMatch(/Z$/)
  })
  it('the line gives the same shapes as points, ready for the pen on the paper', () => {
    expect(markLine(m('underline', [100, 100, 200, 400]))).toHaveLength(4)
    const round = markLine(m('circle', [100, 100, 200, 400]))
    expect(round).toHaveLength(9); expect(round.every(([x, y]) => x > 70 && x < 430 && y > 70 && y < 250)).toBe(true)
    const box = markLine(m('box', [0, 0, 500, 500]))
    expect(box[0][1]).toBeLessThan(30); expect(box[4][0]).toBeGreaterThan(470)
  })
})

describe('straight lines and the lasso', async () => {
  const { straighten, lassoed, moved, boxOf } = await import('../src/pen/shapes')
  const stroke = (p: number[]): any => ({ id: 'x', t: 'pen', c: '#000', w: 4, p })
  it('a wobbly line becomes straight, and its angle snaps to the axis', () => {
    const wobbly = stroke([100, 100, 50, 180, 103, 50, 260, 95, 50, 340, 104, 50, 420, 98, 50, 500, 102, 50])
    const s = straighten(wobbly)!
    expect(s.p.slice(0, 3)).toEqual([100, 101, 50]); expect(s.p.slice(-3)).toEqual([500, 101, 50])
    for (let i = 1; i < s.p.length; i += 3) expect(s.p[i]).toBe(101)
    expect(straighten(stroke([100, 100, 50, 400, 200, 50, 200, 500, 50]))).toBe(null)
    expect(straighten(stroke([100, 100, 50]))).toBe(null)
    // Nearly diagonal: the angle snaps to exactly 45°.
    const d = straighten(stroke([0, 0, 50, 60, 70, 50, 130, 135, 50, 200, 210, 50]))!
    expect(d.p[4] - d.p[1]).toBe(d.p[3] - d.p[0])
  })
  it('the lasso catches what mostly lies in the loop', () => {
    const ring: [number, number][] = [[0, 0], [100, 0], [100, 100], [0, 100]]
    expect(lassoed(stroke([10, 10, 50, 90, 10, 50, 90, 90, 50]), ring)).toBe(true)
    expect(lassoed(stroke([150, 150, 50, 300, 150, 50]), ring)).toBe(false)
    // Half outside: it stays where it is.
    expect(lassoed(stroke([-50, 50, 50, 60, 50, 50, 400, 50, 50]), ring)).toBe(false)
  })
  it('what is selected can be moved and copied as a whole', () => {
    const s = moved(stroke([100, 100, 50, 200, 150, 70]), 250, -100)
    expect(s.p).toEqual([350, 0, 50, 450, 50, 70])
    expect(boxOf([stroke([100, 100, 50, 300, 100, 50]), stroke([50, 500, 50, 60, 550, 50])])).toEqual([50, 100, 300, 550])
    expect(boxOf([])).toBe(null)
  })
})

describe('easier reading', async () => {
  const { setLook } = await import('../src/lib/theme')
  it('is a switch of its own, on for the whole app', () => {
    setLook({ easier: true }); expect(document.documentElement.dataset.read).toBe('easier')
    setLook({ easier: false }); expect(document.documentElement.dataset.read).toBe('normal')
    expect(JSON.parse(localStorage.getItem('akademiq-theme')!).easier).toBe(false)
  })
})

describe('the three designs', async () => {
  const { setLook, DESIGNS } = await import('../src/lib/theme'), boot = readFileSync('public/boot.js', 'utf8'), root = document.documentElement
  it('starts with the classic one, and changes at once without touching the colours', () => {
    expect(root.dataset.look).toBe('classic')
    const theme = root.dataset.theme
    for (const design of ['studio', 'folio'] as const) {
      setLook({ design }); expect(root.dataset.look).toBe(design); expect(root.dataset.theme).toBe(theme)
      expect(JSON.parse(localStorage.getItem('akademiq-theme')!).design).toBe(design)
    }
    setLook({ design: 'classic' }); expect(root.dataset.look).toBe('classic')
  })
  it('is there before anything is drawn, and a value nobody knows means classic', () => {
    const begin = boot.slice(boot.indexOf('try { var look'), boot.indexOf('var seen'))
    for (const [stored, want] of [['{"theme":"dark","design":"studio"}', 'studio'], ['{"theme":"sepia","design":"folio"}', 'folio'], ['{"theme":"dark"}', 'classic'], ['{"design":"other"}', 'classic']]) {
      localStorage.setItem('akademiq-theme', stored); new Function(begin)(); expect(root.dataset.look).toBe(want)
    }
    expect(Object.keys(DESIGNS)).toEqual(['classic', 'studio', 'folio'])
    // boot.js runs without the program, so it has a list of its own.
    for (const d of Object.keys(DESIGNS)) { localStorage.setItem('akademiq-theme', JSON.stringify({ design: d })); new Function(begin)(); expect(root.dataset.look).toBe(d) }
    setLook({ design: 'classic' })
  })
  it.each(['studio', 'folio'])('keeps every rule of %s to itself', name => {
    const flat = readFileSync(`src/styles/${name}.css`, 'utf8').replace(/\/\*[\s\S]*?\*\//g, '')
    let depth = 0, media = 0
    for (const m of flat.matchAll(/([^{};]*)([{};])/g)) {
      const head = m[1].trim()
      if (m[2] === '{') { if (depth === media) { if (/^@media/.test(head)) media++; else if (!head.startsWith(`@keyframes ${name}-`)) for (const one of head.split(/,(?![^(]*\))/)) expect(one.trim().replace(/^:where\(/, '').startsWith(`:root[data-look="${name}"]`), one).toBe(true) } depth++ }
      if (m[2] === '}') { depth--; if (depth < media) media = depth }
    }
    expect(depth).toBe(0)
  })
})

describe('the voice of aka', async () => {
  const { downsample } = await import('../src/lib/mic'), { speakable, speechLang } = await import('../src/lib/voice')
  it('hears with the code of the course, and reads answers without formulas and drawings', () => {
    expect(speechLang('de')).toBe('de-DE'); expect(speechLang('ar')).toBe('ar-SA'); expect(speechLang('xx')).toBe(navigator.language || 'en-US')
    expect(speakable('## Look\n\n$E = mc^2$ and ```plot\n{}\n``` [the loss](T3)')).toBe('Look formula and the loss')
  })
  it('thins the sound down to 16 kHz, and keeps what already fits', () => {
    expect(downsample(new Float32Array([0, 1]), 16000, 16000)).toHaveLength(2)
    expect(downsample(new Float32Array([]), 48000, 16000)).toHaveLength(0)
    const a = new Float32Array(48000).map((_, i) => Math.sin(i / 10))
    expect(Math.abs(downsample(a, 48000, 16000).length - 16000)).toBeLessThanOrEqual(1)
    expect(downsample(a, 48000, 16000)[10]).toBeCloseTo(a[30], 1)
  })
})

describe('lecture pages for aka', async () => {
  const { pickPages } = await import('../src/lib/tutor')
  it('are the ones that speak of the question, the best two, first named first', () => {
    expect(pickPages(['about the weather', 'gradient descent steps', 'the gradient of the loss and more gradient words'], ['gradient'])).toEqual([2, 3])
    expect(pickPages(['nothing here', 'nothing there'], ['gradient'])).toEqual([])
  })
})

describe('mock exams', async () => {
  const { pick } = await import('../src/lib/mock')
  const sheet = (id: string, n: number): any => ({ id, courseId: 'c', name: id, folder: '', order: 1, sha: id, size: 1, mime: 'application/pdf', category: 'exam', forId: null, markers: Array.from({ length: n }, (_, i) => ({ id: `${i + 1}`, label: `${i + 1}`, title: `T${i + 1}`, points: 5, page: 1, y: 0 })), bands: [] })
  it('take problems one after the other from every source, exams first', () => {
    expect(pick([sheet('e1', 3), sheet('e2', 3)], [sheet('q1', 3)], 8).map(p => `${p.file.id}/${p.marker}`)).toEqual(['e1/1', 'e2/1', 'q1/1', 'e1/2', 'e2/2', 'q1/2', 'e1/3', 'e2/3'])
    expect(pick([sheet('e1', 2)], [], 8)).toHaveLength(2)
    expect(pick([], [], 8)).toEqual([])
  })
})

describe('questions for Anki', async () => {
  const { cards, ankiFile } = await import('../src/lib/anki')
  const lesson = { id: 'c/t1', sections: [{ kind: 'explanation' as const, text: 'x' }], cards: [{ q: 'What is **w**?\nwith a second line', a: 'A weight.\n```plot\nbroken\n```' }], images: [], model: 'm', at: 1 } as any
  const term = { id: 't', courseId: 'c', place: 'p#0', start: 0, quote: 'q', term: 'gradient', around: '', text: 'Slope of\nthe loss.', model: 'm', at: 1 } as any
  it('are the cards and terms, one line each, with newlines made readable', () => {
    expect(cards([lesson], [term])).toEqual([
      'What is **w**?<br>with a second line\tA weight.\takademiq',
      'gradient\tSlope of<br>the loss.\takademiq',
    ])
    expect(cards([], [])).toEqual([])
    expect(ankiFile('Linear algebra I')).toBe('anki - Linear algebra I.txt')
  })
})

describe('finding in a course', async () => {
  const { find } = await import('../src/lib/search')
  const what = {
    courseId: 'c',
    plan: { topics: [{ id: 't1', title: 'Gradient descent', summary: 'The update rule and the learning rate', sources: [], problems: [] }] },
    lessons: [{ id: 'c/t1', sections: [{ kind: 'explanation', text: 'The learning rate decides how far each step goes.' }], cards: [], images: [], model: 'm', at: 1 }] as any[],
    typesets: [{ id: 'a/1', courseId: 'c', sha: 's', solutionSha: '', text: '**1)** Compute one step of gradient descent.', solution: 'w becomes 0.8', images: [], doubt: false, model: 'm', at: 1 }] as any[],
    terms: [{ id: 'x', courseId: 'c', place: 'p#0', start: 0, quote: 'q', term: 'learning rate', around: '', text: 'How far a step goes.', model: 'm', at: 1 }] as any[],
    files: [{ id: 'f', courseId: 'c', path: '', name: 'Exercise 5.pdf', folder: 'Course', order: 1, sha: 'f', size: 1, mime: 'application/pdf', category: 'exercise', forId: null, markers: [], bands: [] }] as any[],
  }
  it('names first what says the word in its name, and every kind has its own way back', () => {
    const hits = find('learning rate', what)
    expect(hits.map(h => h.kind)).toEqual(['topic', 'term', 'chapter'])
    expect(hits[1].title).toBe('learning rate'); expect(hits[2].href).toBe('#/c/c/t/t1')
    expect(find('gradient', what).map(h => h.kind)).toEqual(['topic', 'problem'])
    expect(find('exercise 5', what).map(h => h.kind)).toEqual(['file'])
    expect(find('0.8', what).map(h => h.kind)).toEqual(['problem'])
    expect(find('a', what)).toEqual([]); expect(find('  ', what)).toEqual([])
  })
})

describe('weak spots', async () => {
  const { statsOf } = await import('../src/lib/stats')
  const file = (id: string): any => ({ id, courseId: 'c', name: id + '.pdf', folder: '', order: 1, sha: id, size: 1, mime: 'application/pdf', category: 'exercise', forId: null, markers: [{ id: '1', label: '1', title: 'T', points: 5, page: 1, y: 0 }], bands: [] })
  it('are the topics that lost points, worst first, and only where something was checked', () => {
    const input = {
      courses: [{ id: 'c', title: 'C', lang: 'en', moodleKey: null, createdAt: 0, importedAt: 0 }],
      files: [file('a')],
      progress: [], times: [],
      plans: [{ id: 'p', courseId: 'c', model: 'm', at: 1, topics: [{ id: 't1', title: 'Worst', summary: '', sources: [], problems: ['a/1'] }, { id: 't2', title: 'Middle', summary: '', sources: [], problems: [] }, { id: 't3', title: 'Good', summary: '', sources: [], problems: [] }] }],
      checks: [
        { id: '1', courseId: 'c', problemId: 'a/1', at: 2, score: 2, good: [], wrong: [], summary: '', model: 'm', official: false },
        { id: '2', courseId: 'c', problemId: '', at: 3, score: 4.5, good: [], wrong: [], summary: '', model: 'm', official: false },
      ],
      attempts: [],
    }
    const s = statsOf(input as any, 'c')
    expect(s.weak.map(t => t.id)).toEqual(['t1']); expect(s.weak[0].score).toBe(2)
  })
})

describe('the plan for the exam', async () => {
  const { examPlan } = await import('../src/lib/plan')
  const now = new Date('2026-12-23T12:00')
  it('spreads the open topics over the days, in order, and keeps the last days for repeating', () => {
    const topics = [1, 2, 3, 4, 5, 6].map(n => ({ id: `t${n}`, title: `T${n}`, work: 4 }))
    const plan = examPlan('2026-12-31', topics, now)
    expect(plan).toHaveLength(8)
    expect(plan[0]).toMatchObject({ day: '2026-12-23', items: [{ id: 't1' }] })
    expect(plan.slice(0, 6).map(d => d.items.map(i => i.id))).toEqual([['t1'], ['t2'], ['t3'], ['t4'], ['t5'], ['t6']])
    expect(plan[6].note).toContain('Repeat'); expect(plan[7].items).toEqual([])
  })
  it('puts small topics on one day and heavy ones alone, and leaves out what is done', () => {
    const plan = examPlan('2026-12-25', [{ id: 'a', title: 'A', work: 1 }, { id: 'b', title: 'B', work: 2 }, { id: 'c', title: 'C', work: 9 }, { id: 'd', title: 'D', work: 0 }], now)
    expect(plan.map(d => d.items.map(i => i.id))).toEqual([['a', 'b'], ['c']])
    expect(examPlan('2026-12-23', [{ id: 'a', title: 'A', work: 1 }], now)).toEqual([])
  })
  it('is only repeating when everything is worked through', () => {
    const plan = examPlan('2026-12-27', [{ id: 'a', title: 'A', work: 0 }, { id: 'b', title: 'B', work: 0 }], now)
    expect(plan.map(d => d.note?.slice(0, 6))).toEqual(['Repeat', 'Repeat'])
  })
})

describe('spaced repetition', async () => {
  const db = await import('../src/lib/db'), { answer, idOf, next, queue } = await import('../src/lib/review')
  const now = new Date('2026-12-23T12:00')
  it('comes back the next day after the first time, and takes longer every time', () => {
    const first = next(undefined, 'c', 'x', 'got', now)
    expect(first).toMatchObject({ due: '2026-12-24', days: 1, n: 1 })
    const second = next(first, 'c', 'x', 'got', now)
    expect(second.due).toBe('2026-12-26'); expect(second.days).toBe(3)
    expect(next(second, 'c', 'x', 'got', now).days).toBe(7)
    expect(next({ ...first, days: 90 }, 'c', 'x', 'got', now).days).toBe(180)
  })
  it('easy comes back later, forgotten the same day, and grows more slowly from then on', () => {
    const first = next(undefined, 'c', 'x', 'easy', now)
    expect(first.due).toBe('2026-12-26'); expect(first.factor).toBeCloseTo(2.31)
    const forgotten = next(first, 'c', 'x', 'again', now)
    expect(forgotten.due).toBe('2026-12-23'); expect(forgotten.factor).toBeCloseTo(first.factor * 0.6)
    expect(next(forgotten, 'c', 'x', 'got', now).days).toBe(1)
    expect(next(next(forgotten, 'c', 'x', 'again', now), 'c', 'x', 'got', now).factor).toBe(1.3)
  })
  it('hard keeps the item near, and the difficulty grows with easy', () => {
    const base = { id: 'x', courseId: 'c', due: '2026-12-24', days: 7, n: 2, factor: 2.2, at: 1 }
    const hard = next(base, 'c', 'x', 'hard', now)
    expect(hard.days).toBe(9); expect(hard.factor).toBeCloseTo(2.09)
    expect(next({ ...base, days: 1 }, 'c', 'x', 'hard', now).days).toBe(1)
    expect(next(base, 'c', 'x', 'easy', now).factor).toBeCloseTo(2.31)
  })
  it('lists what is due first, then what is new, and answering keeps it away', async () => {
    db.openAccount('u' + Math.random())
    await db.put('course', { id: 'c', title: 'C', lang: 'en', moodleKey: null, createdAt: 0, importedAt: 0 })
    await db.put('lesson', { id: 'c/t1', courseId: 'c', sections: [{ kind: 'explanation', text: 'x' }], cards: [{ q: 'What?', a: 'That.' }], images: [], model: 'm', at: 1 })
    await db.put('term', { id: 't', courseId: 'c', place: 'p#0', start: 0, quote: 'q', term: 'gradient', around: '', text: 'slope', model: 'm', at: 1 })
    await db.put('review', { id: idOf.term('t'), courseId: 'c', due: '2026-12-22', days: 1, n: 1, factor: 2.2, at: 1 })
    const list = await queue('c', now)
    expect(list.map(x => x.id)).toEqual([idOf.term('t'), idOf.card('c/t1', 0)]); expect(list[0].href).toBeUndefined(); expect(list[1].href).toContain('/t/t1')
    await answer('c', list[0], 'got', now)
    expect((await queue('c', now)).map(x => x.id)).toEqual([idOf.card('c/t1', 0)])
    expect((await db.list('review', 'c')).map(r => r.due)).toEqual(['2026-12-26'])
  })
})

describe('simpler wording', async () => {
  const db = await import('../src/lib/db'), { knownSimpler, simplify } = await import('../src/lib/simpler'), { backend } = await import('../src/lib/backend'), { knownTerm } = await import('../src/lib/terms')
  beforeEach(async () => { db.openAccount('u' + Math.random()); await db.put('course', { id: 'c', title: 'C', lang: 'en', moodleKey: null, createdAt: 0, importedAt: 0 }) })
  const pick = { place: 'p#1', start: 5, quote: 'A passage about gradient descent with many long words.', term: 'A passage about gradient descent with many long words.', around: 'before A passage about gradient descent with many long words. after' }
  const where = { courseId: 'c', title: 'Chapter 1' }
  it('is asked from the cloud, kept with the passage, and found again without a new request', async () => {
    const ai = vi.spyOn(backend, 'ai')
    const r = await simplify(pick, where, 'cloud')
    expect(ai.mock.calls[0][0]).toMatchObject({ mode: 'simplify', lang: 'en', problem: undefined }); expect(String(ai.mock.calls[0][0].context)).toContain('PASSAGE: A passage')
    expect(r.text).toBe('Look at part b.'); expect(r.simpler).toBe(true)
    expect((await db.list('term', 'c'))[0].simpler).toBe(true)
    ai.mockClear()
    const again = await simplify(pick, where, 'cloud'); expect(again.text).toBe('Look at part b.'); expect(ai.mock.calls).toHaveLength(0)
    expect((await knownSimpler('c', pick))?.text).toBe('Look at part b.')
  })
  it('is a different thing from an explained term, and neither finds the other', async () => {
    vi.spyOn(backend, 'ai')
    await simplify(pick, where, 'cloud')
    await db.put('term', { id: 't1', courseId: 'c', place: pick.place, start: pick.start, quote: pick.quote, term: pick.term, around: pick.around, text: 'explanation', model: 'm', at: 1 })
    expect((await knownTerm('c', pick.term, pick.place))?.id).toBe('t1')
    const found = await knownSimpler('c', pick); expect(found?.simpler).toBe(true); expect(found?.id).not.toBe('t1')
  })
})
