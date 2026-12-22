import { ApiError, backend } from './backend'
import * as db from './db'
import { merge } from './merge'
import type { BlobRec } from './types'

export interface SyncState { state: 'off' | 'idle' | 'busy' | 'offline' | 'error'; note: string; at: number }
let state: SyncState = { state: 'off', note: '', at: 0 }
const subs = new Set<() => void>()
export const syncState = () => state
export const onSync = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
function set(s: Partial<SyncState>) { state = { ...state, ...s }; subs.forEach(f => f()) }

const PROBLEMS: Record<string, string> = {
  full: 'Your storage is full. New files stay on this device; handwriting still syncs.',
  courses: 'Your account has more courses on this device than it may hold. Delete one to continue syncing.',
  nofiles: 'File storage is not switched on yet. Handwriting syncs, course files stay on this device.',
}
/** Files above this stay on the device that imported them. */
const MAX_FILE = 200 * 1024 * 1024
let uid: string | null = null
let running = false
let again = false
let timer = 0

export function startSync(user: string | null) {
  uid = user
  set({ state: user ? 'idle' : 'off', note: '' })
  if (user) syncSoon(50)
}
export function syncSoon(ms = 2500) { clearTimeout(timer); if (uid) timer = window.setTimeout(() => void syncNow(), ms) }

export async function syncNow() {
  if (!uid) return
  if (running) { again = true; return }
  running = true
  const me = uid
  if (state.state !== 'offline') set({ state: 'busy', note: 'Syncing' })
  try {
    await pull(me)
    await push(me)
    await uploadFiles(me)
    await push(me)
    set({ state: 'idle', note: '', at: Date.now() })
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e)
    if (!(e instanceof ApiError)) { set({ state: 'offline', note: '' }); syncSoon(12_000) }
    else if (text === 'signin') set({ state: 'off', note: '' })
    else set({ state: 'error', note: PROBLEMS[text] ?? 'The server had a problem. Your work is safe on this device and syncs later.' })
  } finally {
    running = false
    if (again) { again = false; syncSoon(300) }
  }
}

const same = (me: string) => { if (uid !== me || db.account() !== me) throw new Error('Account changed') }

async function pull(me: string) {
  for (;;) {
    same(me)
    const since = (await db.meta<number>('cursor')) ?? 0
    const rows = await backend.pull(since)
    if (!rows.length) return
    same(me)
    await db.applyRemote(rows, merge)
    await db.setMeta('cursor', Math.max(...rows.map(r => r.rev)))
  }
}

async function push(me: string) {
  for (let round = 0; round < 2000; round++) {
    same(me)
    const rows = await db.dirtyRows(60)
    if (!rows.length) return
    const batch: typeof rows = []
    let size = 0
    for (const r of rows) { const n = JSON.stringify(r.data).length; if (batch.length && size + n > 900_000) break; batch.push(r); size += n }
    const res = await backend.push(batch.map(r => ({ kind: r.kind, id: r.id, base: r.rev, data: r.data })))
    same(me)
    const conflicts = res.filter(r => r.conflict)
    for (const r of res) if (!r.conflict) { const sent = batch.find(b => b.kind === r.kind && b.id === r.id); if (sent) await db.markSent(sent, r.rev) }
    if (conflicts.length) await db.applyRemote(conflicts.map(c => ({ kind: c.kind, id: c.id, rev: c.rev, data: c.data })), merge)
  }
}

async function wanted() {
  const live = new Set((await db.list('course')).filter(c => !c.deleted).map(c => c.id))
  return (await db.list('file')).filter(f => !f.deleted && live.has(f.courseId))
}

async function uploadFiles(me: string) {
  const up = new Set((await db.list('blob')).filter(b => b.parts > 0).map(b => b.id))
  const have = await db.blobKeys()
  const todo = [...new Map((await wanted()).filter(f => !up.has(f.sha) && have.has(f.sha) && f.size <= MAX_FILE).map(f => [f.sha, f])).values()].sort((a, b) => a.size - b.size)
  let i = 0
  for (const f of todo) {
    same(me)
    set({ state: 'busy', note: `Uploading ${++i} of ${todo.length} files` })
    const blob = await db.getBlob(f.sha)
    if (!blob) continue
    const parts = await backend.upload(f.sha, blob)
    same(me)
    await db.put('blob', { id: f.sha, size: blob.size, parts, mime: f.mime })
  }
}

const loading = new Map<string, Promise<Blob>>()
/** Opens a course file: from this device, or from the cloud the first time. */
export async function openFile(sha: string): Promise<Blob> {
  const here = await db.getBlob(sha)
  if (here) return here
  if (!loading.has(sha)) loading.set(sha, (async () => {
    const rec = await db.get('blob', sha)
    if (!uid || !rec?.parts) throw new Error('This file is not on this device yet. Open the course on the device that imported it and let it finish syncing.')
    const blob = await backend.download(sha, rec.parts, rec.mime).catch(e => { throw new Error(e instanceof ApiError ? 'This file could not be loaded from the cloud. Try again in a moment.' : 'This file is not saved on this device. Connect to the internet once to open it.') })
    await db.putBlob(sha, blob)
    return blob
  })().finally(() => loading.delete(sha)))
  return loading.get(sha)!
}

/** Saves every file of a course on this device. */
export async function keepOffline(courseId: string, step: (done: number, all: number) => void) {
  const have = await db.blobKeys()
  const todo = [...new Set((await db.list('file', courseId)).filter(f => !f.deleted && f.mime !== 'text/x-practice' && !have.has(f.sha)).map(f => f.sha))]
  let n = 0
  step(0, todo.length)
  for (const sha of todo) { await openFile(sha); step(++n, todo.length) }
}

/** Deletes a course here and, when signed in, its files in the cloud that no other course uses. */
export async function deleteCourse(courseId: string) {
  const files = await db.list('file', courseId)
  const others = new Set((await wanted()).filter(f => f.courseId !== courseId).map(f => f.sha))
  await db.update('course', courseId, c => ({ ...c!, deleted: true }))
  const gone = [...new Set(files.map(f => f.sha))].filter(s => !others.has(s))
  const cloud: BlobRec[] = []
  for (const s of gone) { const b = await db.get('blob', s); if (b?.parts) cloud.push(b) }
  if (uid && navigator.onLine && cloud.length) {
    for (const b of cloud) await backend.removeFile(b.id)
    await db.put('blob', ...cloud.map(b => ({ ...b, parts: 0 })))
  }
  for (const s of gone) await db.dropBlob(s)
  syncSoon(100)
}
