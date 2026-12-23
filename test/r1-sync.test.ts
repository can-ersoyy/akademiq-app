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
