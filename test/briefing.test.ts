import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'

const ask = vi.hoisted(() => vi.fn())
vi.mock('../src/lib/heal', () => ({ askHealed: ask }))

import { buildSnapshot, dismissBriefing, getTodayBriefing, isBriefingDismissed, localBriefing, readBriefing, startBriefing, type BriefKnown } from '../src/lib/briefing'
import { ApiError } from '../src/lib/backend'
import type { CheckRec, FileRec, StepsRec } from '../src/lib/types'

const NOW = new Date('2027-01-01T10:00'), T = NOW.getTime()
const sheet: FileRec = { id: 'a', courseId: 'c', path: 'a', name: 'a.pdf', folder: '', order: 1, sha: 'a', size: 1, mime: 'application/pdf', category: 'exercise', forId: null, bands: [], markers: [{ id: '1', label: '1', title: 'P', points: 4, page: 1, y: 0 }] }
const known = (more: Partial<BriefKnown> = {}): BriefKnown => ({
  course: { id: 'c', title: 'Algebra', lang: 'en', moodleKey: null, createdAt: 1, importedAt: 1, exam: '2027-01-06' },
  plan: { id: 'c', courseId: 'c', model: 'm', at: 1, topics: [{ id: 't1', title: 'Groups', summary: '', sources: [], problems: ['a/1'] }] },
  files: [sheet], progress: [], attempts: [], logs: [], hints: [], terms: [],
  checks: [{ id: 'x', courseId: 'c', problemId: 'a/1', at: T - 1000, score: 2, good: [], wrong: [{ what: 'Forgot the inverse', fix: '' }], summary: '', model: 'm' } as unknown as CheckRec],
  lessons: [{ id: 'c/t1', courseId: 'c', sections: [], images: [], model: 'm', at: 1, cards: [{ q: 'q', a: 'a' }, { q: 'q2', a: 'a' }] }],
  reviews: [{ id: 'card:c/t1:0', courseId: 'c', due: '2026-12-30', days: 1, n: 1, factor: 2, at: 1 }, { id: 'card:gone/t:0', courseId: 'c', due: '2026-12-30', days: 1, n: 1, factor: 2, at: 1 }],
  steps: [{ id: 'c/t1/0', courseId: 'c', topicId: 't1', title: 'Cosets', place: { i: 2, missed: [], at: 1 } } as unknown as StepsRec, { id: 'c/t1/1', courseId: 'c', topicId: 't1', title: 'Done one', place: { i: 5, missed: [], done: 1, at: 1 } } as unknown as StepsRec],
  ...more,
})
const STATS = { streak: 3, week: 5400, score: 4 }

describe('the snapshot', () => {
  it('collects exam, weak topics, mistakes, due cards and unfinished lessons', () => {
    const s = buildSnapshot([known()], STATS, NOW)
    expect(s).toMatchObject({ day: '2027-01-01', streak: 3, weekMinutes: 90, score: 4, due: 1 })
    expect(s.courses).toEqual([{ id: 'c', title: 'Algebra', lang: 'en', examIn: 5, due: 1 }])
    expect(s.weak).toEqual([{ course: 'Algebra', topic: 'Groups', score: 2, href: '#/c/c/t/t1' }])
    expect(s.mistakes).toEqual([{ course: 'Algebra', what: 'Forgot the inverse' }])
    expect(s.unfinished).toEqual([{ course: 'Algebra', title: 'Cosets', href: '#/c/c/t/t1' }])
  })
  it('leaves out archived courses and past exams', () => {
    const k = known()
    expect(buildSnapshot([{ ...k, course: { ...k.course, archived: true } }], STATS, NOW).courses).toEqual([])
    expect(buildSnapshot([{ ...k, course: { ...k.course, exam: '2026-12-01' } }], STATS, NOW).courses[0].examIn).toBeUndefined()
  })
})

describe('the briefing from the device', () => {
  it('is always the same for the same numbers and names what matters', () => {
    const s = buildSnapshot([known()], STATS, NOW), b = localBriefing(s, NOW)
    expect(localBriefing(s, NOW)).toEqual(b)
    expect(b).toMatchObject({ day: '2027-01-01', model: 'local', headline: 'Algebra: exam in 5 days', nextHref: '#/c/c/t/t1' })
    expect(b.focus).toContain('Practise Groups')
    expect(b.strengths).toContain('3 days in a row')
  })
  it('works with nothing at all', () => {
    const b = localBriefing(buildSnapshot([], { streak: 0, week: 0, score: null }, NOW), NOW)
    expect(b.headline).toBe('A calm day to move forward'); expect(b.nextHref).toBeUndefined()
  })
  it('takes JSON or free text from the AI and refuses nothing at all', () => {
    const base = localBriefing(buildSnapshot([known()], STATS, NOW), NOW)
    expect(readBriefing('```json\n{"headline":"Groups first","summary":"S.","focus":["A"]}\n```', base, 'm')).toMatchObject({ headline: 'Groups first', focus: ['A'], strengths: base.strengths, model: 'm', nextHref: base.nextHref })
    expect(readBriefing('**Start with groups**\nThen repeat the cards.', base, 'm')).toMatchObject({ headline: 'Start with groups', summary: 'Then repeat the cards.' })
    expect(() => readBriefing('  ', base, 'm')).toThrow()
    expect(() => readBriefing('{"headline": "cut', base, 'm')).toThrow()
  })
})

describe('once a day', () => {
  afterEach(() => { vi.useRealTimers(); ask.mockReset() })
  const at = (day: string) => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(new Date(`${day}T10:00`)) }

  it('asks the AI once and then gives back what there is', async () => {
    at('2027-02-01'); ask.mockResolvedValue({ text: '{"headline":"H","summary":"S"}', model: 'gemini:x' })
    const both = await Promise.all([startBriefing([known()], STATS), startBriefing([known()], STATS)])
    await startBriefing([known()], STATS)
    expect(ask).toHaveBeenCalledTimes(1)
    expect(ask.mock.calls[0][0]).toMatchObject({ mode: 'chat', labels: [], memory: false })
    expect(ask.mock.calls[0][0].question.length).toBeLessThan(5000)
    expect(both[0]).toEqual(both[1]); expect(getTodayBriefing()).toMatchObject({ headline: 'H', model: 'gemini:x' })
  })
  it('falls back to the device when the AI fails, and may then be tried again', async () => {
    at('2027-02-02'); ask.mockRejectedValueOnce(new ApiError('signin', 401))
    expect((await startBriefing([known()], STATS)).model).toBe('local')
    ask.mockResolvedValue({ text: 'Only text', model: 'm' })
    expect((await startBriefing([known()], STATS)).model).toBe('m')
    expect(ask).toHaveBeenCalledTimes(2)
  })
})

describe('putting the question aside', () => {
  it('holds for that day only', () => {
    expect(isBriefingDismissed('2027-03-01')).toBe(false)
    dismissBriefing('2027-03-01')
    expect(isBriefingDismissed('2027-03-01')).toBe(true); expect(isBriefingDismissed('2027-03-02')).toBe(false)
  })
})
