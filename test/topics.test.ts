import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { CourseRec, FileRec, PlanRec, Topic } from '../src/lib/types'
import { piecesOf, type Ask } from '../worker/prompts'

;(globalThis as any).window ??= globalThis
vi.mock('../src/lib/pdf', () => ({ pdfOf: vi.fn(), loadPdf: vi.fn() }))
const { ai, askLocal } = vi.hoisted(() => ({ ai: vi.fn(), askLocal: vi.fn() })), on = { signedIn: false }
vi.mock('../src/lib/backend', async o => ({ ...(await o<object>()), backend: { signedIn: () => on.signedIn, ai, sources: async () => [] } }))
vi.mock('../src/lib/local', () => ({ askLocal, hasLocal: () => false }))
const db = await import('../src/lib/db'), { addTopics, isThere, materialForMore, suggestMore } = await import('../src/lib/topics'), { scopeOf, isOn, startWriting, stopWriting } = await import('../src/lib/writer'), { merge } = await import('../src/lib/merge')

const topic = (id: string, title: string, more: Partial<Topic> = {}): Topic => ({ id, title, summary: `Know ${title}.`, sources: [], problems: [], ...more })
const course = { id: 'c', title: 'Algebra', lang: 'en', moodleKey: null, createdAt: 1, importedAt: 1, info: 'Level: Bachelor' } as CourseRec
const plan = (topics: Topic[]): PlanRec => ({ id: 'c', courseId: 'c', topics, known: ['f1'], model: 'm', at: 1 })
const file = (id: string, more: Partial<FileRec> = {}) => ({ id, courseId: 'c', path: id, name: `${id}.pdf`, folder: '', order: 0, sha: id, size: 1, mime: 'application/pdf', category: 'exercise', forId: null, markers: [], bands: [], ...more }) as FileRec
let n = 0
beforeEach(async () => { on.signedIn = false; ai.mockReset(); askLocal.mockReset(); db.openAccount(`topics-${++n}`); await db.put('course', course) })

describe('topics that the person adds', () => {
  test('come after the others, which stay as they are', async () => {
    await db.put('plan', plan([topic('t1', 'Groups')]))
    const [id] = await addTopics(course, [{ title: '  Eigen  values ', summary: ' Find them. ' }], false)
    const p = (await db.get('plan', 'c'))!
    expect(p).toMatchObject({ known: ['f1'], model: 'm', topics: [topic('t1', 'Groups'), { id, title: 'Eigen values', summary: 'Find them.', look: 'Eigen values', sources: [], problems: [], own: true }] })
    expect(await isOn('c')).toBe(false)
  })
  test('can be the first ones, and files still find their topics later', async () => {
    await addTopics(course, [{ title: 'Rings', summary: '', look: 'Ring (mathematics)' }], false)
    expect(await db.get('plan', 'c')).toMatchObject({ courseId: 'c', known: [], topics: [{ title: 'Rings', look: 'Ring (mathematics)' }] })
  })
  test('without a name nothing is added', async () => { expect(await addTopics(course, [{ title: ' ', summary: 'x' }], true)).toEqual([]); expect(await db.get('plan', 'c')).toBeUndefined() })
  test('only they are written, if wanted', async () => {
    await db.put('plan', plan([topic('t1', 'Groups')]))
    const ids = await addTopics(course, [{ title: 'A', summary: '' }, { title: 'B', summary: '' }], true)
    expect(new Set(ids).size).toBe(2); expect(await isOn('c')).toBe(true); expect(await scopeOf('c')).toEqual({ topics: ids })
  })
  test('stay when AI finishes planning meanwhile', async () => {
    on.signedIn = true
    await db.put('plan', plan([topic('t1', 'Groups')])); await db.put('file', file('f2'))
    ai.mockImplementation(async (a: Ask) => { if (a.mode !== 'plan') throw new Error('later'); await addTopics(course, [{ title: 'Mine', summary: '' }], false); await stopWriting('c'); return { text: 'TOPIC | T1\nPROBLEMS | P1\nTOPIC | Fields | Know them.\nPROBLEMS | P1', model: 'x', cut: false } })
    // No reading by AI is needed for this sheet, it only has to find its topic.
    await db.update('file', 'f2', f => ({ ...f!, splitTried: 'f2', bands: [{ top: 0, bottom: 1 }], markers: [{ id: '1', label: '1', title: 'Fields', points: null, page: 1, y: 0 }] }))
    await startWriting('c')
    await vi.waitFor(async () => expect((await db.get('plan', 'c'))!.model).toBe('x'))
    const titles = (await db.get('plan', 'c'))!.topics.map(t => t.title)
    expect(titles).toContain('Groups'); expect(titles.at(-1)).toBe('Mine')
  })
  test('stay when two devices change the topics', () => {
    const mine = plan([topic('t1', 'Groups'), topic('u1', 'Here', { own: true })]), theirs = plan([topic('t1', 'Old'), topic('t2', 'Planned there'), topic('u2', 'There', { own: true })])
    expect(merge('plan', mine, theirs).data.topics.map((t: Topic) => t.title)).toEqual(['Groups', 'Here', 'There'])
    expect(merge('plan', { ...mine, gone: true }, theirs).data).toEqual({ ...mine, gone: true })
  })
})

describe('topics that AI suggests', () => {
  const answer = 'COURSE | Algebra\nTOPIC | groups! | Again.\nTOPIC | Galois theory | Solve it. | Galois theory\nTOPIC | Galois Theory | Twice.'
  test('it reads the course, and only new ones come back', async () => {
    await db.put('plan', plan([topic('t1', 'Groups')]))
    await db.put('file', file('f1', { category: 'lecture', name: 'Symmetry.pdf' }), file('n', { category: 'note', name: 'Secret.pdf' }))
    ai.mockResolvedValue({ text: answer, model: 'x', cut: false })
    expect(await suggestMore(course, { focus: 'roots', count: 3 }, 'cloud')).toEqual([{ title: 'Galois theory', summary: 'Solve it.', look: 'Galois theory', pages: [] }])
    const a = ai.mock.calls[0][0] as Ask
    expect(a).toMatchObject({ mode: 'outline', base: 'more', lang: 'en', title: 'Algebra' })
    for (const s of ['about 3', 'roots', 'Level: Bachelor', '- Groups', 'Symmetry']) expect(a.context).toContain(s)
    expect(a.context).not.toContain('Secret')
    expect((await db.get('plan', 'c'))!.topics).toHaveLength(1)
  })
  test('nothing new is an error', async () => {
    await db.put('plan', plan([topic('t1', 'Groups'), topic('t2', 'Galois theory')])); ai.mockResolvedValue({ text: answer, model: 'x', cut: false })
    await expect(suggestMore(course, { count: 3 }, 'cloud')).rejects.toThrow('no topics')
  })
  test('also on the device', async () => {
    askLocal.mockResolvedValue({ text: '{"topics":[{"title":"Rings","summary":"Know rings.","article":"Ring (mathematics)"}]}', model: 'device:s' })
    expect(await suggestMore(course, { count: 1 }, 'device')).toMatchObject([{ title: 'Rings', look: 'Ring (mathematics)' }]); expect(ai).not.toHaveBeenCalled()
  })
  test('the wish comes before everything that may be cut off', () => {
    const t = materialForMore(course, Array.from({ length: 200 }, (_, i) => topic(`t${i}`, `Long title ${i}`)), [], { focus: 'proofs', count: 5 }, 500)
    expect(t).toHaveLength(500); expect(t).toContain('proofs')
  })
  test('the task has its own words', () => { const words = (base: 'more' | 'web') => JSON.stringify(piecesOf({ mode: 'outline', base, lang: 'de', title: 'T', labels: [] } as Ask, [])); expect(words('more')).toContain('does not have yet'); expect(words('more')).toContain('German'); expect(words('web')).not.toContain('does not have yet') })
  test('names are compared without capitals and signs', () => { expect(isThere('C++', [{ title: 'C' }])).toBe(false); expect(isThere('“Matrizen & Räume”', [{ title: 'matrizen räume' }])).toBe(true) })
})
