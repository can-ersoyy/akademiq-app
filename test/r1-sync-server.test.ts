// Release 1, `sync`, against the real Worker. Runs only with R1_SERVER=http://localhost:8812, started with
// `npx wrangler d1 migrations apply akademiq --local` and `npx wrangler dev --port 8812 --local`.
import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
const ROOT = process.env.R1_SERVER ?? ''
;(globalThis as any).window ??= globalThis
vi.mock('../src/lib/pdf', () => ({ pdfOf: vi.fn(), loadPdf: vi.fn() }))
const real = globalThis.fetch; globalThis.fetch = ((u: any, i: any) => real(typeof u === 'string' && u.startsWith('/') ? ROOT + u : u, i)) as typeof fetch
Object.defineProperty(globalThis.navigator, 'onLine', { value: true, configurable: true })
const store = new Map<string, string>(); (globalThis as any).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const sql = (q: string) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'akademiq', '--local', '--command', q], { stdio: 'pipe', env: { ...process.env, CI: '1' } })
let id = ''
async function account() {
  const code = 'TEST' + randomUUID().replace(/-/g, '').toUpperCase()
  sql(`INSERT INTO invites VALUES ('${sha(code)}', ${Date.now()}, 0); DELETE FROM attempts;`)
  const r = await (await fetch('/api/signup', { method: 'POST', body: JSON.stringify({ email: `u${randomUUID().slice(0, 8)}@example.com`, key: randomBytes(32).toString('hex'), invite: code }) })).json() as any
  id = r.user.id; store.set('akademiq-token', r.token)
}
async function device() {
  vi.resetModules(); const own = ((globalThis as any).indexedDB = new IDBFactory())
  const db = await import('../src/lib/db'), s = await import('../src/lib/sync')
  db.openAccount(id); await db.list('course')
  return { db, s, sync: async () => { (globalThis as any).indexedDB = own; s.startSync(id); await s.syncNow(); const st = s.syncState(); s.startSync(null); return st } }
}
const course = (c: string, x = {}) => ({ id: c, title: `Course ${c}`, lang: 'en' as const, moodleKey: null, createdAt: 1, importedAt: 1, ...x })
const stroke = (s: string, points = 2) => ({ id: s, t: 'pen' as const, c: '#1b2a6b', w: 3.25, p: Array.from({ length: points }, (_, i) => [5000 + i * 7, 7000 + (i % 40), 40 + (i % 30)]).flat() })
const page = (k: string, c: string, strokes: object[]) => ({ id: k, courseId: c, strokes: strokes as never, removed: [] })
const file = (x: object = {}) => ({ id: 'f', courseId: 'c1', path: 'a.pdf', name: 'Sheet 1.pdf', folder: '', order: 0, sha: 'a'.repeat(64), size: 3, mime: 'application/pdf', category: 'exercise' as const, forId: null, markers: [], bands: [], ...x })

describe.skipIf(!ROOT)('real server', () => {
  beforeEach(account, 60_000)
  it('a third course and a page of 2 MB wait, everything else arrives on the other device', async () => {
    const a = await device(), big = page('w:f/1:0', 'c1', Array.from({ length: 1400 }, (_, i) => stroke('stroke-id-' + i, 110)))
    await a.db.put('course', course('c1'), course('c2'), course('c3')); await a.db.put('file', file(), file({ id: 'f3', courseId: 'c3', sha: 'b'.repeat(64) }))
    await a.db.putBlob('a'.repeat(64), new Blob(['one'])); await a.db.putBlob('b'.repeat(64), new Blob(['two']))
    await a.db.put('ink', big, page('w:f/2:0', 'c1', [stroke('later')])); await a.db.put('progress', { id: 'f/2', courseId: 'c1', status: 'done', pages: 1, at: 1 }); await a.db.put('log', { id: 'd:c1:x', courseId: 'c1', day: 'd', list: [{ t: 1, k: 'f/2', e: 'see' }] })
    const st = await a.sync(), b = await device(); await b.sync()
    expect((await b.db.list('course')).map(c => c.id).sort()).toEqual(['c1', 'c2']); expect((await b.db.list('ink')).map(i => i.id)).toEqual(['w:f/2:0']); expect((await b.db.list('progress')).length).toBe(1); expect((await b.db.list('log')).length).toBe(1)
    expect((await b.db.list('blob')).map(x => x.id)).toEqual(['a'.repeat(64)]); expect(await (await b.s.openFile('a'.repeat(64)).catch(() => new Blob())).text()).toBe('')
    expect(st.state).toBe('error'); expect(st.note).toContain('“Course c3” stays on this device only'); expect(st.note).toContain('Page 1 of your work on “Sheet 1” in “Course c1” is too full')
    // Deleting a course makes room, its file leaves the cloud, and nothing is lost on the way.
    await a.s.deleteCourse('c2'); await a.db.update('ink', 'w:f/1:0', i => ({ ...i!, strokes: i!.strokes.slice(0, 200) }))
    expect((await a.sync()).state).toBe('idle'); await b.sync()
    expect((await b.db.list('course')).filter(c => !c.deleted).map(c => c.id).sort()).toEqual(['c1', 'c3']); expect((await b.db.get('ink', 'w:f/1:0'))!.strokes.length).toBe(200)
    await a.s.deleteCourse('c1'); await a.sync()
    const { used } = await (await import('../src/lib/backend')).backend.limits(); expect(used).toEqual({ courses: 1, bytes: 3 })
  }, 60_000)
  it('a large batch of Chinese text goes through (H6)', async () => {
    const a = await device(); await a.db.put('course', course('c1'))
    await a.db.put('chat', ...Array.from({ length: 30 }, (_, i) => ({ id: `m${i}`, courseId: 'c1', at: 1, messages: [{ id: 'x', role: 'ai' as const, text: '漢'.repeat(60_000), at: 1 }] })))
    expect((await a.sync()).state).toBe('idle'); const b = await device(); await b.sync(); expect((await b.db.list('chat')).length).toBe(30)
  }, 60_000)
  it('two devices write on one page offline and both keep everything, erased strokes stay erased', async () => {
    const a = await device(); await a.db.put('course', course('c1')); await a.db.put('ink', page('w:f/1:0', 'c1', [stroke('old')])); await a.sync(); const b = await device(); await b.sync()
    await a.db.update('ink', 'w:f/1:0', i => ({ ...i!, strokes: [stroke('a')], removed: ['old'] })); await b.db.update('ink', 'w:f/1:0', i => ({ ...i!, strokes: [...i!.strokes, stroke('b')] }))
    await a.sync(); await b.sync(); await a.sync()
    for (const d of [a, b]) expect((await d.db.get('ink', 'w:f/1:0'))!.strokes.map(s => s.id).sort()).toEqual(['a', 'b'])
  }, 60_000)
})
