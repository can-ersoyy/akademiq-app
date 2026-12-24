import { backend } from './backend'
import * as db from './db'
import { getBlob, putBlob } from './db'
import { openFile, syncSoon } from './sync'
import type { Kind, Kinds } from './types'

/*
 * A course for a friend: everything that belongs to the course itself goes up under a key that cannot be
 * guessed, and comes back the same way. Without handwriting and results — the friend begins at the start.
 */

const KEEP = new Set<Kind>(['course', 'file', 'plan', 'lesson', 'typeset', 'term', 'translation', 'aisolution', 'hint', 'quiz'])
const unbase64 = async (s: string, mime: string) => new Blob([Uint8Array.from(atob(s), c => c.charCodeAt(0))], { type: mime })
const base64 = async (blob: Blob) => { const b = new Uint8Array(await blob.arrayBuffer()), out: string[] = []; for (let i = 0; i < b.length; i += 0x8000) out.push(String.fromCharCode(...b.subarray(i, i + 0x8000))); return btoa(out.join('')) }

export interface Bundle { v: number; rows: { kind: string; id: string; courseId: string; data: Kinds[Kind] }[]; files: { sha: string; mime: string; data: string }[] }

/** Gathers the course and puts it up. Returns the key for the link. */
export async function makeShare(courseId: string): Promise<string> {
  const mine = (r: { kind: string; courseId: string; id: string }) => r.courseId === courseId || (r.kind === 'course' && r.id === courseId)
  const rows = (await db.allRows()).filter(r => mine(r) && KEEP.has(r.kind) && !(r.kind === 'file' && (r.data as { category?: string }).category === 'note'))
  if (!rows.some(r => r.kind === 'course')) throw new Error('nocourse')
  // The questions are part of the course, the results are not.
  rows.forEach((r, i) => { if (r.kind === 'quiz') rows[i] = { ...r, data: { ...r.data, tries: [] } } })
  const files: Bundle['files'] = []
  for (const sha of new Set(rows.filter(r => r.kind === 'file' && !(r.data as { deleted?: boolean }).deleted).map(r => (r.data as { sha?: string }).sha ?? ''))) {
    if (!sha) continue
    // A file that is only in the cloud is loaded first, else the friend gets a course without it.
    const b = await getBlob(sha) ?? await openFile(sha).catch(() => null)
    if (b) files.push({ sha, mime: (rows.find(r => r.kind === 'file' && (r.data as { sha?: string }).sha === sha)?.data as { mime?: string })?.mime ?? 'application/octet-stream', data: await base64(b) })
  }
  return backend.shareCourse({ v: 1, rows, files } satisfies Bundle)
}

/** Takes a shared course in. The course keeps its name and its texts; nothing of the sender's work comes with it. */
export async function importShare(key: string): Promise<string> {
  const b = await backend.getShare(key)
  if (b?.v !== 1 || !Array.isArray(b.rows) || !Array.isArray(b.files)) throw new Error('unknown')
  const course = b.rows.find((r: Bundle['rows'][number]) => r.kind === 'course')
  if (!course || typeof course.id !== 'string') throw new Error('unknown')
  for (const f of b.files) if (typeof f?.sha === 'string' && typeof f.data === 'string') await putBlob(f.sha, await unbase64(f.data, f.mime ?? 'application/octet-stream'))
  // Courses from the same Moodle page have the same ids, so what is already here must never be replaced by the sender's.
  await db.bringIn((b.rows as Bundle['rows']).filter(r => KEEP.has(r.kind as Kind) && typeof (r.data as { id?: unknown } | null)?.id === 'string').map(r => ({ kind: r.kind as Kind, data: r.data })))
  syncSoon()
  return course.id
}
