import { ApiError, backend } from './backend'
import * as db from './db'
import { merge } from './merge'
import type { BlobRec, FileRec } from './types'

export interface SyncState { state: 'off' | 'idle' | 'busy' | 'offline' | 'error'; note: string; at: number; /** The files of the last upload, also after it is done. */ up?: Upload[] }
/** A file on its way to the cloud. */
export interface Upload { sha: string; name: string; course: string; size: number; sent: number; state: 'wait' | 'now' | 'done' | 'failed' }
let state: SyncState = { state: 'off', note: '', at: 0 }
const subs = new Set<() => void>()
export const syncState = () => state
export const onSync = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
function set(s: Partial<SyncState>) { state = { ...state, ...s }; subs.forEach(f => f()) }

const PROBLEMS: Record<string, string> = {
  full: 'Your storage is full. New files stay on this device; handwriting still syncs.',
  nofiles: 'File storage is not switched on yet. Handwriting syncs, course files stay on this device.',
}
/** Room for the records of one request, in bytes. The server takes 1.9 MB. */
const BATCH = 900_000
const HOUR = 3_600_000
/** A record that the server does not take. It waits here while everything else goes on, also after a restart. */
interface Held { why: 'courses' | 'size' | 'request'; /** What it was then: its size, or a sum over its text. */ was: number; at: number }
/** Files above this stay on the device that imported them. */
const MAX_FILE = 200 * 1024 * 1024
let uid: string | null = null
let running = false
let again = false
let timer = 0

export function startSync(user: string | null) {
  uid = user
  set({ state: user ? 'idle' : 'off', note: '', up: undefined })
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
    const held = new Map(Object.entries((await db.meta<Record<string, Held>>('refused')) ?? {}))
    await pull(me, held)
    let left = await push(me, held)
    const files = await uploadFiles(me, held)
    left = await push(me, held)
    await freeFiles(me)
    const notes = [...await tell(left, held), ...files]
    // Signed out or changed while this ran: what the screen says now belongs to the new state.
    if (uid !== me) return
    set(notes.length ? { state: 'error', note: [...notes, ...(files.length ? [] : ['Everything else is synced.'])].join(' '), at: Date.now() } : { state: 'idle', note: '', at: Date.now() })
  } catch (e) {
    if (uid !== me) return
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

async function pull(me: string, held: Map<string, Held>) {
  for (;;) {
    same(me)
    const since = (await db.meta<number>('cursor')) ?? 0
    const rows = await backend.pull(since)
    if (!rows.length) return
    same(me)
    await db.applyRemote(rows, merge)
    if (rows.some(r => r.kind === 'course' && r.data?.deleted)) roomAgain(held)
    await db.setMeta('cursor', Math.max(...rows.map(r => r.rev)))
  }
}

const sizeOf = (r: db.Row) => new TextEncoder().encode(JSON.stringify({ kind: r.kind, id: r.id, base: r.rev, data: r.data })).length
const sumOf = (r: db.Row) => { const s = JSON.stringify(r.data); let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return h }
/** True while sending a refused record again would only be refused again. */
function waits(r: db.Row, h: Held | undefined): boolean {
  if (!h) return false
  // A deletion always fits. The limits of an account can be raised at any time.
  if (h.why === 'courses') return !(r.data as { deleted?: boolean }).deleted && Date.now() - h.at < HOUR
  return Date.now() - h.at < 24 * HOUR && (h.why === 'size' ? sizeOf(r) >= h.was : sumOf(r) === h.was)
}
/** A deleted course makes room, so the ones that did not fit may try again. */
function roomAgain(held: Map<string, Held>) { for (const [k, h] of held) if (h.why === 'courses') held.delete(k) }

/** Sends everything that is new. What the server refuses is held back and returned, the rest goes on. */
async function push(me: string, held: Map<string, Held>): Promise<db.Row[]> {
  const conflicts = new Map<string, number>()
  let left: db.Row[] = []
  for (let round = 0; round < 2000; round++) {
    same(me)
    const all = await db.dirtyRows(60 + held.size + conflicts.size)
    left = all.filter(r => waits(r, held.get(r.key)) || (conflicts.get(r.key) ?? 0) > 3)
    const rows = all.filter(r => !left.includes(r))
    if (!rows.length) break
    const batch: db.Row[] = []
    let size = 0
    for (const r of rows.slice(0, 60)) { const n = sizeOf(r); if (batch.length && size + n > BATCH) break; batch.push(r); size += n }
    await send(me, batch, held, conflicts)
  }
  for (const k of [...held.keys()]) if (!left.some(r => r.key === k)) held.delete(k)
  await db.setMeta('refused', Object.fromEntries(held))
  return left
}
async function send(me: string, batch: db.Row[], held: Map<string, Held>, seen: Map<string, number>): Promise<void> {
  let res: Awaited<ReturnType<typeof backend.push>>
  try { res = await backend.push(batch.map(r => ({ kind: r.kind, id: r.id, base: r.rev, data: r.data }))) } catch (e) {
    const why = !(e instanceof ApiError) ? '' : e.status === 413 ? 'size' : e.message
    if (why !== 'courses' && why !== 'size' && why !== 'request') throw e
    same(me)
    // Halves until the one that does not fit stands alone.
    if (batch.length > 1) { const half = batch.length >> 1; await send(me, batch.slice(0, half), held, seen); await send(me, batch.slice(half), held, seen); return }
    held.set(batch[0].key, { why, was: why === 'size' ? sizeOf(batch[0]) : sumOf(batch[0]), at: Date.now() })
    return
  }
  same(me)
  const conflicts = res.filter(r => r.conflict)
  for (const r of res) if (!r.conflict) { const sent = batch.find(b => b.kind === r.kind && b.id === r.id); if (sent) await db.markSent(sent, r.rev) }
  if (conflicts.length) await db.applyRemote(conflicts.map(c => ({ kind: c.kind, id: c.id, rev: c.rev, data: c.data })), merge)
  // A server that was set back to an earlier day answers with the same conflict every time.
  for (const c of conflicts) seen.set(`${c.kind}:${c.id}`, (seen.get(`${c.kind}:${c.id}`) ?? 0) + 1)
  if (batch.some(b => b.kind === 'course' && (b.data as { deleted?: boolean }).deleted)) roomAgain(held)
}

const plain = (f?: FileRec) => (f?.name ?? '').replace(/\.[a-z0-9]{1,5}$/i, '').replace(/_+/g, ' ').trim()
const THINGS: Record<string, string> = { file: 'The entry of a file', plan: 'The table of contents', lesson: 'The text of a topic', typeset: 'The text of a problem', aisolution: 'A solution written by AI', translation: 'A translation', chat: 'A conversation with aka', attempt: 'An exam', typed: 'A typed answer', check: 'A check', hint: 'A hint', inbox: 'A link in your inbox', crop: 'The changed figures' }
/** What a record is, in the words of the person who made it. */
async function nameOf(r: db.Row): Promise<string> {
  const title = r.courseId && (await db.get('course', r.courseId))?.title, end = title ? ` in “${title}”` : ''
  if (r.kind !== 'ink') return (THINGS[r.kind] ?? 'A record') + end
  const at = r.id.lastIndexOf(':'), n = Number(r.id.slice(at + 1)), key = r.id.slice(2, at)
  if (r.id.startsWith('w:')) {
    const f = await db.get('file', key.slice(0, key.indexOf('/'))), m = f?.markers.find(m => `${f.id}/${m.id}` === key)
    return `Page ${n + 1} of your work on ${m ? `problem “${`${m.label} ${m.title}`.trim()}” of ` : ''}“${plain(f) || 'a sheet'}”${end}`
  }
  if (r.id.startsWith('s:')) return `Your scratchpad${end}`
  if (r.id.startsWith('p:')) return `Your writing on page ${n} of “${plain((await db.list('file', r.courseId)).find(f => key.endsWith(f.sha))) || 'a file'}”${end}`
  return `A page that you wrote in the exam “${plain((await db.get('attempt', r.id.split(':')[1]))?.file) || 'on the clock'}”${end}`
}
/** Says in plain words what is only on this device, and what helps. */
async function tell(left: db.Row[], held: Map<string, Held>): Promise<string[]> {
  const out: string[] = []
  for (const r of left) {
    const why = held.get(r.key)?.why
    if (out.length === 3) { out.push(`The same is true for ${left.length - 3} more.`); break }
    if (why === 'courses') out.push(`“${(r.data as { title?: string }).title}” stays on this device only, because your account has no room for another course. Delete a course that you no longer need, and it syncs by itself.`)
    else if (why === 'size') out.push(`${await nameOf(r)} is too ${r.kind === 'ink' ? 'full' : 'large'} to sync and stays on this device only.${r.kind === 'ink' ? ' Go on writing on a new page. If you erase a part of it, it syncs again.' : ''}`)
    else if (why === 'request') out.push(`The server does not accept this, so it stays on this device only: ${await nameOf(r)}.`)
    else out.push(`${await nameOf(r)} could not be joined with the version on the server yet. It is safe on this device.`)
  }
  return out
}

async function wanted() {
  const live = new Set((await db.list('course')).filter(c => !c.deleted).map(c => c.id))
  return (await db.list('file')).filter(f => !f.deleted && live.has(f.courseId))
}

/** After the storage was full, the same files are not sent again every minute. */
let full: { me: string; until: number } | null = null
/** Uploads what is not in the cloud yet. Returns what the person should know about files that stay here. */
async function uploadFiles(me: string, held: Map<string, Held>): Promise<string[]> {
  const up = new Set((await db.list('blob')).filter(b => b.parts > 0).map(b => b.id))
  const have = await db.blobKeys()
  // A course that does not fit into the account must not take the storage of the others.
  const todo = [...new Map((await wanted()).filter(f => !up.has(f.sha) && have.has(f.sha) && f.size <= MAX_FILE && !held.has(`course:${f.courseId}`)).map(f => [f.sha, f])).values()].sort((a, b) => a.size - b.size)
  const titles = async (files: FileRec[]) => { const ids = new Set(files.map(f => f.courseId)); return (await db.list('course')).filter(c => ids.has(c.id)).map(c => `“${c.title}”`).join(', ') }
  const isFull = async (at: number) => [`${PROBLEMS.full} Not in the cloud yet: ${todo.length - at} ${todo.length - at === 1 ? 'file' : 'files'} of ${await titles(todo.slice(at))}.`]
  if (todo.length && full?.me === me && Date.now() < full.until) return isFull(0)
  full = null
  const failed: FileRec[] = []
  if (todo.length) { const names = new Map((await db.list('course')).map(c => [c.id, c.title])); set({ up: todo.map(f => ({ sha: f.sha, name: f.name, course: names.get(f.courseId) ?? '', size: f.size, sent: 0, state: 'wait' })) }) }
  const mark = (sha: string, u: Partial<Upload>) => { if (uid === me) set({ up: state.up?.map(x => (x.sha === sha ? { ...x, ...u } : x)) }) }
  let i = 0
  for (const f of todo) {
    same(me)
    set({ state: 'busy', note: `Uploading ${++i} of ${todo.length} files` })
    mark(f.sha, { state: 'now' })
    const blob = await db.getBlob(f.sha)
    if (!blob) { mark(f.sha, { state: 'failed' }); continue }
    let parts: number, told = 0
    try { parts = await backend.upload(f.sha, blob, sent => { if (Date.now() - told > 200) { told = Date.now(); mark(f.sha, { sent }) } }) } catch (e) {
      mark(f.sha, { state: 'failed', sent: 0 })
      if (!(e instanceof ApiError) || e.message === 'signin') throw e
      if (e.message === 'nofiles') return [PROBLEMS.nofiles]
      // The files are sorted by size, so the ones after it do not fit either.
      if (e.message === 'full') { full = { me, until: Date.now() + 10 * 60_000 }; return isFull(i - 1) }
      failed.push(f)
      if (failed.length > 2) break
      continue
    }
    same(me)
    await db.put('blob', { id: f.sha, size: blob.size, parts, mime: f.mime })
    mark(f.sha, { state: 'done', sent: f.size })
  }
  return failed.length ? [`The server could not take ${failed.map(f => `“${plain(f)}”`).join(', ')} of ${await titles(failed)}. They are safe on this device, and the next sync tries again.`] : []
}

/** Frees the cloud storage of deleted courses. The list stays until it is done, so deleting also works without internet. */
async function freeFiles(me: string) {
  const list = (await db.meta<string[]>('free')) ?? []
  if (!list.length) return
  const used = new Set((await wanted()).map(f => f.sha))
  for (const sha of list) {
    same(me)
    const b = await db.get('blob', sha)
    // Added again in the meantime, or already gone.
    if (!used.has(sha) && b?.parts) { await backend.removeFile(sha); same(me); await db.put('blob', { ...b, parts: 0 }) }
    // Read anew: a course that was deleted meanwhile added its files to the list.
    await db.changeMeta<string[]>('free', now => (now ?? []).filter(s => s !== sha))
  }
  full = null
  syncSoon(300)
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

/** Saves every file of a course on this device. Videos are watched at the university, so they are left out. */
export async function keepOffline(courseId: string, step: (done: number, all: number) => void) {
  const have = await db.blobKeys()
  const todo = [...new Set((await db.list('file', courseId)).filter(f => !f.deleted && f.mime !== 'text/x-practice' && !f.mime.startsWith('video/') && !have.has(f.sha)).map(f => f.sha))]
  let n = 0
  step(0, todo.length)
  for (const sha of todo) { await openFile(sha); step(++n, todo.length) }
}

/** Deletes a course here. Its files in the cloud that no other course uses go with the next sync. */
export async function deleteCourse(courseId: string) {
  const files = await db.list('file', courseId)
  const others = new Set((await wanted()).filter(f => f.courseId !== courseId).map(f => f.sha))
  const gone = [...new Set(files.map(f => f.sha))].filter(s => !others.has(s))
  const cloud: BlobRec[] = []
  for (const s of gone) { const b = await db.get('blob', s); if (b?.parts) cloud.push(b) }
  if (cloud.length) await db.changeMeta<string[]>('free', now => [...new Set([...(now ?? []), ...cloud.map(b => b.id)])])
  await db.update('course', courseId, c => ({ ...c!, deleted: true }))
  for (const s of gone) await db.dropBlob(s)
  syncSoon(100)
}
