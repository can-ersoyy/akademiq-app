// Release 1, part "pen": handwriting is never dropped. 29 of these failed on the version before, the others guard against faults of a first draft of the fix.
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { Stroke } from '../src/lib/types'
vi.mock('../src/lib/pdf', () => ({ pdfOf: vi.fn(), loadPdf: vi.fn() }))

// A small stand-in for the browser: enough events, storage and canvas for the real modules.
const g = globalThis as any
class Target { on = new Map<string, Set<(e: any) => void>>(); addEventListener(n: string, f: any) { if (!this.on.has(n)) this.on.set(n, new Set()); this.on.get(n)!.add(f) } removeEventListener(n: string, f: any) { this.on.get(n)?.delete(f) } fire(n: string, e: object = {}) { for (const f of [...(this.on.get(n) ?? [])]) f({ type: n, preventDefault() {}, ...e }) } }
const page = new Target(), store = new Map<string, string>()
const pen2d = () => new Proxy({ canvas: null } as any, { get: (t, k) => (k in t ? t[k] : () => {}), set: (t, k, v) => { t[k] = v; return true } })
const doc = Object.assign(new Target(), { visibilityState: 'visible', createElement: () => Object.assign(new Target(), { getContext: pen2d, remove() {}, width: 0, height: 0 }) })
let full = Infinity
Object.assign(g, {
  window: g, document: doc, devicePixelRatio: 1, Path2D: class { moveTo() {} lineTo() {} quadraticCurveTo() {} closePath() {} arc() {} }, ResizeObserver: class { observe() {} disconnect() {} },
  requestAnimationFrame: (f: any) => setTimeout(() => f(performance.now()), 5), cancelAnimationFrame: clearTimeout,
  addEventListener: page.addEventListener.bind(page), removeEventListener: page.removeEventListener.bind(page),
  localStorage: new Proxy({ getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { if (v.length > full) throw new DOMException('full', 'QuotaExceededError'); store.set(k, String(v)) }, removeItem: (k: string) => void store.delete(k) } as any, { ownKeys: () => [...store.keys()], getOwnPropertyDescriptor: (_, k) => (store.has(k as string) ? { enumerable: true, configurable: true, value: store.get(k as string) } : undefined) }),
})
const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const stroke = (id: string): Stroke => ({ id, t: 'pen', c: '#000', w: 2, p: [100, 100, 50, 200, 200, 50] })
const K = 'w:f1/1:0'

/** A fresh start of the app. The database and localStorage stay, unless `clean`. */
async function start(account = 'one', clean = false) {
  if (clean) { g.indexedDB = new IDBFactory(); store.clear(); full = Infinity }
  page.on.clear(); doc.on.clear(); doc.visibilityState = 'visible'
  vi.resetModules()
  const db = await import('../src/lib/db'), ink = await import('../src/pen/ink'), surface = await import('../src/pen/surface'), tools = await import('../src/pen/tools')
  db.openAccount(account)
  return { db, ink, ...surface, ...tools }
}
type App = Awaited<ReturnType<typeof start>>
let app: App
beforeEach(async () => { app = await start('one', true) })
// A failed test must not leave a broken database behind for the next one.
const { get, put } = g.IDBObjectStore.prototype
afterEach(() => { vi.useRealTimers(); Object.assign(g.IDBObjectStore.prototype, { get, put }) })
/** What the database really holds, read past the app. */
const saved = async (account = 'one', key = K, kind = 'ink') => new Promise<any>((ok, no) => { const q = g.indexedDB.open('akademiq-' + account); q.onerror = () => no(q.error); q.onsuccess = () => { const d = q.result; if (!d.objectStoreNames.length) { d.close(); return ok(undefined) } const r = d.transaction('records').objectStore('records').get(`${kind}:${key}`); r.onsuccess = () => { d.close(); ok(r.result?.data) } } })
const ids = async (account = 'one', key = K) => ((await saved(account, key))?.strokes ?? []).map((s: Stroke) => s.id)
/** Every write fails like on a full device, until the returned function is called. */
function breakWrites(name = 'QuotaExceededError') { const P = g.IDBObjectStore.prototype, put = P.put; P.put = () => { throw new DOMException('broken', name) }; return () => { P.put = put } }
/** The connection that the app uses right now. */
async function connection(db: App['db']) { const P = g.IDBDatabase.prototype, o = P.transaction; let c: any; P.transaction = function (...a: any[]) { c = this; return o.apply(this, a) }; await db.dirtyCount(); P.transaction = o; return c }

describe('saving handwriting', () => {
  it('keeps strokes that could not be written, in order, with those written meanwhile', async () => {
    const { ink } = app, heal = breakWrites()
    ink.change(K, 'c', [stroke('a'), stroke('b')], [])
    expect(await ink.flush()).toBe(false)
    expect(ink.saving().state).toBe('failed'); expect(ink.saving().note).toMatch(/no space left/)
    ink.change(K, 'c', [stroke('c')], [stroke('b')])
    expect((await ink.load(K)).map(s => s.id)).toEqual(['a', 'c'])
    heal()
    expect(await ink.flush()).toBe(true)
    expect(await ids()).toEqual(['a', 'c']); expect(ink.saving().state).toBe('saved')
  })
  it('tries again by itself', async () => {
    const { ink } = app, heal = breakWrites()
    ink.change(K, 'c', [stroke('a')], []); await ink.flush(); heal()
    await vi.waitFor(async () => expect(await ids()).toEqual(['a']), 3000)
  })
  it('saves while someone writes without a pause', async () => {
    const { ink, db } = app; let first = 0; await db.dirtyCount()
    for (let i = 0; i < 20 && !first; i++) { ink.change(K, 'c', [stroke('s' + i)], []); await wait(120); if ((await ids()).length) first = i }
    expect(first).toBeGreaterThan(0); expect(first).toBeLessThanOrEqual(14)
  })
  it('never moves a failed stroke into another account', async () => {
    const { ink, db } = app, heal = breakWrites()
    ink.change(K, 'c', [stroke('mine')], []); await ink.flush(); heal()
    db.openAccount('two')
    expect(await ink.load(K)).toEqual([])
    ink.change(K, 'c', [stroke('theirs')], []); await ink.flush()
    await vi.waitFor(async () => expect(await ids('one')).toEqual(['mine']), 3000)
    expect(await ids('two')).toEqual(['theirs'])
  })
  it('does not let a late write bring an erased stroke back', async () => {
    const { ink } = app
    ink.change(K, 'c', [stroke('a')], []); const slow = ink.flush()
    ink.change(K, 'c', [], [stroke('a')]); await Promise.all([slow, ink.flush()])
    expect(await ids()).toEqual([]); expect((await saved()).removed).toEqual(['a'])
  })
  it('keeps fields of the page that a newer version added', async () => {
    const { ink, db } = app
    await db.put('ink', { id: K, courseId: 'c', strokes: [stroke('a')], removed: [], later: 1 } as never)
    ink.change(K, 'c', [stroke('b')], []); await ink.flush()
    expect((await saved()).later).toBe(1)
  })
  it('gives up a database that does not answer, and saves with a new connection', async () => {
    const { ink, db } = app, dead = await connection(db), P = g.IDBObjectStore.prototype, get = P.get
    // As Safari sometimes does it: the request is accepted, and no answer ever comes on this connection.
    P.get = function (...a: any[]) { return this.transaction.db === dead ? new g.IDBRequest() : get.apply(this, a) }
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    ink.change(K, 'c', [stroke('a')], []); const done = ink.flush()
    await vi.advanceTimersByTimeAsync(10_500); vi.useRealTimers()
    expect(await done).toBe(false)
    expect(ink.saving().state).toBe('failed')
    expect(await ink.flush()).toBe(true); P.get = get; expect(await ids()).toEqual(['a'])
  })
})

describe('the spare copy', () => {
  it('brings back what was not saved when the page closed, into its own account, once', async () => {
    const { ink } = app, heal = breakWrites()
    ink.change(K, 'c', [stroke('a')], [stroke('x')]); page.fire('pagehide')
    expect(store.size).toBe(1); await wait(20); heal()
    app = await start('two'); await app.ink.flush()
    await vi.waitFor(async () => expect(await ids('one')).toEqual(['a']))
    expect((await saved('one')).removed).toEqual(['x']); expect(await ids('two')).toEqual([])
    await wait(20); expect(store.size).toBe(0)
  })
  it('counts a stroke that is written while the page closes', async () => {
    const { ink } = app; page.fire('pagehide'); ink.change(K, 'c', [stroke('a')], [])
    expect([...store.values()].join()).toContain('"id":"a"')
    await ink.flush(); expect(store.size).toBe(0)
  })
  it('does not revive a stroke that was erased since, and adds nothing twice', async () => {
    const { ink } = app; ink.change(K, 'c', [stroke('a'), stroke('b')], []); page.fire('pagehide')
    const copy = [...store]; await ink.flush(); ink.change(K, 'c', [], [stroke('a')]); await ink.flush()
    for (const [k, v] of copy) store.set(k, v)
    app = await start(); await app.ink.flush()
    expect(await ids()).toEqual(['b'])
  })
  it('survives a database that never opens, for several starts', async () => {
    const real = g.indexedDB.open; const broken = () => { throw new DOMException('no', 'UnknownError') }
    g.indexedDB.open = broken; app = await start()
    app.ink.change(K, 'c', [stroke('a')], []); expect(await app.ink.flush()).toBe(false)
    app = await start(); expect(await app.ink.flush()).toBe(false)
    app.ink.change(K, 'c', [stroke('b')], []); await app.ink.flush()
    g.indexedDB.open = real; app = await start(); expect(await app.ink.flush()).toBe(true)
    expect(await ids()).toEqual(['a', 'b']); expect(store.size).toBe(0)
  })
  it('asks before closing only if the copy cannot hold everything', async () => {
    const { ink } = app, heal = breakWrites(); let asked = 0
    ink.change(K, 'c', [stroke('a')], []); await ink.flush()
    page.fire('beforeunload', { preventDefault: () => { asked++ } }); expect(asked).toBe(0)
    ink.change(K, 'c', [{ ...stroke('big'), p: Array(600_000).fill(1234) }], [])
    page.fire('beforeunload', { preventDefault: () => { asked++ } }); expect(asked).toBe(1)
    expect([...store.values()].join()).toContain('"id":"a"')
    full = 10; page.fire('beforeunload', { preventDefault: () => { asked++ } }); expect(asked).toBe(2)
    heal(); await ink.flush(); page.fire('beforeunload', { preventDefault: () => { asked++ } }); expect(asked).toBe(2)
  })
  it('leaves a copy alone that it cannot read', async () => {
    store.set('akademiq-unsaved:x', '{"v":2}'); store.set('akademiq-unsaved:y', '{"v":1,"pag'); app = await start(); await app.ink.flush()
    expect(store.size).toBe(2)
  })
})

describe('the connection', () => {
  const p = (id = 'p') => ({ id, courseId: 'c', status: 'done' as const, pages: 1, at: 1 })
  it('opens again for reads and writes after the browser closed it', async () => {
    const { db } = app; await db.put('progress', p())
    for (const act of [() => db.get('progress', 'p'), () => db.list('progress'), () => db.put('progress', p('q')), () => db.meta('x'), () => db.dirtyRows(5), () => db.range('progress', 'p')]) { (await connection(db)).close(); await act() }
    expect((await db.list('progress')).length).toBe(2)
  })
  it('opens again after the server of the browser was lost in the middle', async () => {
    const { db } = app; await db.dirtyCount(); const P = g.IDBObjectStore.prototype, put = P.put; let n = 0
    P.put = function (...a: any[]) { if (!n++) throw new DOMException('Connection to Indexed Database server lost', 'UnknownError'); return put.apply(this, a) }
    await db.put('progress', p()); P.put = put
    expect(await db.get('progress', 'p')).toBeTruthy()
  })
  it('tries again after failed openings, however many', async () => {
    const real = g.indexedDB.open; let bad = true; g.indexedDB.open = function (...a: any[]) { if (bad) throw new DOMException('no', 'UnknownError'); return real.apply(this, a) }
    const { db } = app; db.openAccount('three')
    for (let i = 0; i < 4; i++) await expect(db.put('progress', p())).rejects.toThrow()
    expect(db.trouble()).toMatch(/does not answer/)
    bad = false; await db.put('progress', p()); expect(db.trouble()).toBe('')
  })
  it('lets a newer version change the database, goes on saving and says so', async () => {
    const { db, ink } = app; await db.put('progress', p())
    const how = await Promise.race([new Promise(r => { const q = g.indexedDB.open('akademiq-one', 2); q.onsuccess = () => { q.result.close(); r('open') } }), wait(1000).then(() => 'waits')])
    expect(how).toBe('open'); expect(db.trouble()).toMatch(/newer version/)
    ink.change(K, 'c', [stroke('a')], []); expect(await ink.flush()).toBe(true); expect(await ids()).toEqual(['a'])
    expect(await db.get('progress', 'p')).toBeTruthy()
  })
  it('finishes a write in the account where it began', async () => {
    const { db } = app, job = db.put('progress', p()); db.openAccount('two'); await job
    expect(await saved('one', 'p', 'progress')).toBeTruthy(); expect(await db.get('progress', 'p')).toBeUndefined()
  })
  it('reads by the beginning of an id', async () => {
    const { db } = app
    for (const id of ['w:f/1:0', 'w:f/1:1', 'w:f/10:0', 'w:f/2:0', 'w:f/1', 'v:f/1:0']) await db.put('ink', { id, courseId: 'c', strokes: [], removed: [] })
    expect((await db.range('ink', 'w:f/1:')).map(i => i.id)).toEqual(['w:f/1:0', 'w:f/1:1'])
  })
})

describe('moving courses into the account', () => {
  const course = (id: string, x: object = {}) => ({ id, title: 'Mine', lang: 'en' as const, moodleKey: 'm', createdAt: 1, importedAt: 1, ...x })
  const file = (id: string, courseId: string, x: object = {}) => ({ id, courseId, path: 'a', name: 'a', folder: '', order: 0, sha: 'S', size: 1, mime: 'application/pdf', category: 'exercise' as const, forId: null, markers: [], bands: [], ...x })
  const page1 = (id: string, courseId: string, ...s: string[]) => ({ id, courseId, strokes: s.map(stroke), removed: [] })
  const local = async (f: (db: App['db']) => Promise<void>) => { app.db.openAccount('local'); await f(app.db); app.db.openAccount('one') }
  it('joins the work and keeps the course and files of the account', async () => {
    const { db } = app
    await db.put('course', course('c')); await db.put('file', file('f', 'c', { sha: 'NEW', splitByHand: true })); await db.put('ink', page1(K, 'c', 'account')); await db.put('progress', { id: 'p', courseId: 'c', status: 'open', pages: 0, at: 1 })
    await local(async db => { await db.put('course', course('c', { title: 'Zip' }), course('n')); await db.put('file', file('f', 'c', { sha: 'OLD' })); await db.put('ink', page1(K, 'c', 'local')); await db.put('progress', { id: 'p', courseId: 'c', status: 'done', pages: 2, at: 2 }); await db.putBlob('OLD', new Blob(['x'])) })
    expect(await db.adoptLocal()).toBe(2)
    expect((await ids()).sort()).toEqual(['account', 'local'])
    expect([(await db.get('course', 'c'))!.title, (await db.get('file', 'f'))!.sha, (await db.get('file', 'f'))!.splitByHand, (await db.get('progress', 'p'))!.status]).toEqual(['Mine', 'NEW', true, 'done'])
    expect(await db.get('course', 'n')).toBeTruthy(); expect(await db.getBlob('OLD')).toBeTruthy(); expect(await db.localCourseCount()).toBe(0); expect(await saved('local')).toBeUndefined()
  })
  it('never deletes a live course because the signed-out one was deleted', async () => {
    const { db } = app; await db.put('course', course('c')); await local(db => db.put('course', course('c', { deleted: true })))
    await db.adoptLocal(); expect((await db.get('course', 'c'))!.deleted).toBeFalsy()
  })
  it('brings a course back that the account had deleted, with files that can be opened', async () => {
    const { db } = app; await db.put('course', course('c', { deleted: true })); await db.put('file', file('f', 'c', { sha: 'GONE' }), file('g', 'c', { sha: 'S', splitByHand: true }))
    await local(async db => { await db.put('course', course('c')); await db.put('file', file('f', 'c', { sha: 'S' }), file('g', 'c')); await db.putBlob('S', new Blob(['x'])) })
    await db.adoptLocal()
    expect([(await db.get('course', 'c'))!.deleted, (await db.get('file', 'f'))!.sha, (await db.get('file', 'g'))!.splitByHand]).toEqual([false, 'S', true])
  })
  it('clears nothing if not everything arrived, and can be repeated', async () => {
    const { db } = app; await db.put('ink', page1(K, 'c', 'account')); await local(async db => { await db.put('course', course('c')); await db.put('ink', page1(K, 'c', 'local')) })
    const heal = breakWrites(); await expect(db.adoptLocal()).rejects.toThrow(); heal()
    expect(await ids('local')).toEqual(['local']); expect(db.trouble()).toMatch(/could not be moved.*Nothing was deleted/)
    await db.adoptLocal(); expect((await ids()).sort()).toEqual(['account', 'local']); expect(db.trouble()).toBe('')
  })
  it('keeps what a signed-out window writes during the move', async () => {
    const { db, ink } = app; await local(async db => { await db.put('course', course('c')); await db.put('ink', page1(K, 'c', 'a')) })
    const P = g.IDBObjectStore.prototype, put = P.put; let once = true
    P.put = function (v: any, ...a: any[]) { if (once && v.key === 'ink:' + K) { once = false; void db.updateIn('local', 'ink', K, o => ({ ...o!, strokes: [...o!.strokes, stroke('late')] })) } return put.call(this, v, ...a) }
    await db.adoptLocal(); P.put = put
    expect((await ink.load(K)).map(s => s.id).sort()).toEqual(['a', 'late'])
  })
})

describe('the paper', () => {
  const P = { w: 1000, h: 1414 }
  /** A surface of 1024 x 800: the paper fills it, 1 pixel is 1 unit, and starts at (12, 12). */
  const make = (pages = [{ ...P, key: K }]) => { const host = Object.assign(new Target(), { clientWidth: 1024, clientHeight: 800, classList: { add() {} }, append() {}, dispatchEvent() {}, setPointerCapture() {}, getBoundingClientRect: () => ({ left: 0, top: 0 }) }); const s = new app.Surface(host as any, 'c') as any; s.setPages(pages); return { s, host } }
  const at = (host: Target, n: string, x: number, y: number, o: object = {}) => host.fire('pointer' + n, { pointerId: 1, pointerType: 'pen', clientX: x, clientY: y, pressure: n === 'up' ? 0 : 0.4, buttons: n === 'up' ? 0 : 1, button: 0, width: 5, height: 5, timeStamp: performance.now(), ...o })
  const line = (host: Target, x: number, y: number, o = {}) => { at(host, 'down', x, y, o); for (let i = 1; i < 6; i++) at(host, 'move', x + i * 10, y, o); at(host, 'up', x + 50, y, o) }
  const finger = (id: number, o = {}) => ({ pointerId: id, pointerType: 'touch', width: 20, height: 20, ...o })
  const strokes = (s: any, i = 0): Stroke[] => s.pages[i].strokes

  it('PEN-1: two fingers move and zoom the page while a finger writes', async () => {
    app.setTools({ finger: true }); const { s, host } = make(); const before = { ...s.view }
    line(host, 100, 100, finger(1)); expect(strokes(s)).toHaveLength(1)
    at(host, 'down', 300, 500, finger(2)); at(host, 'move', 305, 495, finger(2)); at(host, 'down', 500, 500, finger(3))
    for (let i = 1; i < 10; i++) { at(host, 'move', 305 - i * 10, 495 - i * 20, finger(2)); at(host, 'move', 500 + i * 10, 500 - i * 20, finger(3)) }
    at(host, 'up', 215, 315, finger(2)); at(host, 'up', 590, 320, finger(3))
    expect(strokes(s)).toHaveLength(1); expect(s.view.k).toBeGreaterThan(before.k * 1.3)
    line(host, 300, 300, finger(4)); expect(strokes(s)).toHaveLength(2)
  })
  it('PEN-1: a slipped erase of the first finger is taken back, and a palm changes nothing', async () => {
    app.setTools({ finger: true }); const { s, host } = make(); line(host, 100, 100, finger(1))
    at(host, 'down', 200, 300, finger(1)); at(host, 'move', 240, 300, finger(1)); at(host, 'down', 400, 600, finger(2, { width: 90 })); at(host, 'up', 260, 300, finger(1)); expect(strokes(s)).toHaveLength(2)
    app.setTools({ tool: 'eraser', eraseWhole: true }); at(host, 'down', 120, 100, finger(1)); expect(strokes(s)).toHaveLength(1)
    at(host, 'down', 400, 600, finger(2)); expect(strokes(s)).toHaveLength(2); at(host, 'up', 1, 1, finger(1)); at(host, 'up', 1, 1, finger(2)); await app.ink.flush(); expect(await ids()).toHaveLength(2)
  })
  it('PEN-5: a missing "pen up" loses neither the open stroke nor those after it', () => {
    const { s, host } = make(); at(host, 'down', 100, 100); at(host, 'move', 150, 100)
    line(host, 100, 200, { pointerId: 2 }); line(host, 100, 300, { pointerId: 2 }); expect(strokes(s)).toHaveLength(3)
    at(host, 'down', 100, 400); at(host, 'move', 150, 400); host.fire('lostpointercapture', { pointerId: 1, pointerType: 'pen' }); expect(strokes(s)).toHaveLength(4)
    at(host, 'down', 100, 500); at(host, 'move', 150, 500); at(host, 'move', 150, 520, { buttons: 0, pressure: 0 }); expect(strokes(s)).toHaveLength(5)
  })
  it('PEN-6: a palm in two places does not zoom, two fingers a moment later do', async () => {
    const { s, host } = make(); line(host, 100, 100); const k = s.view.k
    const spread = () => { for (let i = 1; i < 8; i++) { at(host, 'move', 300 - i * 5, 400, finger(2)); at(host, 'move', 340 + i * 5, 430, finger(3)) } }
    at(host, 'down', 300, 400, finger(2)); at(host, 'down', 340, 430, finger(3)); spread(); expect(s.view.k).toBe(k)
    await wait(470); at(host, 'move', 500, 500, { buttons: 0, pressure: 0 }); spread(); expect(s.view.k).toBe(k)
    await wait(470); spread(); spread(); expect(s.view.k).toBeGreaterThan(k)
  })
  it('PEN-9a: a stroke that begins beside the page counts from the edge on', () => {
    const { s, host } = make(); line(host, 4, 100); const [a] = strokes(s)
    expect(a.p[0]).toBe(0); expect(a.p.at(-3)).toBe(420); expect(new Set(a.p.filter((_, i) => i % 3 === 1)).size).toBe(1)
  })
  it('PEN-9a: a stroke over the border goes on on the next page, and undo takes both back', () => {
    const { s, host } = make([{ w: 1000, h: 300, key: K }, { w: 1000, h: 300, key: K + 'b' }])
    at(host, 'down', 200, 292); for (let i = 1; i <= 12; i++) at(host, 'move', 200 + i, 292 + i * 5); at(host, 'up', 212, 352)
    const [a] = strokes(s), [b] = strokes(s, 1), ys = (x: Stroke) => x.p.filter((_, i) => i % 3 === 1)
    expect(ys(a).at(-1)).toBe(3000); expect(ys(a).filter(y => y === 3000)).toHaveLength(1); expect(ys(b)[0]).toBe(0); expect(ys(b).filter(y => y === 0)).toHaveLength(1); expect(a.id).not.toBe(b.id)
    s.undo(); expect([strokes(s).length, strokes(s, 1).length]).toEqual([0, 0]); s.redo(); expect([strokes(s).length, strokes(s, 1).length]).toEqual([1, 1]); s.undo(); expect([strokes(s).length, strokes(s, 1).length]).toEqual([0, 0])
  })
  it('PEN-9b: leaving the page while erasing keeps what was erased', async () => {
    const { s, host } = make(); line(host, 100, 100); app.setTools({ tool: 'eraser', eraseWhole: true })
    at(host, 'down', 120, 60); at(host, 'move', 120, 140); s.destroy(); await app.ink.flush(); expect(await ids()).toEqual([])
  })
  it('PEN-9c: pages that change while erasing do not show erased strokes again', () => {
    const { s, host } = make(); for (const y of [100, 200, 300]) line(host, 100, y); app.setTools({ tool: 'eraser', eraseWhole: true })
    at(host, 'down', 120, 60); at(host, 'move', 120, 140); expect(strokes(s)).toHaveLength(2)
    s.setPages([{ ...P, key: K }, { ...P, key: K + 'b' }], true); at(host, 'move', 120, 240); expect(strokes(s)).toHaveLength(1); at(host, 'move', 120, 340); expect(strokes(s)).toHaveLength(0)
  })
  it('counts a half-written stroke when the page closes', () => {
    const { host } = make(); at(host, 'down', 100, 100); at(host, 'move', 150, 100); page.fire('pagehide')
    expect(JSON.parse([...store.values()][0]).pages[0].add).toHaveLength(1)
  })
  it('notes when a stroke was begun, and pieces keep it', () => {
    const { s, host } = make(), t = Date.now(); line(host, 100, 100); expect(strokes(s)[0].at).toBeGreaterThanOrEqual(t)
    app.setTools({ tool: 'eraser', eraseWhole: false, eraserSize: 6 }); at(host, 'down', 125, 60); at(host, 'move', 125, 140); at(host, 'up', 125, 140)
    expect(strokes(s)).toHaveLength(2); expect(strokes(s).every(x => x.at! >= t)).toBe(true)
  })

  // Release 2: palm rejection, pens and shapes.
  const used = (host: Target, x = 500, y = 200) => { at(host, 'down', x, y); at(host, 'move', x + 60, y + 4); at(host, 'up', x + 60, y + 4) }
  const swipe = (host: Target, x: number, y: number, o = {}) => { at(host, 'down', x, y, finger(7, o)); for (let i = 1; i < 9; i++) at(host, 'move', x, y - i * 12, finger(7, o)); at(host, 'up', x, y - 96, finger(7, o)) }
  it('the hand beside the pen never moves the page, a finger elsewhere does', async () => {
    const { s, host } = make(); used(host); const y = s.view.y
    swipe(host, 620, 420); expect(s.view.y).toBe(y)
    await wait(470); swipe(host, 640, 430); expect(s.view.y).toBe(y)
    swipe(host, 120, 500); expect(s.view.y).toBeLessThan(y - 50); s.destroy()
  })
  it('a hand that rests first, or spreads out, does not move the page', async () => {
    const { s, host } = make(); used(host); await wait(1050); const y = s.view.y
    at(host, 'down', 300, 600, finger(7)); at(host, 'move', 302, 601, finger(7)); await wait(380); for (let i = 1; i < 9; i++) at(host, 'move', 302, 601 - i * 12, finger(7)); at(host, 'up', 302, 500, finger(7)); expect(s.view.y).toBe(y)
    at(host, 'down', 300, 600, finger(8)); for (let i = 1; i < 9; i++) at(host, 'move', 300, 600 - i, finger(8, { width: 20 + i * 10 })); at(host, 'move', 300, 500, finger(8)); expect(s.view.y).toBe(y)
    // It is still lying there when two fingers of the other hand zoom.
    at(host, 'down', 700, 600, finger(9)); await wait(380); const k = s.view.k
    at(host, 'down', 200, 300, finger(10)); at(host, 'down', 300, 300, finger(11)); for (let i = 1; i < 9; i++) { at(host, 'move', 200 - i * 8, 300, finger(10)); at(host, 'move', 300 + i * 8, 300, finger(11)) } expect(s.view.k).toBeGreaterThan(k)
    s.destroy()
  })
  it('strict: one finger does nothing with a pen; without a pen it still scrolls', async () => {
    app.setTools({ strictPalm: true }); const a = make(), y0 = a.s.view.y; swipe(a.host, 120, 500); expect(a.s.view.y).toBeLessThan(y0); a.s.destroy()
    const { s, host } = make(); used(host); await wait(1050); const y = s.view.y; swipe(host, 120, 500); expect(s.view.y).toBe(y); s.destroy()
  })
  it('a hand leaves no blot when a finger may write', async () => {
    app.setTools({ finger: true }); const { s, host } = make(); at(host, 'down', 600, 500, finger(3, { width: 95 })); at(host, 'move', 610, 505, finger(3, { width: 95 })); at(host, 'up', 610, 505, finger(3)); expect(strokes(s)).toHaveLength(0)
    at(host, 'down', 600, 500, finger(4)); at(host, 'move', 602, 502, finger(4)); await wait(750); line(host, 400, 300); expect(strokes(s)).toHaveLength(1); s.destroy()
  })
  it('two fingers tap to undo only if that is on', () => {
    const { s, host } = make(); app.setTools({ finger: true }); line(host, 100, 100, finger(1))
    const tap = () => { at(host, 'down', 200, 500, finger(2)); at(host, 'down', 300, 500, finger(3)); at(host, 'up', 200, 500, finger(2)); at(host, 'up', 300, 500, finger(3)) }
    tap(); expect(strokes(s)).toHaveLength(1); app.setTools({ tapUndo: true }); tap(); expect(strokes(s)).toHaveLength(0)
  })
  it('strokes remember their pen, and the ink pen stays as it was', () => {
    const { s, host } = make(); line(host, 100, 100); app.setTools({ nib: 'fountain' }); line(host, 100, 200); app.setTools({ tool: 'marker' }); line(host, 100, 300)
    expect(strokes(s).map(x => x.n)).toEqual([undefined, 'fountain', undefined]); expect('n' in strokes(s)[0]).toBe(false)
  })
  it('a shape is pulled from corner to corner, a tap leaves none', () => {
    const { s, host } = make(); app.setTools({ tool: 'shape', shape: 'box' }); line(host, 700, 700, {}); at(host, 'down', 112, 112); at(host, 'move', 300, 200); at(host, 'move', 212, 162); at(host, 'up', 212, 162); at(host, 'down', 500, 500); at(host, 'up', 500, 500)
    const b = strokes(s).at(-1)!, xs = b.p.filter((_, i) => i % 3 === 0), ys = b.p.filter((_, i) => i % 3 === 1)
    expect(strokes(s)).toHaveLength(2); expect(b.n).toBe('line'); expect([Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)]).toEqual([1000, 2000, 1000, 1500])
  })
  it('holding still turns a loop into a circle; a letter and a quick loop stay', async () => {
    const { s, host } = make(), loop = (r: number) => { for (let i = 0; i <= 40; i++) { const a = i * Math.PI / 20, d = r * (1 + 0.04 * Math.sin(a * 3)); at(host, i ? 'move' : 'down', 400 + d * Math.cos(a), 400 + d * Math.sin(a)) } }
    loop(80); await wait(620); at(host, 'up', 480, 400); expect(strokes(s)[0].n).toBe('line')
    loop(80); at(host, 'up', 480, 400); loop(12); await wait(620); at(host, 'up', 412, 400); expect(strokes(s).slice(1).map(x => x.n)).toEqual([undefined, undefined]); s.destroy()
  })
  it('short strokes such as the letter l keep their shape, long ones become straight', () => {
    const { s, host } = make(); at(host, 'down', 200, 200); at(host, 'move', 203, 220); at(host, 'move', 201, 240); at(host, 'up', 201, 240)
    at(host, 'down', 200, 300); at(host, 'move', 260, 303); at(host, 'move', 320, 300); at(host, 'up', 320, 300)
    expect(new Set(strokes(s)[0].p.filter((_, i) => i % 3 === 0)).size).toBeGreaterThan(2); expect(new Set(strokes(s)[1].p.filter((_, i) => i % 3 === 1)).size).toBe(1)
  })
  it('a joined-up word is no line', () => {
    const { s, host } = make(); for (let i = 0; i < 50; i++) at(host, i ? 'move' : 'down', 200 + i * 5, 300 + 13 * Math.sin(i / 2.2)); at(host, 'up', 445, 300)
    expect(new Set(strokes(s)[0].p.filter((_, i) => i % 3 === 1)).size).toBeGreaterThan(20)
  })
  it('a selection changes colour and size, and undo brings the old one back', () => {
    const { s, host } = make(); line(host, 100, 100); s.sel = { page: s.pages[0], strokes: [...strokes(s)] }; s.recolourSelection('#c4162a'); s.resizeSelection(2)
    const [a] = strokes(s); expect([a.c, a.p.at(-3)! - a.p[0]]).toEqual(['#c4162a', 1000]); s.undo(); s.undo(); expect(strokes(s)).toHaveLength(1); expect(strokes(s)[0].c).toBe('#1b2a6b')
  })
  it('a picture lies on the paper, keeps its shape, and the eraser spares it', async () => {
    const { s, host } = make(); expect(s.addPicture('sha', 900, 600)).toBe(true); const [p] = strokes(s); expect([p.t, p.img, s.sel.strokes.length]).toEqual(['image', 'sha', 1])
    expect((p.p[3] - p.p[0]) / (p.p[4] - p.p[1])).toBeCloseTo(1.5, 2); s.setPages([{ ...P, key: K }, { ...P, key: K + 'b' }], true); expect(s.sel.strokes).toHaveLength(1)
    app.setTools({ tool: 'eraser', eraseWhole: true }); at(host, 'down', 500, 380); at(host, 'move', 560, 420); at(host, 'up', 560, 420); expect(strokes(s)).toHaveLength(1)
    s.undo(); expect(strokes(s)).toHaveLength(0); s.redo(); await app.ink.flush(); expect((await saved()).strokes[0].img).toBe('sha'); s.destroy()
  })
  it('the eraser can leave everything but the highlighter alone', () => {
    const { s, host } = make(); line(host, 100, 100); app.setTools({ tool: 'marker' }); line(host, 100, 100); app.setTools({ tool: 'eraser', eraseWhole: true, eraseMarker: true })
    at(host, 'down', 120, 60); at(host, 'move', 120, 140); at(host, 'up', 120, 140); expect(strokes(s).map(x => x.t)).toEqual(['pen'])
  })
})

describe('clean shapes', async () => {
  const { recognise } = await import('../src/pen/shapes')
  const along = (c: [number, number][]) => c.flatMap(([x, y], i) => { const n = c[i + 1]; return n ? Array.from({ length: 15 }, (_, k) => [x + (n[0] - x) * k / 15 + (k % 3) * 8, y + (n[1] - y) * k / 15 - (k % 2) * 8, 50]).flat() : [x, y, 50] })
  const of = (c: [number, number][]) => recognise({ id: 'x', t: 'pen', c: '#000', w: 3, p: along(c) })
  const count = (s: Stroke | null) => s && s.p.length / 3
  it('knows rectangles, triangles and lines, and leaves other loops alone', () => {
    expect(count(of([[1000, 1000], [2200, 1040], [2180, 1800], [1010, 1780], [1010, 1030]]))).toBe(5)
    // Begun in the middle of a side.
    expect(count(of([[1600, 1000], [2200, 1000], [2200, 1800], [1000, 1800], [1000, 1000], [1580, 1000]]))).toBe(5)
    expect(count(of([[1000, 1000], [2000, 1900], [300, 1800], [980, 1030]]))).toBe(4)
    expect(count(of([[1000, 1000], [1600, 1300]]))).toBe(2)
    expect(of([[1000, 1000], [2000, 1000], [1000, 1900], [2000, 1900], [1100, 1000]])?.p.length ?? 0).not.toBe(65 * 3)
  })
})
