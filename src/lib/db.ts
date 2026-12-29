import { openDB, type IDBPDatabase, type IDBPObjectStore } from 'idb'
import { merge as join } from './merge'
import type { Kind, Kinds } from './types'

export interface Row<K extends Kind = Kind> {
  key: string
  kind: K
  id: string
  courseId: string
  data: Kinds[K]
  /** Last version seen on the server; 0 if it was never there. */
  rev: number
  dirty: 0 | 1
  /** Courses and files: what the server had when this device began to change it. Only here, never sent. Missing in rows from older versions. */
  was?: Kinds[K]
}
/** Keeps `was` for a row that is about to change. */
const before = (kind: Kind, old: Row | undefined) => { const was = kind !== 'course' && kind !== 'file' ? undefined : old?.dirty ? old.was : old?.data; return was ? { was } : {} }

/** The way to the database of one account. `db` is empty while there is no connection: the next read or write then opens one. */
interface Link { account: string; db: Promise<IDBPDatabase> | null; users: number }
let current: Link | null = null
const listeners = new Set<(kind: Kind | 'blobs', id: string) => void>()

/** Never raise the version while old versions of the app are in use: they can only work with these three stores. */
const VERSION = 1
function upgrade(db: IDBPDatabase) {
  const r = db.createObjectStore('records', { keyPath: 'key' })
  r.createIndex('kind', 'kind')
  r.createIndex('course', ['kind', 'courseId'])
  r.createIndex('dirty', 'dirty')
  db.createObjectStore('blobs')
  db.createObjectStore('meta')
}
function connect(c: Link): Promise<IDBPDatabase> {
  if (c.db) return c.db
  const lost = () => { if (c.db === p) c.db = null }
  const on = {
    upgrade, terminated: lost,
    // A newer version in another window wants to change the database. It waits until this window lets go.
    blocking(_now: number, next: number | null, e: IDBVersionChangeEvent) { (e.target as IDBDatabase).close(); lost(); if (next !== null) fault('newer', NEWER) },
  }
  const name = `akademiq-${c.account}`
  const p: Promise<IDBPDatabase> = openDB(name, VERSION, on).then(d => { fault('newer', null); return d }, async e => {
    if (e?.name !== 'VersionError') throw e
    // A newer version changed the database while this window was open. What is written here still has to be saved.
    const d = await openDB(name, undefined, on)
    fault('newer', NEWER)
    return d
  })
  // A failed opening is forgotten, so that the next call tries again.
  p.catch(lost)
  return (c.db = p)
}
function drop(c: Link, link = c.db) { if (c.db === link) c.db = null; void link?.then(d => d.close(), () => {}) }

/** What a closed connection looks like: closed by the browser, or lost in the middle of the work (Safari, after a time in the background). */
const LOST = /^(InvalidStateError|UnknownError|AbortError)$/
/** Runs with a working connection. If it was lost, everything is done once more with a new one: a transaction either happened as a whole or not at all. */
async function run<T>(job: (d: IDBPDatabase) => Promise<T>, c = here()): Promise<T> {
  c.users++
  try {
    for (let again = false; ; again = true) {
      const link = connect(c)
      try { return await job(await link) } catch (e) { if (again || !LOST.test((e as Error)?.name)) throw e; drop(c, link) }
    }
  } finally { if (!--c.users && c !== current) drop(c) }
}
type Store = IDBPObjectStore<unknown, ['records'], 'records', 'readwrite'>
/** One step that changes records: all of it, or nothing. */
async function write(job: (store: Store) => Promise<void>, c = here(), quiet = false) {
  try {
    await run(async d => {
      const tx = d.transaction('records', 'readwrite')
      tx.done.catch(() => {})
      try { await job(tx.store) } catch (e) { try { tx.abort() } catch { /* already over */ } throw e }
      await tx.done
    }, c)
    if (!quiet) fault('write', null)
  } catch (e) { if (!quiet) fault('write', why(e)); throw e }
}

export function openAccount(account: string) {
  if (current?.account === account) return
  const old = current
  current = { account, db: null, users: 0 }
  // What is still running finishes in its own account.
  if (old && !old.users) drop(old)
  emit('course', '*')
}
export const account = () => current?.account ?? ''
const here = () => { if (!current) throw new Error('No account open'); return current }
/** Gives up a connection that does not answer. */
export function forget(account: string) { if (current?.account === account) drop(current) }

// What goes wrong ---------------------------------------------------------

const NEWER = 'A newer version of akademiq is open in another window. Reload to use it here too.'
/** Says in plain words why something could not be saved or read. */
export function why(e: unknown): string {
  const name = (e as Error)?.name
  if (name === 'QuotaExceededError') return 'This device has no space left for akademiq. Free some space, then try again.'
  if (name === 'VersionError' || name === 'NotFoundError') return 'The storage on this device does not fit this version of akademiq. Load the app again.'
  if (name === 'SecurityError') return 'The browser does not let akademiq store anything. Check if it blocks website data or runs in private mode.'
  if (e instanceof DOMException) return 'The storage of the browser does not answer. Loading the app again usually helps.'
  return 'A part of this page could not be loaded. Loading the app again usually helps.'
}
const faults = new Map<unknown, string>()
const watchers = new Set<() => void>()
/** Notes a problem, or that it is over. The first one is shown to the person. */
export function fault(who: unknown, text: string | null) {
  if ((faults.get(who) ?? null) === text) return
  if (text === null) faults.delete(who); else faults.set(who, text)
  for (const w of [...watchers]) w()
}
export const trouble = (): string => faults.values().next().value ?? ''
export const onTrouble = (f: () => void) => { watchers.add(f); return () => { watchers.delete(f) } }

export function onChange(fn: (kind: Kind | 'blobs', id: string) => void) { listeners.add(fn); return () => { listeners.delete(fn) } }
function emit(kind: Kind | 'blobs', id: string) { for (const l of [...listeners]) l(kind, id) }

const key = (kind: Kind, id: string) => `${kind}:${id}`

export async function get<K extends Kind>(kind: K, id: string): Promise<Kinds[K] | undefined> {
  const d = (await run(d => d.get('records', key(kind, id))))?.data
  return d?.gone ? undefined : d
}
export async function list<K extends Kind>(kind: K, courseId?: string): Promise<Kinds[K][]> {
  return live<K>(await run(d => courseId === undefined ? d.getAllFromIndex('records', 'kind', kind) : d.getAllFromIndex('records', 'course', [kind, courseId])))
}
/** Only the records whose id begins like this, without reading any others. */
export async function range<K extends Kind>(kind: K, idPrefix: string): Promise<Kinds[K][]> {
  const from = key(kind, idPrefix)
  return live<K>(await run(d => d.getAll('records', IDBKeyRange.bound(from, from + '\uffff'))))
}
const live = <K extends Kind>(rows: Row<K>[]) => rows.map(r => r.data).filter(d => !(d as { gone?: boolean }).gone)
/** Also those that were emptied: their content is still in the record. */
export async function listAll<K extends Kind>(kind: K, courseId: string): Promise<(Kinds[K] & { gone?: boolean })[]> { return (await run(d => d.getAllFromIndex('records', 'course', [kind, courseId]))).map(r => r.data) }
export async function put<K extends Kind>(kind: K, ...items: Kinds[K][]) {
  await write(async store => {
    for (const data of items) {
      const k = key(kind, data.id)
      const old = await store.get(k)
      await store.put({ key: k, kind, id: data.id, courseId: (data as { courseId?: string }).courseId ?? '', data, rev: old?.rev ?? 0, dirty: 1, ...before(kind, old) })
    }
  })
  for (const i of items) emit(kind, i.id)
}
/** Reads and writes in one step, so that two quick changes cannot overwrite each other. */
export async function update<K extends Kind>(kind: K, id: string, change: (old: Kinds[K] | undefined) => Kinds[K]) { await alter(kind, id, change, here(), false) }
/** The same in one certain account, also if another one is open by now. Whoever calls it tells the person if it fails. */
export async function updateIn<K extends Kind>(account: string, kind: K, id: string, change: (old: Kinds[K] | undefined) => Kinds[K]) {
  await alter(kind, id, change, current?.account === account ? current : { account, db: null, users: 0 }, true)
}
async function alter<K extends Kind>(kind: K, id: string, change: (old: Kinds[K] | undefined) => Kinds[K], c: Link, quiet: boolean) {
  await write(async store => {
    const k = key(kind, id)
    const old = await store.get(k)
    const data = change(old?.data)
    await store.put({ key: k, kind, id, courseId: (data as { courseId?: string }).courseId ?? '', data, rev: old?.rev ?? 0, dirty: 1, ...before(kind, old) })
  }, c, quiet)
  if (c.account === current?.account) emit(kind, id)
}

/** Empties a record of generated content. The empty record syncs, so other devices drop it too. */
export async function remove(kind: 'lesson' | 'typeset' | 'plan' | 'aisolution' | 'term' | 'review' | 'translation' | 'steps', id: string) { await update(kind, id, old => ({ ...old!, gone: true }) as never) }

export async function dirtyRows(limit: number): Promise<Row[]> { return run(d => d.getAllFromIndex('records', 'dirty', 1, limit)) }
export async function dirtyCount(): Promise<number> { return run(d => d.countFromIndex('records', 'dirty', 1)) }
/** Everything of this account on this device, for a backup. Also the emptied records. */
export async function allRows(): Promise<Row[]> { return run(d => d.getAll('records')) }

/** Stores what the server sent. `merge` decides if this device has unsent changes of its own. */
export async function applyRemote(rows: { kind: Kind; id: string; rev: number; data: any }[], merge: (kind: Kind, mine: any, theirs: any, was?: any) => { data: any; dirty: boolean }) {
  await write(async store => {
    for (const r of rows) {
      const k = key(r.kind, r.id)
      const old: Row | undefined = await store.get(k)
      if (old && old.rev >= r.rev) continue
      const m = old?.dirty ? merge(r.kind, old.data, r.data, old.was) : { data: r.data, dirty: false }
      await store.put({ key: k, kind: r.kind, id: r.id, courseId: m.data.courseId ?? '', data: m.data, rev: r.rev, dirty: m.dirty ? 1 : 0, ...(m.dirty ? before(r.kind, { data: r.data, dirty: 0 } as Row) : {}) })
    }
  })
  for (const r of rows) emit(r.kind, r.id)
}
/** Marks a sent row as saved, unless it changed again in the meantime. */
export async function markSent(sent: Row, rev: number) {
  await write(async store => {
    const now: Row | undefined = await store.get(sent.key)
    if (now) { const { was: _, ...row } = now, dirty = JSON.stringify(now.data) === JSON.stringify(sent.data) ? 0 : 1; await store.put({ ...row, rev, dirty, ...(dirty ? before(now.kind, { ...sent, dirty: 0 }) : {}) }) }
  })
}

export async function putBlob(sha: string, blob: Blob) { await run(d => d.put('blobs', blob, sha)); emit('blobs', sha) }
export async function getBlob(sha: string): Promise<Blob | undefined> { return run(d => d.get('blobs', sha)) }
export async function dropBlob(sha: string) { await run(d => d.delete('blobs', sha)); emit('blobs', sha) }
export async function blobKeys(): Promise<Set<string>> { return new Set((await run(d => d.getAllKeys('blobs'))) as string[]) }
export async function meta<T>(k: string): Promise<T | undefined> { return run(d => d.get('meta', k)) }
export async function setMeta(k: string, v: unknown) { await run(d => d.put('meta', v, k)) }
/** Reads and writes a note of the device in one step, so that two changes cannot overwrite each other. */
export async function changeMeta<T>(k: string, change: (old: T | undefined) => T) {
  await run(async d => {
    const tx = d.transaction('meta', 'readwrite')
    await tx.store.put(change(await tx.store.get(k)), k)
    await tx.done
  })
}

const signedOut = (): Link => ({ account: 'local', db: null, users: 0 })
/**
 * Moves what was made without an account into the account that is open now. Handwriting, progress and other work are
 * joined. The account keeps its own courses and files. The signed-out copy is cleared only after everything arrived.
 */
export async function adoptLocal(): Promise<number> {
  const to = here(), from = signedOut()
  if (to.account === 'local') return 0
  let courses = 0
  try {
    // Another window may still write without an account. What came in meanwhile moves in the next round.
    for (let round = 0; round < 5; round++) {
      const rows: Row[] = await run(d => d.getAll('records'), from), files = await run(d => d.getAllKeys('blobs'), from)
      if (!round) courses = rows.filter(r => r.kind === 'course' && !(r.data as { deleted?: boolean }).deleted).length
      for (const k of files) {
        const blob: Blob | undefined = await run(d => d.get('blobs', k), from), there: Blob | undefined = await run(d => d.get('blobs', k), to)
        if (blob && there?.size !== blob.size) await run(d => d.put('blobs', blob, k), to)
      }
      const has = new Set((await run(d => d.getAllKeys('blobs'), to)) as string[])
      if (files.some(k => !has.has(k as string))) throw new Error('Files are missing')
      await run(d => arrive(d, rows, has), to)
      // An import that was interrupted goes on in the account.
      for (const r of rows) if (r.kind === 'course') { const k = `import:${r.id}`, job = await run(d => d.get('meta', k), from); if (job && !(await run(d => d.get('meta', k), to))) await run(d => d.put('meta', job, k), to) }
      if (!(await run(d => clear(d, rows, files), from))) break
    }
    fault('move', null)
  } catch (e) { fault('move', `Your courses could not be moved to your account. Nothing was deleted. ${why(e)}`); throw e } finally { emit('course', '*') }
  return courses
}
/**
 * Takes in records from a backup. Nothing that is already here is replaced: what is new is added,
 * handwriting and progress are joined, and a course that was deleted comes back.
 */
export async function bringIn(list: { kind: Kind; data: any }[]) {
  const rows = list.map(({ kind, data }): Row => ({ key: key(kind, data.id), kind, id: data.id, courseId: data.courseId ?? '', data, rev: 0, dirty: 1 }))
  const files = await blobKeys()
  await run(d => arrive(d, rows, files))
  for (const r of rows) emit(r.kind, r.id)
}
async function arrive(d: IDBPDatabase, rows: Row[], files: Set<string>) {
  const tx = d.transaction('records', 'readwrite', { durability: 'strict' })
  tx.done.catch(() => {})
  const get = (k: string): Promise<Row | undefined> => tx.store.get(k)
  // Courses that the account had deleted and that come back now.
  const back = new Set<string>()
  for (const r of rows) if (r.kind === 'course' && !(r.data as { deleted?: boolean }).deleted && ((await get(r.key))?.data as { deleted?: boolean } | undefined)?.deleted) back.add(r.id)
  for (const r of rows) {
    if (r.kind === 'blob') continue
    const there = await get(r.key)
    if (!there) { await tx.store.put({ ...r, rev: 0, dirty: 1 }); continue }
    const mine = there.data as any, local = r.data as any
    let data = mine
    if (r.kind === 'course') { if (back.has(r.id)) data = { ...mine, deleted: false } }
    // Deleting the course also deleted its files. If the account's version can no longer be opened, the one from here is used.
    else if (r.kind === 'file') { if (back.has(r.courseId) && !local.deleted && !files.has(mine.sha) && !((await get(key('blob', mine.sha)))?.data as { parts?: number } | undefined)?.parts) data = local }
    else if (mine.gone || local.gone) data = mine.gone ? local : mine
    else data = join(r.kind, mine, local).data
    if (JSON.stringify(data) !== JSON.stringify(mine)) await tx.store.put({ ...there, courseId: data.courseId ?? '', data, dirty: 1, ...before(r.kind, there) })
  }
  await tx.done
}
/** Clears only what was moved. Returns how much is left because it changed in the meantime. */
async function clear(d: IDBPDatabase, rows: Row[], files: IDBValidKey[]): Promise<number> {
  const tx = d.transaction(['records', 'blobs', 'meta'], 'readwrite')
  tx.done.catch(() => {})
  const records = tx.objectStore('records'), blobs = tx.objectStore('blobs')
  for (const r of rows) if (JSON.stringify(await records.get(r.key)) === JSON.stringify(r)) await records.delete(r.key)
  let left = await records.count()
  // Changed records may still need their files.
  if (!left) { for (const k of files) await blobs.delete(k); left = await blobs.count() }
  if (!left) await tx.objectStore('meta').clear()
  await tx.done
  return left
}
export async function localCourseCount(): Promise<number> {
  if (indexedDB.databases && !(await indexedDB.databases()).some(d => d.name === 'akademiq-local')) return 0
  const rows: Row[] = await run(d => d.getAll('records'), signedOut()), courses = rows.filter(r => r.kind === 'course')
  // Work without its course comes from a window that was still open, signed out, when the course moved.
  return courses.filter(r => !(r.data as { deleted?: boolean }).deleted).length || (rows.some(r => (r.kind === 'ink' || r.kind === 'typed') && !courses.some(c => c.id === r.courseId)) ? 1 : 0)
}
/** How many links of the inbox were saved without an account. */
export async function localLinkCount(): Promise<number> {
  if (indexedDB.databases && !(await indexedDB.databases()).some(d => d.name === 'akademiq-local')) return 0
  const rows: Row<'inbox'>[] = await run(d => d.getAllFromIndex('records', 'kind', 'inbox'), signedOut())
  return rows.filter(r => (r.data.removedAt ?? 0) < r.data.at).length
}
