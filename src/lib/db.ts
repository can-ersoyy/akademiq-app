import { openDB, type IDBPDatabase } from 'idb'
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

let current: { account: string; db: Promise<IDBPDatabase> } | null = null
const listeners = new Set<(kind: Kind | 'blobs', id: string) => void>()

export function openAccount(account: string) {
  if (current?.account === account) return
  current?.db.then(d => d.close())
  current = {
    account,
    db: openDB(`akademiq-${account}`, 1, {
      upgrade(db) {
        const r = db.createObjectStore('records', { keyPath: 'key' })
        r.createIndex('kind', 'kind')
        r.createIndex('course', ['kind', 'courseId'])
        r.createIndex('dirty', 'dirty')
        db.createObjectStore('blobs')
        db.createObjectStore('meta')
      },
    }),
  }
  emit('course', '*')
}
export const account = () => current?.account ?? ''
const db = () => { if (!current) throw new Error('No account open'); return current.db }

export function onChange(fn: (kind: Kind | 'blobs', id: string) => void) { listeners.add(fn); return () => { listeners.delete(fn) } }
function emit(kind: Kind | 'blobs', id: string) { for (const l of [...listeners]) l(kind, id) }

const key = (kind: Kind, id: string) => `${kind}:${id}`

export async function get<K extends Kind>(kind: K, id: string): Promise<Kinds[K] | undefined> {
  const d = (await (await db()).get('records', key(kind, id)))?.data
  return d?.gone ? undefined : d
}
export async function list<K extends Kind>(kind: K, courseId?: string): Promise<Kinds[K][]> {
  const d = await db()
  const rows: Row<K>[] = courseId === undefined ? await d.getAllFromIndex('records', 'kind', kind) : await d.getAllFromIndex('records', 'course', [kind, courseId])
  return rows.map(r => r.data).filter(d => !(d as { gone?: boolean }).gone)
}
export async function put<K extends Kind>(kind: K, ...items: Kinds[K][]) {
  const tx = (await db()).transaction('records', 'readwrite')
  for (const data of items) {
    const k = key(kind, data.id)
    const old = await tx.store.get(k)
    await tx.store.put({ key: k, kind, id: data.id, courseId: (data as { courseId?: string }).courseId ?? '', data, rev: old?.rev ?? 0, dirty: 1, ...before(kind, old) })
  }
  await tx.done
  for (const i of items) emit(kind, i.id)
}
/** Reads and writes in one step, so that two quick changes cannot overwrite each other. */
export async function update<K extends Kind>(kind: K, id: string, change: (old: Kinds[K] | undefined) => Kinds[K]) {
  const tx = (await db()).transaction('records', 'readwrite')
  const k = key(kind, id)
  const old = await tx.store.get(k)
  const data = change(old?.data)
  await tx.store.put({ key: k, kind, id, courseId: (data as { courseId?: string }).courseId ?? '', data, rev: old?.rev ?? 0, dirty: 1, ...before(kind, old) })
  await tx.done
  emit(kind, id)
}

/** Empties a record of generated content. The empty record syncs, so other devices drop it too. */
export async function remove(kind: 'lesson' | 'typeset' | 'plan' | 'aisolution' | 'term', id: string) { await update(kind, id, old => ({ ...old!, gone: true }) as never) }

export async function dirtyRows(limit: number): Promise<Row[]> { return (await db()).getAllFromIndex('records', 'dirty', 1, limit) }
export async function dirtyCount(): Promise<number> { return (await db()).countFromIndex('records', 'dirty', 1) }

/** Stores what the server sent. `merge` decides if this device has unsent changes of its own. */
export async function applyRemote(rows: { kind: Kind; id: string; rev: number; data: any }[], merge: (kind: Kind, mine: any, theirs: any, was?: any) => { data: any; dirty: boolean }) {
  const tx = (await db()).transaction('records', 'readwrite')
  for (const r of rows) {
    const k = key(r.kind, r.id)
    const old: Row | undefined = await tx.store.get(k)
    if (old && old.rev >= r.rev) continue
    const m = old?.dirty ? merge(r.kind, old.data, r.data, old.was) : { data: r.data, dirty: false }
    await tx.store.put({ key: k, kind: r.kind, id: r.id, courseId: m.data.courseId ?? '', data: m.data, rev: r.rev, dirty: m.dirty ? 1 : 0, ...(m.dirty ? before(r.kind, { data: r.data, dirty: 0 } as Row) : {}) })
  }
  await tx.done
  for (const r of rows) emit(r.kind, r.id)
}
/** Marks a sent row as saved, unless it changed again in the meantime. */
export async function markSent(sent: Row, rev: number) {
  const tx = (await db()).transaction('records', 'readwrite')
  const now: Row | undefined = await tx.store.get(sent.key)
  if (now) { const { was: _, ...row } = now, dirty = JSON.stringify(now.data) === JSON.stringify(sent.data) ? 0 : 1; await tx.store.put({ ...row, rev, dirty, ...(dirty ? before(now.kind, { ...sent, dirty: 0 }) : {}) }) }
  await tx.done
}

export async function putBlob(sha: string, blob: Blob) { await (await db()).put('blobs', blob, sha); emit('blobs', sha) }
export async function getBlob(sha: string): Promise<Blob | undefined> { return (await db()).get('blobs', sha) }
export async function dropBlob(sha: string) { await (await db()).delete('blobs', sha); emit('blobs', sha) }
export async function blobKeys(): Promise<Set<string>> { return new Set((await (await db()).getAllKeys('blobs')) as string[]) }
export async function meta<T>(k: string): Promise<T | undefined> { return (await db()).get('meta', k) }
export async function setMeta(k: string, v: unknown) { await (await db()).put('meta', v, k) }

/** Copies courses made without an account into the account that is open now. */
export async function adoptLocal(): Promise<number> {
  const from = await openDB('akademiq-local', 1).catch(() => null)
  if (!from || !from.objectStoreNames.contains('records')) { from?.close(); return 0 }
  const to = await db()
  const rows: Row[] = await from.getAll('records')
  for (const k of await from.getAllKeys('blobs')) await to.put('blobs', await from.get('blobs', k), k)
  const tx = to.transaction('records', 'readwrite')
  for (const r of rows) if (r.kind !== 'blob' && !(await tx.store.get(r.key))) await tx.store.put({ ...r, rev: 0, dirty: 1 })
  await tx.done
  const wipe = from.transaction(['records', 'blobs', 'meta'], 'readwrite')
  await Promise.all([wipe.objectStore('records').clear(), wipe.objectStore('blobs').clear(), wipe.objectStore('meta').clear(), wipe.done])
  from.close()
  emit('course', '*')
  return rows.filter(r => r.kind === 'course' && !(r.data as { deleted?: boolean }).deleted).length
}
export async function localCourseCount(): Promise<number> {
  if (!(await indexedDB.databases?.() ?? []).some(d => d.name === 'akademiq-local')) return 0
  const d = await openDB('akademiq-local', 1)
  const n = d.objectStoreNames.contains('records') ? (await d.getAllFromIndex('records', 'kind', 'course')).filter(r => !r.data.deleted).length : 0
  d.close()
  return n
}
