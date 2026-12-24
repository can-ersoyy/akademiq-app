import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { dailyOf, recordOf, shownOf, type Known } from '../src/lib/daily'
import { merge } from '../src/lib/merge'
import type { CheckRec, FileRec } from '../src/lib/types'

const NOW = new Date('2026-12-24T10:00'), T = NOW.getTime(), D = 86_400_000, day = (i: number) => new Date(T + i * D)
const sheet = (id: string, n: number, more: Partial<FileRec> = {}): FileRec => ({ id, courseId: 'c', path: id, name: id + '.pdf', folder: '', order: 1, sha: id, size: 1, mime: 'application/pdf', category: 'exercise', forId: null, bands: [], markers: Array.from({ length: n }, (_, i) => ({ id: `${i + 1}`, label: `${i + 1}`, title: 'P', points: 4, page: 1, y: 0 })), ...more })
const check = (problemId: string, score: number, ago: number) => ({ id: problemId + ago, courseId: 'c', problemId, score, summary: '', good: [], wrong: [], model: 'm', at: T - ago * D }) as unknown as CheckRec
const topic = (n: number, problems: string[]) => ({ id: 't' + n, title: 'Topic ' + n, summary: '', sources: [], problems })
const lesson = (n: number, cards = 5) => ({ id: `c/t${n}`, courseId: 'c', sections: [], images: [], model: 'm', at: 1, cards: Array.from({ length: cards }, (_, i) => ({ q: `Q${n}.${i}`, a: 'A' })) })
const known = (more: Partial<Known> = {}): Known => ({ course: { id: 'c', title: 'C', lang: 'en', moodleKey: null, createdAt: 1, importedAt: 1 }, plan: { id: 'c', courseId: 'c', model: 'm', at: 1, topics: [topic(1, ['a/1', 'a/2', 'a/3']), topic(2, ['b/1', 'b/2', 'b/3']), topic(3, ['x/1'])] }, files: [sheet('a', 3), sheet('b', 3), sheet('x', 2, { category: 'exam' })], progress: [], checks: [], attempts: [], lessons: [lesson(1), lesson(2), lesson(3)], reviews: [], terms: [], logs: [], hints: [], ...more })
/** How often something is among the first tasks over many days. */
const share = (k: Known, f: (d: ReturnType<typeof dailyOf>) => boolean, days = 300) => { let n = 0; for (let i = 0; i < days; i++) { const back = (t: number) => t + i * D; if (f(dailyOf({ ...k, checks: k.checks.map(c => ({ ...c, at: back(c.at) })), progress: k.progress.map(p => ({ ...p, at: back(p.at) })) }, day(i)))) n++ } return n / days }

describe('the tasks of the day', () => {
  it('stay the same all day and change with the day', () => {
    const k = known(); expect(dailyOf(k, NOW)).toEqual(dailyOf(k, new Date('2026-12-24T22:00')))
    expect(new Set(Array.from({ length: 12 }, (_, i) => dailyOf(k, day(i)).problems.map(p => p.k).join())).size).toBeGreaterThan(8)
  })
  it('weak problems come much more often than those that went well', () => {
    const k = known({ checks: [check('a/1', 1, 6), check('b/1', 5, 6)], progress: ['a/1', 'b/1'].map(id => ({ id, courseId: 'c', status: 'done' as const, pages: 1, at: T - 6 * D })) })
    const weak = share(k, d => d.problems.slice(0, 2).some(p => p.k === 'a/1')), good = share(k, d => d.problems.slice(0, 2).some(p => p.k === 'b/1'))
    expect(weak).toBeGreaterThan(0.6); expect(good).toBeLessThan(0.15); expect(dailyOf(k, NOW).problems.find(p => p.k === 'a/1')!.why).toBe('1 of 5 in your last check')
  })
  it('what was worked on yesterday rests, and an exam that is near brings past exams', () => {
    const at = (ago: number) => share(known({ checks: [check('a/1', 1, ago)] }), d => d.problems[0].k === 'a/1')
    expect(at(1)).toBeLessThan(at(8) / 2)
    const exam = (date?: string) => share({ ...known(), course: { ...known().course, exam: date } }, d => d.problems[0].k.startsWith('x/'), 1) + [...Array(60)].filter((_, i) => dailyOf({ ...known(), course: { ...known().course, id: 'c' + i, exam: date } }, NOW).problems[0].k.startsWith('x/')).length / 60
    expect(exam('2027-01-05')).toBeGreaterThan(exam() + 0.15)
  })
  it('topics that were not touched for long come back, new ones only after them', () => {
    const k = known({ progress: [{ id: 'a/1', courseId: 'c', status: 'done', pages: 1, at: T - 30 * D }, { id: 'b/1', courseId: 'c', status: 'started', pages: 1, at: T - 1 * D }] })
    expect(dailyOf(k, NOW).topics).toEqual([{ k: 't1', why: 'Last touched 4 weeks ago' }, { k: 't3', why: 'Next new topic' }])
    expect(dailyOf({ ...k, last: { id: 'c', courseId: 'c', day: '2026-12-22', problems: [], cards: [], topics: [], ticked: {}, skipped: [], revised: { t1: T - 2 * D }, at: 1 } }, NOW).topics.map(t => t.k)).toEqual(['t3'])
  })
  it('questions that are due come first', () => {
    const k = known({ reviews: [{ id: 'card:c/t2:3', courseId: 'c', due: '2026-12-20', days: 3, n: 2, factor: 1.4, at: T - 5 * D }, { id: 'card:c/t2:4', courseId: 'c', due: '2027-02-01', days: 40, n: 5, factor: 2, at: T - 5 * D }] }), d = dailyOf(k, NOW)
    expect(d.cards[0]).toEqual({ k: 'card:c/t2:3', why: 'Due to repeat' }); expect(d.cards.some(c => c.k === 'card:c/t2:4')).toBe(false)
  })
  it('keeps the draw while things get done, ticks them, and offers something else', () => {
    const k = known(), rec = recordOf(k, NOW)!, first = shownOf(rec, k, 'normal'); expect([first.problems.length, first.cards.length, first.done]).toEqual([2, 5, 0])
    const p = first.problems[0].k, later = { ...k, last: rec, checks: [{ ...check(p, 5, 0), at: T + 1000 }] }
    expect(recordOf(later, NOW)).toBeNull(); expect(shownOf(rec, later, 'normal').problems.map(x => [x.k, x.done])).toEqual(first.problems.map((x, i) => [x.k, i === 0]))
    const other = shownOf({ ...rec, skipped: [p] }, k, 'normal').problems.map(x => x.k); expect(other).toHaveLength(2); expect(other).not.toContain(p)
    expect(shownOf(rec, k, 'light').problems).toHaveLength(1); expect(recordOf({ ...later, last: rec }, day(1))!.day).toBe('2026-12-25')
  })
  it('grows when files are added on the same day, and is empty for an empty course', () => {
    expect(recordOf(known({ files: [], plan: undefined, lessons: [] }), NOW)).toBeNull()
    const small = known({ files: [sheet('a', 1)] }), rec = recordOf(small, NOW)!, more = recordOf({ ...known(), last: rec }, NOW)!
    expect(more.problems[0]).toEqual(rec.problems[0]); expect(more.problems.length).toBe(8); expect(recordOf({ ...known(), last: more }, NOW)).toBeNull()
  })
  it('two devices agree on one draw and keep what was done on either', () => {
    const rec = recordOf(known(), NOW)!, a = { ...rec, ticked: { 'a/1': 1 }, revised: { t1: 5 } }, b = { ...rec, at: rec.at + 9, problems: [], ticked: { 'b/1': 2 }, revised: { t1: 3, t2: 4 } }
    for (const [x, y] of [[a, b], [b, a]]) { const m = merge('daily', x, y).data; expect(m.problems).toEqual(rec.problems); expect(m.ticked).toEqual({ 'a/1': 1, 'b/1': 2 }); expect(m.revised).toEqual({ t1: 5, t2: 4 }) }
    expect(merge('daily', { ...a, day: '2026-12-25' }, b).data.day).toBe('2026-12-25')
  })
})
