import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'

const G = globalThis as any
G.window ??= G
const store = new Map<string, string>()
G.localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v), removeItem: (k: string) => void store.delete(k) }
const server = vi.hoisted(() => ({ bundle: undefined as unknown, pull: async (): Promise<unknown[]> => [] }))
vi.mock('../src/lib/pdf', () => ({ pdfOf: vi.fn(), loadPdf: vi.fn() }))
vi.mock('../src/lib/backend', () => { class ApiError extends Error {} return { ApiError, backend: { signedIn: () => true, getShare: async () => server.bundle, pull: () => server.pull() } } })

const db = await import('../src/lib/db'), { importShare } = await import('../src/lib/share'), { restoreBackup } = await import('../src/lib/backup'), sync = await import('../src/lib/sync')
const { merge } = await import('../src/lib/merge'), { cards } = await import('../src/lib/anki')

const course = (title: string, more = {}) => ({ id: 'c', title, lang: 'en' as const, moodleKey: null, createdAt: 1, importedAt: 1, ...more })
const file = (name: string) => ({ id: 'f', courseId: 'c', path: 'a.pdf', name, folder: '', order: 0, sha: 's', size: 1, mime: 'application/pdf', category: 'exercise' as const, forId: null, markers: [], bands: [] })
const stroke = (id: string) => ({ id, t: 'pen' as const, c: '#000', w: 4, p: [1, 2, 50] })
const rows = (...list: [string, object][]) => list.map(([kind, data]) => ({ kind, id: (data as { id: string }).id, courseId: 'c', data }))

describe('what comes from outside never replaces what is here', () => {
  it('a shared course of the same id', async () => {
    db.openAccount('share' + Math.random())
    await db.put('course', course('Mine')); await db.put('file', file('mine.pdf'))
    server.bundle = { v: 1, rows: rows(['course', course('Theirs')], ['file', file('theirs.pdf')], ['term', { id: 't', courseId: 'c' }]), files: [] }
    await importShare('k')
    expect((await db.get('course', 'c'))!.title).toBe('Mine'); expect((await db.get('file', 'f'))!.name).toBe('mine.pdf'); expect(await db.get('term', 't')).toBeTruthy()
  })
  it('a backup keeps newer handwriting and brings a deleted course back', async () => {
    db.openAccount('backup' + Math.random())
    await db.put('course', course('C', { deleted: true })); await db.put('ink', { id: 'w', courseId: 'c', strokes: [stroke('new')], removed: ['gone'] })
    await restoreBackup({ version: 1, made: '', files: [], rows: rows(['course', course('Old')], ['ink', { id: 'w', courseId: 'c', strokes: [stroke('old'), stroke('gone')], removed: [] }]) as never })
    expect(await db.get('course', 'c')).toMatchObject({ title: 'C', deleted: false })
    expect((await db.get('ink', 'w'))!.strokes.map(s => s.id).sort()).toEqual(['new', 'old'])
  })
})

it('the later answer to a review card wins', () => {
  expect(merge('review', { at: 1 }, { at: 2 })).toEqual({ data: { at: 2 }, dirty: false })
  expect(merge('review', { at: 3 }, { at: 2 })).toEqual({ data: { at: 3 }, dirty: true })
})

it('a tab in a card does not split its columns', () => {
  expect(cards([{ cards: [{ q: 'a\tb', a: 'c' }] } as never], [])).toEqual(['a b\tc\takademiq'])
})

it('signing out during a sync leaves sync off', async () => {
  let fail!: (e: Error) => void
  server.pull = () => new Promise((_, no) => { fail = no })
  db.openAccount('out'); sync.startSync('out')
  const run = sync.syncNow()
  await vi.waitFor(() => expect(fail).toBeTypeOf('function'))
  sync.startSync(null); fail(new TypeError('offline')); await run
  expect(sync.syncState().state).toBe('off')
})

it('two changes of a device note do not overwrite each other', async () => {
  db.openAccount('meta' + Math.random())
  await Promise.all(['a', 'b'].map(x => db.changeMeta<string[]>('free', old => [...(old ?? []), x])))
  expect(await db.meta('free')).toEqual(['a', 'b'])
})
