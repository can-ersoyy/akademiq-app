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
