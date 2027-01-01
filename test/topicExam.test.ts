import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as db from '../src/lib/db'
import { backend } from '../src/lib/backend'
import { PRACTICE, problemsOf } from '../src/lib/course'
import { reportOf } from '../src/lib/forensics'
import { pickFrom, poolOf, reuseExam, slotsFor, writeExam } from '../src/lib/topicExam'
import type { CourseRec, FileRec, PlanRec, Topic, TypesetRec } from '../src/lib/types'

const file = (id: string, n: number, o: Partial<FileRec> = {}): FileRec => ({ id, courseId: 'c', path: id, name: `${id}.pdf`, folder: '', order: 0, sha: `s-${id}`, size: 0, mime: 'application/pdf', category: 'exam', forId: null, bands: [],
  markers: Array.from({ length: n }, (_, i) => ({ id: `${i + 1}`, label: `${i + 1}`, title: `Problem ${i + 1}`, points: 10, page: 1, y: i / 10 })), ...o })
const topic = (id: string, title: string, problems: string[]): Topic => ({ id, title, summary: `About ${title}`, sources: [], problems })
const files = [file('SS21', 3), file('SS22', 3), file('q', 2, { mime: PRACTICE, category: 'exercise', topicId: 't3', sha: 'practice-q' }), file('v', 1, { mime: PRACTICE, category: 'exercise', variantOf: 'SS21/1', sha: 'practice-v' })]
const topics = [topic('t1', 'Bayes', ['SS21/1', 'SS22/1']), topic('t2', 'Kernels', ['SS21/2', 'SS22/2']), topic('t3', 'Trees', [])]
const course = { id: 'c', title: 'ML', lang: 'en', moodleKey: null, createdAt: 0, importedAt: 0 } as CourseRec
const text = (f: FileRec): TypesetRec[] => problemsOf(f).map(p => ({ id: p.key, courseId: 'c', sha: f.sha, solutionSha: 'sol', text: `The problem ${p.key}: prove that it holds.`, solution: `solved ${p.key}`, images: [{ sha: 'pic', page: 2 }], doubt: false, model: '', at: 0 }))
const typeset = (l = files.flatMap(text)) => new Map(l.map(t => [t.id, t]))

describe('which problems there are', () => {
  it('sorts them by topic, the newest past exam first', () => {
    const { ready, waiting } = poolOf(files, topics, typeset()), keys = (id: string) => ready.get(id)!.map(r => r.problem.key)
    expect(keys('t1')).toEqual(['SS22/1', 'SS21/1', 'v/1']); expect(keys('t2')).toEqual(['SS22/2', 'SS21/2']); expect(keys('t3')).toEqual(['q/1', 'q/2']); expect(waiting.size).toBe(0)
  })
  it('counts exam problems without text, or with the text of another version', () => {
    const { ready, waiting } = poolOf(files, topics, typeset(files.flatMap(text).filter(t => t.id !== 'SS22/1').map(t => (t.id === 'SS21/1' ? { ...t, sha: 'old' } : t))))
    expect(ready.get('t1')!.map(r => r.problem.key)).toEqual(['v/1']); expect(waiting.get('t1')).toBe(2)
  })
  it('guesses the topic of an exam problem that nobody sorted', () => {
    const l = files.flatMap(text).map(t => (t.id === 'SS21/3' ? { ...t, text: 'Grow two trees by hand.' } : t))
    expect(poolOf(files, topics, typeset(l)).ready.get('t3')!.map(r => r.problem.key)).toEqual(['SS21/3', 'q/1', 'q/2'])
  })
  it('only takes the chosen topics, in turn and without a problem twice', () => {
    const pool = poolOf(files, topics, typeset()), keys = (ids: string[], n: number) => pickFrom(pool, ids, n).map(r => r.problem.key)
    expect(keys(['t1', 't2'], 3)).toEqual(['SS22/1', 'SS21/1', 'SS22/2']); expect(keys(['t3'], 8)).toEqual(['q/1', 'q/2']); expect(keys([], 5)).toEqual([])
    const both = poolOf(files, [topics[0], topic('t2', 'Kernels', ['SS21/1', 'SS22/1'])], typeset()); expect(pickFrom(both, ['t1', 't2'], 10)).toHaveLength(3)
  })
})

describe('the plan for new problems', () => {
  const report = reportOf(files, topics)
  it('gives every topic a problem before one gets a second', () => {
    const s = slotsFor(topics, 4, report); expect(s).toHaveLength(4); expect(new Set(s.map(x => x.topics[0].id))).toEqual(new Set(['t1', 't2', 't3'])); expect(s.every(x => x.points === 10 && x.topics.length === 1)).toBe(true)
    expect(slotsFor(topics, 2, report).map(x => x.topics[0].id)).toEqual(['t1', 't2'])
  })
  it('works without past exams, and divides the styles', () => {
    expect(slotsFor(topics, 3, reportOf([], topics)).map(x => [x.points, x.style])).toEqual([[10, null], [10, null], [10, null]])
    const s = slotsFor(topics, 4, { ...report, styles: { proof: 0.5, calculation: 0.5, concept: 0, trick: 0 } }).map(x => x.style); expect(s.filter(x => x === 'proof')).toHaveLength(2); expect(s.filter(x => x === 'calculation')).toHaveLength(2)
  })
})

describe('making the exam', () => {
  let n = 0
  beforeEach(async () => { db.openAccount(`topicexam-${++n}`); await db.put('course', course); await db.put('file', ...files); await db.put('plan', { id: 'c', courseId: 'c', topics, model: '', at: 0 } as PlanRec); await db.put('typeset', ...files.flatMap(text)) })
  afterEach(() => vi.restoreAllMocks())
  const answer = (count: number) => vi.spyOn(backend, 'ai').mockImplementation(async () => ({ text: Array.from({ length: count }, (_, i) => `=== PROBLEM ${i + 1} ===\nTITLE: New ${i + 1}\nPOINTS: 10\ntext ${i + 1}\n=== SOLUTION ${i + 1} ===\nsolved ${i + 1}`).join('\n') + '\n=== END ===', model: 'm', cut: false }) as any)
  const context = (ai: ReturnType<typeof answer>) => (ai.mock.calls[0][0] as any).context as string

  it('reuses problems with their solutions and figures, without AI, and then others', async () => {
    const ai = answer(1), a = await reuseExam(course, ['t1'], 1), f = (await db.get('file', a.id))!
    expect(ai).not.toHaveBeenCalled(); expect(f).toMatchObject({ category: 'exam', mime: PRACTICE, name: expect.stringContaining('Bayes') }); expect(await db.get('typeset', `${a.id}/1`)).toMatchObject({ text: expect.stringContaining('SS22/1'), solution: 'solved SS22/1', images: [{ sha: 'pic', page: 2 }] })
    expect(await db.get('typeset', `${(await reuseExam(course, ['t1'], 1)).id}/1`)).toMatchObject({ text: expect.stringContaining('SS21/1') })
    await db.put('plan', { id: 'c', courseId: 'c', topics: [...topics, topic('t4', 'Nothing', [])], model: '', at: 0 } as PlanRec); await expect(reuseExam(course, ['t4'], 3)).rejects.toThrow('notext')
  })
  it('writes new problems in one request, like the past exams about these topics', async () => {
    const ai = answer(3), a = await writeExam(course, { ids: ['t2'], count: 3, like: true, level: 'medium' }, 'cloud')
    expect(a.count).toBe(3); expect(ai).toHaveBeenCalledTimes(1); expect(ai.mock.calls[0][0]).toMatchObject({ mode: 'practice', base: 'exam' })
    expect(context(ai)).toContain('The problem SS21/2'); expect(context(ai)).not.toContain('SS21/1'); expect(context(ai)).not.toContain('Bayes'); expect(await db.get('typeset', `${a.id}/3`)).toMatchObject({ text: 'text 3', solution: 'solved 3' })
  })
  it('leaves the past exams out if that is wished', async () => { const ai = answer(3); await writeExam(course, { ids: ['t2'], count: 3, like: false, level: 'medium' }, 'cloud'); expect(context(ai)).toContain('1. Kernels, 10 points'); expect(context(ai)).not.toContain('The problem') })
  it('also works in a course without exams', async () => { await db.put('file', ...files.map(f => ({ ...f, deleted: true }))); answer(3); expect((await writeExam(course, { ids: ['t3'], count: 3, like: true, level: 'medium' }, 'cloud')).count).toBe(3) })
  it('saves nothing if too little comes back', async () => { answer(1); const before = (await db.list('file', 'c')).length; await expect(writeExam(course, { ids: ['t1'], count: 6, like: true, level: 'medium' }, 'cloud')).rejects.toThrow('no problems'); expect(await db.list('file', 'c')).toHaveLength(before) })
})
