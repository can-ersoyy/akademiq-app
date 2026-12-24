// Release 1, `sync`: what the server refuses never blocks the rest. The server is simulated with the rules of worker/records.ts.
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
;(globalThis as any).window ??= globalThis
vi.mock('../src/lib/pdf', () => ({ pdfOf: vi.fn(), loadPdf: vi.fn() }))
const remote = vi.hoisted(() => ({ push: vi.fn(), pull: vi.fn(async () => [] as any[]), upload: vi.fn(async () => 1), removeFile: vi.fn(async () => {}), signedIn: () => true }))
vi.mock('../src/lib/backend', () => { class ApiError extends Error { constructor(m: string, public status = 0, public retryAt = 0) { super(m) } } return { ApiError, backend: remote } })
import { ApiError } from '../src/lib/backend'
import * as db from '../src/lib/db'
import { archive, rename } from '../src/lib/archive'
import { merge } from '../src/lib/merge'
import { deleteCourse, startSync, syncNow, syncState } from '../src/lib/sync'

let n = 0, now = Date.now()
const fresh = () => { const id = `p${++n}`; db.openAccount(id); return id }
const stroke = (id: string, points = 2) => ({ id, t: 'pen' as const, c: '#000', w: 1, p: Array.from({ length: points * 3 }, () => 5000) })
const ink = (id: string, courseId = 'c1', strokes = [stroke('a')]) => ({ id, courseId, strokes, removed: [] as string[] })
const course = (id: string, x: object = {}) => ({ id, title: `Course ${id}`, lang: 'en' as const, moodleKey: null, createdAt: 1, importedAt: 1, ...x })
const file = (x: object = {}) => ({ id: 'f1', courseId: 'c1', path: 'a.pdf', name: 'Sheet_4.pdf', folder: '', order: 0, sha: 's1', size: 9, mime: 'application/pdf', category: 'exercise' as const, forId: null, markers: [{ id: '3', label: '3', title: 'Kernels', points: null, page: 1, y: 0 }], bands: [{ top: 0, bottom: 1 }], ...x })
const bytes = (x: unknown) => new TextEncoder().encode(JSON.stringify(x)).length
let limit = 2, most = 1_900_000
function server() {
  let rev = 0; const rows = new Map<string, any>()
  remote.push.mockImplementation(async (batch: any[]) => {
    if (bytes(batch) > most) throw new (ApiError as any)('size', 413)
    if (batch.some(b => b.kind === 'bad')) throw new (ApiError as any)('request', 400)
    const had = [...rows.values()].filter(r => r.kind === 'course' && !r.data.deleted).map(r => r.id), will = new Set(had)
    for (const b of batch) if (b.kind === 'course') { if (b.data.deleted) will.delete(b.id); else will.add(b.id) }
    if (will.size > had.length && will.size > limit) throw new (ApiError as any)('courses', 403)
    return batch.map(b => { const k = `${b.kind}:${b.id}`, old = rows.get(k); if (old && old.rev !== b.base) return { ...old, conflict: true }; const r = { kind: b.kind, id: b.id, rev: ++rev, data: b.data }; rows.set(k, r); return { kind: r.kind, id: r.id, rev: r.rev } })
  })
  return rows
}
const run = async (me: string) => { startSync(me); await syncNow(); const s = syncState(); startSync(null); return s }
beforeEach(() => { vi.clearAllMocks(); limit = 2; most = 1_900_000; now = Date.now(); vi.spyOn(Date, 'now').mockImplementation(() => now); remote.pull.mockImplementation(async () => []); remote.upload.mockImplementation(async () => 1) })

describe('one refused record never blocks the rest', () => {
  it('a course over the limit: everything else syncs, files of the others too, and the course is named', async () => {
    const me = fresh(), rows = server()
    await db.put('course', course('c1'), course('c2'), course('c3', { title: 'Robotics' })); await db.put('ink', ink('w:f1/3:0'), ink('w:f3/1:0', 'c3'))
    await db.put('file', file(), file({ id: 'f3', courseId: 'c3', sha: 's3' })); await db.putBlob('s1', new Blob(['1'])); await db.putBlob('s3', new Blob(['3']))
    const s = await run(me)
    expect([...rows.keys()].filter(k => !k.startsWith('blob')).sort()).toEqual(['course:c1', 'course:c2', 'file:f1', 'file:f3', 'ink:w:f1/3:0', 'ink:w:f3/1:0'])
    expect(remote.upload.mock.calls.map((c: any[]) => c[0])).toEqual(['s1'])
    expect(s.state).toBe('error'); expect(s.note).toContain('“Robotics” stays on this device only'); expect(s.note).toContain('Everything else is synced')
    // Not sent again every round, also not after a restart. A deleted course makes room.
    remote.push.mockClear(); expect((await run(me)).note).toContain('Robotics'); expect(remote.push).not.toHaveBeenCalled()
    await db.update('course', 'c1', c => ({ ...c!, deleted: true }))
    expect((await run(me)).state).toBe('idle'); expect(rows.has('course:c3')).toBe(true)
  })
  it('a course that did not fit tries again when another device deleted one, and after an hour', async () => {
    const me = fresh(), rows = server(); limit = 1
    await db.put('course', course('c1')); await run(me); await db.put('course', course('c2')); await run(me); expect(rows.has('course:c2')).toBe(false)
    rows.set('course:c1', { kind: 'course', id: 'c1', rev: 99, data: course('c1', { deleted: true }) }); remote.pull.mockImplementationOnce(async () => [rows.get('course:c1')])
    await run(me); expect(rows.has('course:c2')).toBe(true)
    await db.put('course', course('c3')); await run(me); expect(rows.has('course:c3')).toBe(false)
    limit = 2; now += 3_700_000; expect((await run(me)).state).toBe('idle'); expect(rows.has('course:c3')).toBe(true)
  })
  it('a page that is too full: named, held back, and sent as soon as it got smaller', async () => {
    const me = fresh(), rows = server(), big = ink('w:f1/3:1', 'c1', Array.from({ length: 1400 }, (_, i) => stroke('s' + i, 100)))
    await db.put('course', course('c1')); await db.put('file', file()); await db.put('ink', big, ink('w:f1/3:0'), ink('w:f1/3:2')); await db.put('progress', { id: 'f1/3', courseId: 'c1', status: 'done', pages: 1, at: 1 })
    const s = await run(me)
    expect(['ink:w:f1/3:0', 'ink:w:f1/3:2', 'progress:f1/3'].every(k => rows.has(k))).toBe(true)
    expect(s.note).toContain('Page 2 of your work on problem “3 Kernels” of “Sheet 4” in “Course c1” is too full to sync')
    remote.push.mockClear(); await run(me); expect(remote.push).not.toHaveBeenCalled()
    // One more stroke does not send 2 MB again. Other work still goes out.
    await db.update('ink', 'w:f1/3:1', i => ({ ...i!, strokes: [...i!.strokes, stroke('one-more')] })); await db.put('ink', ink('w:f1/3:3')); await run(me)
    expect(remote.push).toHaveBeenCalledTimes(1); expect(rows.has('ink:w:f1/3:3')).toBe(true)
    await db.update('ink', 'w:f1/3:1', i => ({ ...i!, strokes: i!.strokes.slice(0, 500) }))
    expect((await run(me)).state).toBe('idle'); expect(rows.has('ink:w:f1/3:1')).toBe(true)
  })
  it('counts bytes, not letters (H6), and finds one broken record in a batch', async () => {
    const me = fresh(), rows = server(); await db.put('course', course('c1'))
    await db.put('chat', ...Array.from({ length: 20 }, (_, i) => ({ id: `m${i}`, courseId: 'c1', at: 1, messages: [{ id: 'x', role: 'ai' as const, text: '漢'.repeat(80_000), at: 1 }] })))
    expect((await run(me)).state).toBe('idle'); expect([...rows.keys()].filter(k => k.startsWith('chat')).length).toBe(20)
    for (const [b] of remote.push.mock.calls) expect(bytes(b)).toBeLessThan(most)
    await db.put('bad' as any, { id: 'z', courseId: 'c1' } as any); await db.put('ink', ink('w:f1/3:0'), ink('w:f1/3:1'))
    const s = await run(me); expect(s.note).toContain('The server does not accept this'); expect(rows.has('ink:w:f1/3:1')).toBe(true)
    remote.push.mockClear(); await run(me); expect(remote.push).not.toHaveBeenCalled()
  })
  it('halves a batch when the server takes less than expected', async () => {
    const me = fresh(), rows = server(); most = 100_000
    await db.put('course', course('c1')); await db.put('ink', ...Array.from({ length: 12 }, (_, i) => ink(`w:f1/3:${i}`, 'c1', [stroke('a', 3000)])))
    expect((await run(me)).state).toBe('idle'); expect(rows.size).toBe(13)
  })
  it('does not ask a server that was set back to an earlier day thousands of times', async () => {
    const me = fresh(), rows = server(), p = (x: object) => ({ id: 'p', courseId: 'c1', status: 'open' as const, pages: 0, at: 1, ...x })
    await db.applyRemote([{ kind: 'progress', id: 'p', rev: 50, data: p({}) }], merge); await db.put('progress', p({ pages: 1, at: 2 })); await db.put('ink', ink('w:f1/3:0'))
    rows.set('progress:p', { kind: 'progress', id: 'p', rev: 10, data: p({}) })
    const s = await run(me); expect(remote.push.mock.calls.length).toBeLessThan(12); expect(rows.has('ink:w:f1/3:0')).toBe(true); expect(s.state).toBe('error')
  })
})
describe('files', () => {
  it('one file that fails does not keep the others, and a full storage is said with the course', async () => {
    const me = fresh(); server()
    await db.put('course', course('c1')); await db.put('file', file({ size: 1 }), file({ id: 'f2', sha: 's2', name: 'B.pdf', size: 2 }), file({ id: 'f3', sha: 's3', size: 3 }))
    for (const s of ['s1', 's2', 's3']) await db.putBlob(s, new Blob([s]))
    remote.upload.mockImplementation(async (s: any) => { if (s === 's1') throw new (ApiError as any)('server', 500); return 1 })
    const s = await run(me); expect(s.note).toContain('“Sheet 4” of “Course c1”'); expect((await db.list('blob')).map(b => b.id).sort()).toEqual(['s2', 's3'])
    remote.upload.mockImplementation(async () => { throw new (ApiError as any)('full', 507) })
    expect((await run(me)).note).toMatch(/storage is full.*1 file of “Course c1”/); const c = remote.upload.mock.calls.length
    expect((await run(me)).note).toMatch(/storage is full/); expect(remote.upload.mock.calls.length).toBe(c)
  })
  it('a course deleted without internet frees its space in the cloud later (B11)', async () => {
    const me = fresh(); server()
    await db.put('course', course('c1'), course('c2')); await db.put('file', file(), file({ id: 'g', courseId: 'c2', sha: 'both' }), file({ id: 'h', sha: 'both' }))
    await db.put('blob', { id: 's1', size: 9, parts: 1, mime: '' }, { id: 'both', size: 9, parts: 1, mime: '' })
    await deleteCourse('c1')
    remote.pull.mockImplementationOnce(async () => { throw new TypeError('offline') }); expect((await run(me)).state).toBe('offline'); expect(remote.removeFile).not.toHaveBeenCalled()
    await run(me); expect(remote.removeFile.mock.calls.map((c: any[]) => c[0])).toEqual(['s1']); expect((await db.get('blob', 's1'))!.parts).toBe(0)
    await run(me); expect(remote.removeFile).toHaveBeenCalledTimes(1)
  })
  it('keeps the cloud files if the course was added again before that', async () => {
    const me = fresh(); server()
    await db.put('course', course('c1')); await db.put('file', file()); await db.put('blob', { id: 's1', size: 9, parts: 1, mime: '' })
    await deleteCourse('c1'); await db.update('course', 'c1', c => ({ ...c!, deleted: false })); await run(me)
    expect(remote.removeFile).not.toHaveBeenCalled()
  })
})

describe('managing a course from the list', () => {
  it('renames, archives and brings back only that course, and tells the server', async () => {
    const me = fresh(), rows = server()
    await db.put('course', course('c1', { position: 1, info: 'Mine' }), course('c2')); await run(me)
    await rename('c1', '  Robotics  '); await rename('c1', '   '); await archive('c1', true)
    expect(await db.get('course', 'c1')).toMatchObject({ title: 'Robotics', archived: now, position: 1, info: 'Mine' })
    await run(me); expect(rows.get('course:c1').data).toMatchObject({ title: 'Robotics', archived: now })
    await archive('c1', false); await run(me)
    expect(rows.get('course:c1').data).toMatchObject({ title: 'Robotics', archived: 0 }); expect(rows.get('course:c2').data).toEqual(course('c2'))
  })
})
