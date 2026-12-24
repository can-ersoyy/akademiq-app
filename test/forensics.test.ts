import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../src/lib/pdf', () => ({ pdfOf: async () => { throw new Error('no PDF here') }, loadPdf: async () => { throw new Error('no PDF here') } }))
vi.mock('../src/lib/sync', () => ({ syncSoon: () => {}, openFile: async () => { throw new Error('no file') } }))
import * as db from '../src/lib/db'
import { backend } from '../src/lib/backend'
import { PRACTICE, problemsOf } from '../src/lib/course'
import { analyse, blueprint, guessTopic, makeBoss, materialForBoss, materialForPrint, pastExams, radar, readFingerprint, reportOf, sigOf, styleOf, whenOf, type Asked } from '../src/lib/forensics'
import { guessMinutes } from '../src/lib/exam'
import { readPractice } from '../src/lib/parse'
import { shapeOf } from '../worker/shapes'
import type { CourseRec, FileRec, Fingerprint, PlanRec, Topic, TypesetRec } from '../src/lib/types'

const exam = (id: string, name: string, points: (number | null)[], o: Partial<FileRec> = {}): FileRec => ({ id, courseId: 'c', path: name, name, folder: '', order: 0, sha: `s-${id}`, size: 0, mime: 'application/pdf', category: 'exam', forId: null, bands: [],
  markers: points.map((p, i) => ({ id: `${i + 1}`, label: `${i + 1}`, title: `Problem ${i + 1}`, points: p, page: 1, y: i / 10 })), ...o })
const topic = (id: string, title: string, problems: string[]): Topic => ({ id, title, summary: `About ${title}`, sources: [], problems })
// Bayes is in every exam, Kernels in the first two only, Trees never.
const files = [exam('c3', 'Klausur SS23.pdf', [10, 30]), exam('a1', 'Klausur SS21.pdf', [20, 20]), exam('b2', 'Klausur SS22.pdf', [50, 50])]
const topics = [topic('t1', 'Bayes', ['a1/1', 'b2/1', 'c3/1', 'c3/2']), topic('t2', 'Kernels', ['a1/2', 'b2/2', 'b2/1']), topic('t3', 'Decision trees', [])]
const course = { id: 'c', title: 'ML', lang: 'en', moodleKey: null, createdAt: 0, importedAt: 0 } as CourseRec

describe('when an exam was written', () => {
  it.each([['Klausur_WS22_23.pdf', 2023.1], ['Exam WiSe 2022/23', 2023.1], ['final SoSe 2022', 2022.5], ['Fall 2021 midterm', 2021.9], ['Exam 2023-07-14', 2023.5], ['Klausur vom 14.07.2023', 2023.5], ['2019 exam', 2019.5]])('%s', (name, want) => expect(whenOf({ name, path: name })).toBeCloseTo(want))
  it('says nothing if there is no date, and reads the cover page last', () => {
    expect(whenOf({ name: 'Klausur 3.pdf', path: 'x/IN2064.pdf' })).toBeNull()
    expect(whenOf({ name: 'Klausur.pdf', path: 'Klausur.pdf', intro: 'Final exam, Summer 2020' })).toBe(2020.5)
    expect(whenOf({ name: 'SS22 Retake', path: '' })!).toBeGreaterThan(whenOf({ name: 'SS22', path: '' })!)
  })
})

describe('counting without AI', () => {
  it('leaves out mock exams, deleted files and old versions', () => {
    expect(pastExams([...files, exam('m', 'Mock', [1], { mime: PRACTICE }), exam('d', 'D', [1], { deleted: true }), exam('r', 'R', [1], { replacedBy: 'a1' }), exam('e', 'E', [1], { category: 'exercise' })])).toHaveLength(3)
  })
  it('sorts by date and shares the points of each exam fairly', () => {
    const r = reportOf(files, topics)
    expect(r.exams.map(e => e.file.id)).toEqual(['a1', 'b2', 'c3']); expect(r).toMatchObject({ problems: 6, points: 180, dated: true, loose: 0 })
    const [bayes, kernels, trees] = r.topics
    // 1/2 of the first, 1/4 of the second (a problem about both is halved) and all of the third.
    expect(bayes).toMatchObject({ id: 't1', exams: 3, problems: 4, points: 85, missed: 0 }); expect(bayes.share).toBeCloseTo((0.5 + 0.25 + 1) / 3)
    expect(kernels).toMatchObject({ id: 't2', exams: 2, missed: 1, gap: 1 }); expect(bayes.share + kernels.share).toBeCloseTo(1); expect(trees).toMatchObject({ exams: 0, share: 0, missed: null })
    expect(r.pairs).toEqual([{ a: 't1', b: 't2', problems: 1, exams: 2 }])
  })
  it('tells what comes every time from what is overdue', () => {
    const l = reportOf(files, topics).likely
    expect(l.map(x => [x.topic.id, x.level])).toEqual([['t1', 'high'], ['t2', 'high']]); expect(l[0].why).toContain('In all 3'); expect(l[1].why).toContain('Overdue: in 2 of 3')
  })
  it('claims nothing about the order of exams without a date, or from one exam', () => {
    const r = reportOf([...files.slice(1), exam('x', 'Klausur.pdf', [10])], topics); expect(r.dated).toBe(false); expect(r.topics.every(t => t.missed === null)).toBe(true); expect(r.likely.some(l => /Overdue/.test(l.why))).toBe(false)
    expect(reportOf(files.slice(0, 1), topics).likely).toEqual([])
  })
  it('works without exams, topics, points or separated problems', () => {
    expect(reportOf([], topics)).toMatchObject({ problems: 0, styles: null, likely: [], dated: false }); expect(reportOf(files, [])).toMatchObject({ topics: [], loose: 6 })
    const r = reportOf([exam('w', 'W', []), exam('n', 'N', [null, null])], [topic('t', 'X', ['w/all', 'n/1'])]); expect(r.exams[0].whole).toBe(true); expect(r.topics[0].share).toBeCloseTo(0.75)
  })
  it('guesses the topic of new problems, but only if most of its name fits', () => {
    expect(guessTopic('Consider the decision tree in ...', topics)).toBeNull(); expect(guessTopic('Decision trees: compute the gain', topics)).toBe('t3'); expect(guessTopic('Something else', topics)).toBeNull()
    expect(reportOf([exam('n', 'N', [5])], topics, new Map([['n/1', 'Use Bayes here']]))).toMatchObject({ guessed: 1, loose: 0 })
  })
  it('sees how problems ask, in both languages', () => {
    expect(styleOf('Prove that f is convex.')).toMatchObject({ proof: 1 }); expect(styleOf('Berechnen Sie den Gradienten. Begründen Sie.')).toMatchObject({ calculation: 0.5, concept: 0.5 })
    expect(styleOf('Give a counterexample.')).toMatchObject({ trick: 1 }); expect(styleOf('Lorem ipsum')).toBeNull()
    const r = reportOf(files, topics, new Map([['a1/1', 'Prove it.'], ['a1/2', 'Compute it.']])); expect(r.read).toBe(2); expect(r.styles).toMatchObject({ proof: 0.5, calculation: 0.5 })
  })
  it('notices when the exams change, but not when mocks or the order do', () => {
    const s = sigOf(files); expect(sigOf([...files].reverse())).toBe(s); expect(sigOf([...files, exam('m', 'M', [1], { mime: PRACTICE })])).toBe(s)
    expect(sigOf(files.slice(1))).not.toBe(s); expect(sigOf([{ ...files[0], sha: 'new' }, ...files.slice(1)])).not.toBe(s)
  })
})

const ANSWER = `Sure!
STYLE | proof | 30
**STYLE** | calculation | 30
STYLE | trick | 0
HABIT | Part a) always asks for a definition.
TRAP | Sign of the norm | $|x|$ is not linear, so split the cases.
COMBO | T1; T2 | A kernel inside of a posterior.
COMBO | T1 | alone
PHRASE | "Justify your answer."
LIKELY | T2 | high | Missing since 2022.
LIKELY | T9 | high | no such topic
LIKELY | Optimisation | medium | Comes back.`
describe('what the AI says', () => {
  it('is read with formulas, codes and names', () => {
    expect(readFingerprint(ANSWER, false, topics)).toEqual({
      styles: { calculation: 50, proof: 50, concept: 0, trick: 0 }, habits: ['Part a) always asks for a definition.'], traps: [{ title: 'Sign of the norm', text: '$|x|$ is not linear, so split the cases.' }],
      combos: [{ topics: [{ id: 't1', title: 'Bayes' }, { id: 't2', title: 'Kernels' }], text: 'A kernel inside of a posterior.' }], phrases: ['Justify your answer.'],
      likely: [{ topic: { id: 't2', title: 'Kernels' }, level: 'high', why: 'Missing since 2022.' }, { topic: { title: 'Optimisation' }, level: 'medium', why: 'Comes back.' }],
    })
  })
  it('loses a line that broke off, and an empty answer is none', () => { expect(readFingerprint('HABIT | One.\nHABIT | Tw', true, [])!.habits).toEqual(['One.']); expect(readFingerprint('I cannot do that.', false, topics)).toBeNull(); expect(readFingerprint('STYLE | proof | 100', false, topics)).toBeNull() })
  it('arrives the same through the schema', () => {
    const text = shapeOf({ mode: 'fingerprint', lang: 'en', title: 'T', labels: [] })!.write({ styles: { proof: 30, calculation: 30, concept: 0, trick: 0 }, habits: ['H'], traps: [{ title: 'A | B', text: '$|x|$' }], combos: [{ topics: ['T1', 'T2'], text: 'C' }], phrases: ['P'], likely: [{ topic: 'T2', level: 'high', why: 'W' }] }, true)
    expect(readFingerprint(text, false, topics)).toMatchObject({ styles: { proof: 50 }, habits: ['H'], traps: [{ title: 'A / B', text: '$|x|$' }], combos: [{ topics: [{ id: 't1' }, { id: 't2' }] }], phrases: ['P'], likely: [{ topic: { id: 't2' }, level: 'high' }] })
  })
  it('comes first on the radar, and topics that are gone are left out', () => {
    const print = { likely: [{ topic: { id: 't2', title: 'Old name' }, level: 'high', why: 'AI' }, { topic: { id: 'gone', title: 'G' }, level: 'high', why: '' }] } as unknown as Fingerprint
    expect(radar(reportOf(files, topics), print).map(l => [l.topic.title, l.why.slice(0, 2)])).toEqual([['Kernels', 'AI'], ['Bayes', 'In']])
  })
})

describe('the plan of a boss exam', () => {
  it('has the usual size, and heavy topics come more often', () => {
    const many = [exam('a', 'SS21', [10, 10, 10, 10, 10]), exam('b', 'SS22', [10, 10, 10, 10, 10])], ts = [topic('big', 'Big', ['a/1', 'a/2', 'a/3', 'a/4', 'b/1', 'b/2', 'b/3', 'b/4']), topic('small', 'Small', ['a/5', 'b/5'])]
    const slots = blueprint(reportOf(many, ts)); expect(slots).toHaveLength(5); expect(slots.filter(s => s.topics[0].id === 'big').length).toBeGreaterThan(2); expect(slots.some(s => s.topics[0].id === 'small')).toBe(true)
    const all = slots.reduce((n, s) => n + s.points, 0); expect(Math.abs(all - 50)).toBeLessThanOrEqual(3); expect(blueprint(reportOf(many, ts), undefined, 4)).toHaveLength(4)
  })
  it('uses the styles and combinations of the fingerprint', () => {
    const print = { ...readFingerprint(ANSWER, false, topics)!, sig: '', exams: 3, model: '', at: 0 }, slots = blueprint(reportOf(files, topics), print)
    expect(new Set(slots.map(s => s.style))).toEqual(new Set(['calculation', 'proof'])); expect(slots.some(s => s.topics.length === 2)).toBe(true)
  })
  it('still works if the course has no topics', () => { const s = blueprint(reportOf(files, [])); expect(s).toHaveLength(3); expect(s.every(x => !x.topics.length && x.points > 0)).toBe(true) })
  it('the material keeps to its room and starts with what matters', () => {
    const asked: Asked[] = Array.from({ length: 30 }, (_, i) => ({ exam: `E${i >> 3}`, label: `${i}`, points: 5, topics: ['t1'], text: `Q${i} ${'x'.repeat(2000)}` })), r = reportOf(files, topics)
    const a = materialForPrint(course, r, topics, asked, 6000); expect(a.length).toBeLessThanOrEqual(6000); expect(a).toContain('T1: Bayes'); expect(a).toContain('- T1: in 3 of 3 exams'); expect(a).toContain('Q29')
    const b = materialForBoss(course, blueprint(r), undefined, topics, new Map(), asked, 5000); expect(b.length).toBeLessThanOrEqual(5000); expect(b).toMatch(/^THE PLAN OF THE EXAM:\n1\. Bayes/)
  })
})

describe('with an AI', () => {
  let n = 0
  const exams = files.map(f => ({ ...f }))
  beforeEach(async () => {
    db.openAccount(`forensics-${++n}`)
    await db.put('course', course); await db.put('file', ...exams); await db.put('plan', { id: 'c', courseId: 'c', topics, model: '', at: 0 } as PlanRec)
    await db.put('typeset', ...exams.flatMap(f => problemsOf(f).map((p): TypesetRec => ({ id: p.key, courseId: 'c', sha: f.sha, solutionSha: '', text: `The problem ${p.key}: prove that it holds.`, solution: '', images: [], doubt: false, model: '', at: 0 }))))
  })
  afterEach(() => vi.restoreAllMocks())
  const EXAM = [1, 2, 3].map(i => `=== PROBLEM ${i} ===\nTITLE: New ${i}\nPOINTS: ${i * 10}\ntext ${i}\n=== SOLUTION ${i} ===\nsolved ${i}`).join('\n') + '\n=== END ==='
  const answers = (print = ANSWER, boss = EXAM) => vi.spyOn(backend, 'ai').mockImplementation(async (a: any) => ({ text: a.mode === 'fingerprint' ? print : boss, model: 'm', cut: false }))

  it('keeps the fingerprint in the course', async () => {
    const ai = answers(); await analyse(course, 'cloud')
    expect((ai.mock.calls[0][0] as any).context).toContain('The problem a1/1'); expect((await db.get('course', 'c'))!.fingerprint).toMatchObject({ sig: sigOf(exams), exams: 3, model: 'm', habits: [expect.any(String)] })
  })
  it('writes a boss exam, and reads the past exams only once for it', async () => {
    const ai = answers(), id = await makeBoss(course, 'cloud'); await makeBoss(course, 'cloud')
    expect(ai.mock.calls.map(c => (c[0] as any).mode)).toEqual(['fingerprint', 'practice', 'practice']); expect(ai.mock.calls[1][0]).toMatchObject({ base: 'exam' }); expect((ai.mock.calls[1][0] as any).context).toContain('Part a) always asks')
    const f = (await db.get('file', id))!; expect(f).toMatchObject({ category: 'exam', mime: PRACTICE }); expect(problemsOf(f).map(p => p.marker.points)).toEqual([10, 20, 30]); expect(guessMinutes(f)).toBe(40)
    expect(await db.get('typeset', `${id}/2`)).toMatchObject({ text: 'text 2', solution: 'solved 2', sha: f.sha })
    // It is not a past exam, so the fingerprint stays valid.
    expect(sigOf(await db.list('file', 'c'))).toBe(sigOf(exams))
  })
  it('goes on with the numbers if the AI says nothing about the exams', async () => { answers('Hm.'); await expect(makeBoss(course, 'cloud')).resolves.toMatch(/^mock-/); expect((await db.get('course', 'c'))!.fingerprint).toBeUndefined() })
  it('saves nothing if the exam is not usable or the AI is busy', async () => {
    answers(ANSWER, 'Sorry.'); await expect(makeBoss(course, 'cloud')).rejects.toThrow('no problems')
    vi.spyOn(backend, 'ai').mockRejectedValue(new Error('busy')); await expect(analyse({ ...course }, 'cloud')).rejects.toThrow('busy'); expect(await db.list('file', 'c')).toHaveLength(3)
  })
  it('says so if there is nothing to read', async () => {
    db.openAccount(`forensics-empty-${n}`); await db.put('course', course); const ai = answers()
    await expect(makeBoss(course, 'cloud')).rejects.toThrow('no exams'); await db.put('file', ...exams); await expect(analyse(course, 'cloud')).rejects.toThrow('scans'); expect(ai).not.toHaveBeenCalled()
  })
  it('the exam prompt and its schema fit the reader', () => { const s = shapeOf({ mode: 'practice', base: 'exam', lang: 'en', title: 'T', labels: [] })!; expect(readPractice(s.write({ problems: [{ title: 'A', points: 25, problem: 'P', solution: 'S' }] }, true), false)[0].points).toBe(25) })
})
