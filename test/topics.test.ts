import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, test, vi } from 'vitest'
import type { CourseRec, DailyRec, FileRec, LessonRec, PlanRec, QuizRec, ReviewRec, TermRec, Topic } from '../src/lib/types'
import { piecesOf, type Ask } from '../worker/prompts'

;(globalThis as any).window ??= globalThis
vi.mock('../src/lib/pdf', () => ({ pdfOf: vi.fn(), loadPdf: vi.fn() }))
const { ai, askLocal } = vi.hoisted(() => ({ ai: vi.fn(), askLocal: vi.fn() })), on = { signedIn: false }
vi.mock('../src/lib/backend', async o => ({ ...(await o<object>()), backend: { signedIn: () => on.signedIn, ai, sources: async () => [] } }))
vi.mock('../src/lib/local', () => ({ askLocal, hasLocal: () => false }))
const db = await import('../src/lib/db'), { addTopics, deleteTopic, isThere, materialForMore, mergeTopics, moveTopic, orderTopics, renameTopic, settleTopics, suggestMore } = await import('../src/lib/topics'), { scopeOf, isOn, pagesKey, progressOf, startWriting, stopWriting, topicIds } = await import('../src/lib/writer'), { merge } = await import('../src/lib/merge'), { piecesOf: textsToTranslate, shownOf } = await import('../src/lib/translate'), { queue } = await import('../src/lib/review')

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

const lesson = (id: string, more: Partial<LessonRec> = {}): LessonRec => ({ id: `c/${id}`, courseId: 'c', sections: [{ kind: 'explanation', text: `About ${id}.` }], cards: [{ q: `Question ${id}`, a: `Answer ${id}` }], images: [], model: 'm', at: 1, ...more })
const term = (id: string, place: string): TermRec => ({ id, courseId: 'c', place, start: 0, quote: 'About', term: 'About', around: '', text: 'x', model: 'm', at: 1 })
const review = (id: string, at = 1): ReviewRec => ({ id, courseId: 'c', due: '2030-01-01', days: 7, n: 3, factor: 2, at })
const quiz = (id: string, topicId: string): QuizRec => ({ id, courseId: 'c', topicId, title: id, questions: [], tries: [], model: 'm', at: 1 })
const daily: DailyRec = { id: 'c', courseId: 'c', day: '2026-12-24', problems: [{ k: 's/1', why: '' }], cards: [{ k: 'card:c/a:0', why: '' }, { k: 'card:c/b:0', why: '' }, { k: 'term:ta', why: '' }], topics: [{ k: 'a', why: '' }, { k: 'b', why: '' }], ticked: { 'topic a': 5, 's/1': 6 }, skipped: ['a'], revised: { a: 9, b: 4 }, at: 1 }
const now = async () => (await db.get('plan', 'c'))!, names = async () => (await now()).topics.map(t => t.title)
const three = () => [topic('a', 'Groups'), topic('b', 'Rings'), topic('d', 'Fields')]
/** A course in which everything that can belong to a topic belongs to `a`, and some of it to `b`. */
async function full() {
  await db.put('plan', plan([topic('a', 'Groups', { problems: ['s/1', 's/2'], sources: [{ fileId: 'f1', from: 1, to: 2 }] }), topic('b', 'Rings', { problems: ['s/2', 's/3'], sources: [{ fileId: 'f1', from: 3, to: 4 }] }), topic('d', 'Fields')]))
  await db.put('lesson', lesson('a', { from: 'f1:1-2', images: [{ sha: 'x', page: 1 }], web: [{ title: 'A', url: 'a' }], sections: [{ kind: 'explanation', text: 'About a ![p](fig:1:0,0,9,9) [1].' }, { kind: 'formulas', text: 'Only a.' }] }),
    lesson('b', { from: 'f1:3-4', images: [{ sha: 'y', page: 2 }, { sha: 'y', page: 3 }], web: [{ title: 'B', url: 'b' }], cards: [{ q: 'b0', a: '' }, { q: 'b1', a: '' }] }))
  await db.put('term', term('ta', 'c/a/explanation#0'), term('tb', 'c/b/explanation#0'))
  await db.put('review', review('card:c/a:0'), review('card:c/b:0'), review('term:ta'), review('term:tb'))
  await db.put('quiz', quiz('qa', 'a'), quiz('qb', 'b'))
  await db.put('file', file('set', { mime: 'text/x-practice', topicId: 'a' }), file('nb1', { mime: 'application/x-ipynb+json', category: 'note', topicId: 'a' }), file('nb2', { mime: 'application/x-ipynb+json', category: 'note', topicId: 'a', topicIds: ['a', 'b', 'd'] }))
  await db.put('daily', daily)
}
const cardsNow = async () => (await queue('c', new Date('2031-01-01'))).map(i => [i.q, i.review?.n])

describe('renaming a topic', () => {
  test('changes its name and description, and nothing else', async () => {
    await db.put('plan', plan(three())); await renameTopic('c', 'b', { title: '  Rings  and ideals ', summary: ' New. ' })
    expect((await now()).topics[1]).toEqual({ id: 'b', title: 'Rings and ideals', summary: 'New.', sources: [], problems: [], named: expect.any(Number) })
    await renameTopic('c', 'b', { title: 'Ideals' }); expect((await now()).topics[1].summary).toBe('New.')
  })
  test('refuses names that are taken or empty, but not a new spelling of its own', async () => {
    await db.put('plan', plan(three()))
    await expect(renameTopic('c', 'b', { title: 'groups!' })).rejects.toMatchObject({ why: 'taken' }); await expect(renameTopic('c', 'b', { title: ' ' })).rejects.toMatchObject({ why: 'empty' }); await expect(renameTopic('c', 'x', { title: 'X' })).rejects.toMatchObject({ why: 'gone' })
    expect(await now()).toEqual(plan(three()))
    await renameTopic('c', 'b', { title: 'RINGS' }); expect(await names()).toEqual(['Groups', 'RINGS', 'Fields'])
  })
  test('looks up the new name if the old one was looked up', async () => {
    await db.put('plan', plan([topic('a', 'Groups', { look: 'Groups' }), topic('b', 'Rings', { look: 'Ring (mathematics)' })]))
    await renameTopic('c', 'a', { title: 'Symmetry' }); await renameTopic('c', 'b', { title: 'Ideals' })
    expect((await now()).topics.map(t => t.look)).toEqual(['Symmetry', 'Ring (mathematics)'])
  })
  test('keeps the other names translated', async () => {
    const p = plan(three()), shown = { ...course, show: 'de', langs: ['de'] }; await db.put('course', shown); await db.put('plan', p)
    const [piece] = await textsToTranslate(shown)
    await db.put('translation', { id: 'c/de/plan', courseId: 'c', lang: 'de', what: 'plan', sig: piece.sig, texts: piece.texts.map(t => `de ${t}`), model: 'm', at: 1 })
    await renameTopic('c', 'b', { title: 'Ideals' }); await moveTopic('c', 'd', -2); await deleteTopic('c', 'a')
    expect((await shownOf(shown)).plan(shown, await now()).topics.map(t => t.title)).toEqual(['de Fields', 'Ideals'])
  })
})

describe('the order of topics', () => {
  test('changes one step at a time, and stops at the ends', async () => {
    await db.put('plan', plan(three()))
    await moveTopic('c', 'd', -1); expect(await names()).toEqual(['Groups', 'Fields', 'Rings'])
    await moveTopic('c', 'a', 1); expect(await names()).toEqual(['Fields', 'Groups', 'Rings'])
    const before = await now(); await moveTopic('c', 'd', -1); expect(await now()).toEqual(before)
    await Promise.all([moveTopic('c', 'd', 1), moveTopic('c', 'd', 1)]); expect(await names()).toEqual(['Groups', 'Rings', 'Fields'])
  })
  test('can be given as a whole. Topics that were added meanwhile come last', async () => { await db.put('plan', plan(three())); await orderTopics('c', ['d', 'x', 'a']); expect(await names()).toEqual(['Fields', 'Groups', 'Rings']) })
})

describe('deleting a topic', () => {
  test('takes what belongs only to it, and leaves the work of the person', async () => {
    await full(); await deleteTopic('c', 'a')
    expect(await names()).toEqual(['Rings', 'Fields'])
    expect((await db.list('lesson', 'c')).map(l => l.id)).toEqual(['c/b']); expect((await db.list('term', 'c')).map(t => t.id)).toEqual(['tb'])
    expect((await db.list('review', 'c')).map(r => r.id).sort()).toEqual(['card:c/b:0', 'term:tb']); expect((await db.list('quiz', 'c')).filter(q => !q.deleted).map(q => q.id)).toEqual(['qb'])
    const files = new Map((await db.list('file', 'c')).map(f => [f.id, f]))
    expect([...files.values()].some(f => f.deleted)).toBe(false); expect(files.get('set')).not.toHaveProperty('topicId')
    expect(files.get('nb1')).toMatchObject({ topicIds: [] }); expect(files.get('nb1')).not.toHaveProperty('topicId'); expect(files.get('nb2')).toMatchObject({ topicId: 'b', topicIds: ['b', 'd'] })
    expect(await db.get('daily', 'c')).toMatchObject({ problems: [{ k: 's/1' }], cards: [{ k: 'card:c/b:0' }], topics: [{ k: 'b' }], ticked: { 's/1': 6 }, skipped: [], revised: { b: 4 } })
    expect(JSON.stringify(await db.get('daily', 'c'))).not.toContain('topic a')
  })
  test('its files do not count as new, its name is not used again, and it no longer counts as failed', async () => {
    const { known: _, ...old } = plan([topic('t1', 'Groups', { sources: [{ fileId: 'f9', from: 1, to: 2 }] })]); await db.put('plan', old); await db.setMeta('fails:c', { 'c/t1': 3, 'c/t11': 1 })
    await deleteTopic('c', 't1')
    expect(await now()).toMatchObject({ topics: [], known: ['f9'], removed: { t1: { to: '', title: 'Groups' } } }); expect(await topicIds('c')).toContain('t1'); expect(await db.meta('fails:c')).toEqual({ 'c/t11': 1 }); expect((await progressOf('c')).failed).toBe(0)
  })
})

describe('merging topics', () => {
  test('puts everything of one into the other', async () => {
    await full(); await mergeTopics('c', 'b', 'a')
    const p = await now(), a = p.topics[0], l = (await db.get('lesson', 'c/a'))!
    expect(p.topics.map(t => t.id)).toEqual(['a', 'd']); expect(a).toMatchObject({ title: 'Groups', summary: 'Know Groups. Know Rings.', problems: ['s/1', 's/2', 's/3'], sources: [{ from: 1 }, { from: 3 }] })
    expect(l.sections).toEqual([{ kind: 'explanation', text: 'About a ![p](fig:1:0,0,9,9) [1].\n\n### Rings\n\nAbout b.' }, { kind: 'formulas', text: 'Only a.' }])
    expect(l.cards.map(c => c.q)).toEqual(['Question a', 'b0', 'b1']); expect(l.images).toHaveLength(3); expect(l.web).toHaveLength(2)
    // The writer must see it as finished, or it would write over it.
    expect(l.from).toBe(pagesKey(a)); expect((await progressOf('c')).topicsDone).toBe(1)
    expect(await db.get('lesson', 'c/b')).toBeUndefined(); expect((await db.list('term', 'c')).map(t => t.place)).toEqual(['c/a/explanation#0', 'c/a/explanation#0'])
    expect((await db.list('review', 'c')).map(r => r.id).sort()).toEqual(['card:c/a:0', 'card:c/a:1', 'term:ta', 'term:tb'])
    expect((await db.list('quiz', 'c')).map(q => [q.topicId, !!q.deleted])).toEqual([['a', false], ['a', false]]); expect((await db.get('file', 'nb2'))).toMatchObject({ topicId: 'a', topicIds: ['a', 'd'] })
    expect(await db.get('daily', 'c')).toMatchObject({ cards: [{ k: 'card:c/a:0' }, { k: 'card:c/a:1' }, { k: 'term:ta' }], topics: [{ k: 'a' }], revised: { a: 9 } })
  })
  test('figures and sources of the second text count on', async () => {
    await full(); await mergeTopics('c', 'a', 'b')
    expect((await db.get('lesson', 'c/b'))!.sections[0].text).toBe('About b.\n\n### Groups\n\nAbout a ![p](fig:3:0,0,9,9) [2].')
    expect(await db.get('file', 'set')).toMatchObject({ topicId: 'b' }); expect(await cardsNow()).toEqual(expect.arrayContaining([['b0', 3], ['Question a', 3], ['b1', undefined]]))
  })
  test('a topic without a text takes over the text of the other one', async () => {
    await full(); await mergeTopics('c', 'a', 'd')
    expect(await db.get('lesson', 'c/d')).toMatchObject({ sections: [{ kind: 'explanation' }, { kind: 'formulas' }], cards: [{ q: 'Question a' }], from: 'f1:1-2' }); expect((await db.list('review', 'c')).map(r => r.id)).toContain('card:c/d:0')
  })
  test('keeps the translation if both were translated', async () => {
    await full()
    for (const p of await textsToTranslate(course)) await db.put('translation', { id: `c/de/${p.what}`, courseId: 'c', lang: 'de', what: p.what, sig: p.sig, texts: p.texts.map(t => `de ${t}`), model: 'm', at: 1 })
    await mergeTopics('c', 'a', 'b')
    const l = (await shownOf({ ...course, show: 'de' })).lesson((await db.get('lesson', 'c/b'))!)
    expect(l.sections[0].text).toBe('de About b.\n\n### Groups\n\nde About a ![p](fig:3:0,0,9,9) [2].'); expect(l.cards.at(-1)!.q).toBe('de Question a')
  })
  test('twice in a row, and settling again changes nothing', async () => {
    await full(); await mergeTopics('c', 'a', 'b'); await mergeTopics('c', 'b', 'd')
    const l = (await db.get('lesson', 'c/d'))!; expect(l.took).toEqual({ b: 0, a: 2 }); expect(l.cards).toHaveLength(3)
    const all = JSON.stringify((await db.allRows()).map(r => r.data)); await settleTopics('c'); expect(JSON.stringify((await db.allRows()).map(r => r.data))).toBe(all)
    // Something that another device still did in the first topic.
    await db.put('lesson', lesson('a')); await db.put('review', review('card:c/a:0', 99)); await db.put('term', term('late', 'c/a/idea#0'))
    await settleTopics('c')
    expect((await db.get('lesson', 'c/d'))!.cards).toHaveLength(3); expect(await db.get('lesson', 'c/a')).toBeUndefined(); expect(await db.get('review', 'card:c/d:2')).toMatchObject({ at: 99 }); expect((await db.get('term', 'late'))!.place).toBe('c/d/idea#0')
  })
  test('needs two topics that are there', async () => { await db.put('plan', plan(three())); await mergeTopics('c', 'a', 'a'); await expect(mergeTopics('c', 'a', 'x')).rejects.toMatchObject({ why: 'gone' }); expect(await now()).toEqual(plan(three())) })
})

test('the topics of an archived course cannot be changed', async () => {
  await full(); await db.put('course', { ...course, archived: 5 })
  const before = JSON.stringify(await db.allRows())
  for (const f of [() => renameTopic('c', 'a', { title: 'X' }), () => moveTopic('c', 'a', 1), () => orderTopics('c', ['d']), () => deleteTopic('c', 'a'), () => mergeTopics('c', 'a', 'b')]) await expect(f()).rejects.toMatchObject({ why: 'archived' })
  await settleTopics('c'); expect(JSON.stringify(await db.allRows())).toBe(before)
})

describe('two devices that change the topics', () => {
  const join = (a: PlanRec, b: PlanRec) => merge('plan', a, b).data as PlanRec, ids = (p: PlanRec) => p.topics.map(t => t.id)
  const own = () => [topic('a', 'Groups', { own: true, problems: ['s/1'] }), topic('b', 'Rings', { own: true }), topic('d', 'Fields')]
  const gone = (id: string, to = '') => ({ ...plan(own().filter(t => t.id !== id)), removed: { [id]: { to, title: id } } })
  test('a deleted topic does not come back, on either side', () => { expect(ids(join(gone('a'), plan(own())))).toEqual(['b', 'd']); expect(ids(join(plan(own()), gone('a')))).toEqual(['b', 'd']) })
  test('the later name counts, and the later order', () => {
    const a = plan(own()), b = plan([own()[2], { ...own()[0], title: 'New', named: 5 }, own()[1]])
    expect(join(a, { ...b, sorted: 5 }).topics.map(t => t.title)).toEqual(['Fields', 'New', 'Rings']); expect(join({ ...a, sorted: 9 }, { ...b, sorted: 5 }).topics.map(t => t.title)).toEqual(['New', 'Rings', 'Fields'])
  })
  test('a merge on the other device keeps what the topic got here', () => { const p = join(plan([{ ...own()[0], problems: ['s/1', 's/9'] }, ...own().slice(1)]), gone('a', 'b')); expect(ids(p)).toEqual(['b', 'd']); expect(p.topics[0].problems).toEqual(['s/1', 's/9']) })
  test('merging counts more than deleting', () => {
    expect(join(gone('a'), gone('a', 'b')).removed).toEqual({ a: { to: 'b', title: 'a' } })
    // The topic that took one in was deleted elsewhere: it stays, with its text.
    for (const p of [join(gone('b'), gone('a', 'b')), join(gone('a', 'b'), gone('b'))]) { expect(ids(p)).toContain('b'); expect(ids(p)).not.toContain('a') }
    const took = lesson('b', { took: { a: 1 } }); expect(merge('lesson', { ...lesson('b'), gone: true }, took)).toEqual({ data: took, dirty: false }); expect(merge('lesson', { ...took, gone: true }, took).data.gone).toBe(true)
  })
  test('each topic merged into the other one leaves one of them', () => { const p = join(gone('a', 'b'), gone('b', 'a')); expect(ids(p)).toEqual(['b', 'd']); expect(ids(join(gone('b', 'a'), gone('a', 'b')))).toEqual(['a', 'd']) })
})

test('what the person changes while AI plans is kept', async () => {
  on.signedIn = true
  await db.put('plan', plan([topic('t1', 'Groups'), topic('t2', 'Rings', { problems: ['s/1'] }), topic('t3', 'Fields')]))
  await db.put('file', file('f2', { splitTried: 'f2', bands: [{ top: 0, bottom: 1 }], markers: [{ id: '1', label: '1', title: 'X', points: null, page: 1, y: 0 }] }))
  ai.mockImplementation(async (a: Ask) => { if (a.mode !== 'plan') throw new Error('later'); await renameTopic('c', 't1', { title: 'Symmetry' }); await mergeTopics('c', 't2', 't1'); await moveTopic('c', 't3', -1); await stopWriting('c'); return { text: 'TOPIC | T2\nPROBLEMS | P1', model: 'x', cut: false } })
  await startWriting('c')
  await vi.waitFor(async () => expect((await now()).model).toBe('x'))
  expect(await names()).toEqual(['Fields', 'Symmetry']); expect((await now()).topics[1].problems).toEqual(['s/1', 'f2/1'])
})
