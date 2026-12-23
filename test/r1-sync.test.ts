// Release 1, `sync`: every test here failed before the fix it belongs to.
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
;(globalThis as any).window ??= globalThis
import * as db from '../src/lib/db'
import { merge } from '../src/lib/merge'

let n = 0
const fresh = () => { const id = `r1-${++n}`; db.openAccount(id); return id }

describe('log of studying', () => {
  it('joins seconds, keeps every question to aka, and never throws', async () => {
    fresh()
    const { note, saveLog } = await import('../src/lib/log')
    note('c1', 'f/1', 'sec', 20); note('c1', 'f/1', 'sec', 40.4); note('c1', 'f/1', 'see'); note('c1', 'f/1', 'see'); note('c1', 'f/1', 'help'); note('c1', 'f/1', 'help'); note('c1', 'f/2', 'sec', 5)
    note('', 'x', 'see'); note('c1', 'f/1', 'sec', NaN); note('c1', 'f/1', 'sec')
    await saveLog()
    const [r] = await db.list('log', 'c1')
    expect(r.list.map(x => [x.k, x.e, x.v])).toEqual([['f/1', 'sec', 60], ['f/1', 'see', undefined], ['f/1', 'help', undefined], ['f/1', 'help', undefined], ['f/2', 'sec', 5]])
    note('c1', 'f/1', 'sec', 10); await saveLog()
    expect((await db.list('log', 'c1'))[0].list[0].v).toBe(70)
  })
  it('drops notes of an account that was closed, and keeps those that could not be saved', async () => {
    fresh()
    const { note, saveLog } = await import('../src/lib/log')
    note('c1', 'f/1', 'help'); fresh(); await saveLog()
    expect(await db.list('log')).toEqual([])
    note('c1', 'f/1', 'help')
    const real = IDBDatabase.prototype.transaction
    IDBDatabase.prototype.transaction = function () { throw new DOMException('full', 'QuotaExceededError') } as any
    await saveLog()
    IDBDatabase.prototype.transaction = real
    await saveLog()
    expect((await db.list('log'))[0].list.length).toBe(1)
  })
  it('merges by time, problem and event', () => {
    const r = (list: object[]) => ({ id: 'd:c:x', courseId: 'c', day: 'd', list })
    const m = merge('log', r([{ t: 1, k: 'a', e: 'sec', v: 9 }, { t: 3, k: 'a', e: 'see' }]), r([{ t: 1, k: 'a', e: 'sec', v: 4 }, { t: 2, k: 'b', e: 'later-kind', of: 'x' }]))
    expect(m.data.list).toEqual([{ t: 1, k: 'a', e: 'sec', v: 9 }, { t: 2, k: 'b', e: 'later-kind', of: 'x' }, { t: 3, k: 'a', e: 'see' }]); expect(m.dirty).toBe(true)
  })
})

describe('exam tries on two devices (L2, B7)', () => {
  const file = { id: 'f', markers: [] } as any, m = (points: number) => ({ points, good: [], wrong: [], summary: '', model: 'm' })
  const a = (x: object) => ({ id: 'x', courseId: 'c1', file, minutes: 90, startedAt: 0, used: 0, since: null, pauses: 0, state: 'done', frozen: true, marks: {}, at: 1, ...x })
  const both = (x: object, y: object) => { const p = merge('attempt', a(x), a(y)).data, q = merge('attempt', a(y), a(x)).data; expect(p).toEqual(q); return p }
  it('keeps marks of the AI and own points from both sides', () => {
    const d = both({ own: { 1: 5 }, at: 20 }, { marks: { 1: m(2), 2: m(3) }, own: { 1: 4, 3: 1 }, at: 10 })
    expect(d.own).toEqual({ 1: 5, 3: 1 }); expect(Object.keys(d.marks)).toEqual(['1', '2']); expect(d.at).toBe(20)
    expect('own' in both({}, { at: 2 })).toBe(false)
  })
  it('never opens a try again that was handed in, whatever the clocks say', () => {
    const d = both({ state: 'up', used: 5_400_000, at: 9_999 }, { state: 'done', used: 3_000_000, frozen: false, marks: { 1: m(4) }, at: 100 })
    expect([d.state, d.used, d.frozen, d.since, Object.keys(d.marks)]).toEqual(['done', 3_000_000, false, null, ['1']])
  })
  it('a clock that was paused later stays paused', () => {
    const d = both({ state: 'running', since: 5, at: 10 }, { state: 'running', since: null, used: 700, pauses: 1, at: 20 })
    expect([d.since, d.used, d.pauses]).toEqual([null, 700, 1])
  })
})

describe('two devices change different things (B6)', () => {
  const file = (x: object = {}) => ({ id: 'f1', courseId: 'c1', path: 'a.pdf', name: 'a.pdf', folder: '', order: 0, sha: 's1', size: 9, mime: 'application/pdf', category: 'exercise' as const, forId: null, markers: [] as any[], bands: [{ top: 0, bottom: 1 }], ...x })
  const course = (x: object = {}) => ({ id: 'c1', title: 'ML', lang: 'en' as const, moodleKey: null, createdAt: 1, importedAt: 1, ...x }) as any
  const mk = (id: string, y: number) => ({ id, label: id, title: id, points: null, page: 1, y }), split = { markers: [mk('1', .1), mk('2', .5)], splitByHand: true }
  const from = (kind: 'file' | 'course', rev: number, data: any) => db.applyRemote([{ kind, id: data.id, rev, data }], merge)
  it('a sheet that the tablet separated stays separated when the phone only linked it', async () => {
    fresh(); await from('file', 1, file()); await db.update('file', 'f1', f => ({ ...f!, order: 7 })); await db.update('file', 'f1', f => ({ ...f!, forId: 'x', sortedByHand: true }))
    await from('file', 2, file(split))
    expect(await db.get('file', 'f1')).toMatchObject({ ...split, forId: 'x', sortedByHand: true, order: 7 }); expect(await db.dirtyCount()).toBe(1)
  })
  it('a new name survives sorting the courses on another device, also in the next round', async () => {
    fresh(); await from('course', 1, course({ by: 'device' })); await db.update('course', 'c1', c => ({ ...c!, position: 3 }))
    await from('course', 2, course({ title: 'ML exam prep' })); expect(await db.get('course', 'c1')).toEqual(course({ title: 'ML exam prep', position: 3, deleted: undefined }))
    await from('course', 3, course({ title: 'Even better', position: 9 })); expect(await db.get('course', 'c1')).toMatchObject({ title: 'Even better', position: 3 })
  })
  it('the borders of one version of a sheet are never mixed with another version', async () => {
    fresh(); await from('file', 1, file(split)); await db.update('file', 'f1', f => ({ ...f!, sha: 's2', markers: [mk('1', .3)], splitByHand: undefined }))
    await from('file', 2, file({ ...split, markers: [mk('9', .9)], name: 'New name.pdf' }))
    expect(await db.get('file', 'f1')).toMatchObject({ sha: 's2', markers: [mk('1', .3)], name: 'New name.pdf' }); expect((await db.get('file', 'f1'))!.splitByHand).toBeUndefined()
  })
  it('keeps what it began with only while something is unsent, and still wins if both changed the same', async () => {
    fresh(); await from('course', 1, course()); await db.update('course', 'c1', c => ({ ...c!, title: 'Mine' }))
    let [row] = await db.dirtyRows(1); expect(row.was).toEqual(course())
    await db.update('course', 'c1', c => ({ ...c!, info: 'later' })); await db.markSent(row, 5);
    [row] = await db.dirtyRows(1); expect((row.was as any).title).toBe('Mine'); await db.markSent(row, 6); expect(await db.dirtyCount()).toBe(0)
    await db.update('course', 'c1', c => ({ ...c!, title: 'Again mine' })); await from('course', 7, course({ title: 'Theirs' })); expect((await db.get('course', 'c1'))!.title).toBe('Again mine')
    // Rows that an older version changed have no `was`: then it works as before.
    expect(merge('course', course({ position: 3 }), course({ title: 'x' })).data).toMatchObject({ title: 'ML', position: 3 })
  })
})

describe('exam points that count (L3, L4)', async () => {
  const { statsOf } = await import('../src/lib/stats'), { counted } = await import('../src/lib/exam')
  const mk = (id: string, points: number) => ({ id, label: id, title: '', points, page: 1, y: 0 }), file = { id: 'e', courseId: 'c', path: '', name: 'Exam', folder: '', order: 0, sha: '', size: 0, mime: '', category: 'exam' as const, forId: null, bands: [], markers: [mk('1', 10), mk('2', 4), mk('3', 6)] }
  const check = (id: string, marker: string, score: number, at: number, exam?: string) => ({ id, courseId: 'c', problemId: `e/${marker}`, at, score, good: [], wrong: [], summary: '', model: '', official: true, exam })
  const attempt = (x: object) => ({ id: 'a', courseId: 'c', file, minutes: 60, startedAt: 100, used: 50, since: null, pauses: 0, state: 'done', frozen: false, marks: {}, at: 1, ...x }) as any
  const stats = (checks: any[], attempts: any[]) => statsOf({ courses: [{ id: 'c', title: 'C', lang: 'en', moodleKey: null, createdAt: 0, importedAt: 0 }], files: [file], progress: [], checks, times: [], plans: [], attempts }, null)
  it('own points replace those of the AI in averages and in "Worth another try"', () => {
    const s = stats([check('k1', '1', 0, 120, 'a')], [attempt({ own: { 1: 10, 2: 1 } })])
    expect(s.score).toBe((5 + 1.5) / 2); expect(s.again.map(x => [x.problem.key, x.score])).toEqual([['e/2', 1.5]]); expect(s.checked).toBe(2)
    // Taken back: the AI counts again. A newer check outside the exam counts more than both.
    expect(stats([check('k1', '1', 2, 120, 'a')], [attempt({ own: { 1: null } })]).score).toBe(2)
    expect(stats([check('k1', '1', 0, 120, 'a'), check('k2', '1', 4, 900)], [attempt({ own: { 1: 10 } })]).score).toBe(4)
  })
  it('a deleted try does not count, but the day of studying stays', () => {
    const s = stats([check('k1', '1', 1, Date.now(), 'a')], [attempt({ deleted: true, own: { 2: 4 } })]); expect([s.score, s.checked, s.again.length, s.streak]).toEqual([null, 0, 0, 1])
    // The try has not arrived on this device yet, or runs still.
    expect(counted([check('k1', '1', 1, 1, 'other')], [attempt({ state: 'running', own: { 1: 3 } })]).length).toBe(1)
  })
})
