import * as db from './db'
import { syncSoon } from './sync'
import { allRows, blobKeys, getBlob, putBlob } from './db'
import type { Kind, Kinds } from './types'

/*
 * A backup of everything this device keeps for one account: the records and the files, in one JSON file.
 * It goes back in whole, also without an account. Handwriting, chats and memory are inside, so the file
 * deserves the care of a password sheet.
 */
const VERSION = 1
export interface Backup { version: number; made: string; rows: { kind: string; id: string; courseId: string; data: Kinds[Kind] }[]; files: { sha: string; mime: string; /** The file in base64. */ data: string }[] }

const CH = 0x8000
const base64 = async (blob: Blob) => { const b = new Uint8Array(await blob.arrayBuffer()), out: string[] = []; for (let i = 0; i < b.length; i += CH) out.push(String.fromCharCode(...b.subarray(i, i + CH))); return btoa(out.join('')) }
const unbase64 = async (s: string, mime: string) => new Blob([Uint8Array.from(atob(s), c => c.charCodeAt(0))], { type: mime })
/** The name of the file to save. */
export const backupName = (made: number) => `akademiq backup, ${new Date(made).toISOString().slice(0, 10)}.json`

/** Gathers everything. Big courses take a moment, so the caller says what it is doing. */
export async function makeBackup(): Promise<Backup> {
  const rows = await allRows(), files: Backup['files'] = []
  for (const sha of await blobKeys()) {
    const b = await getBlob(sha)
    if (!b) continue
    const meta = rows.find(x => x.kind === 'file' && (x.data as { sha?: string }).sha === sha)
    files.push({ sha, mime: (meta?.data as { mime?: string } | undefined)?.mime ?? 'application/octet-stream', data: await base64(b) })
  }
  return { version: VERSION, made: new Date().toISOString(), rows: rows.map(r => ({ kind: r.kind, id: r.id, courseId: r.courseId, data: r.data })), files }
}

/** Puts a backup back into the account that is open. What is already there stays as it is, and everything syncs up again. */
export async function restoreBackup(b: Backup): Promise<number> {
  if (b.version !== VERSION || !Array.isArray(b.rows)) throw new Error('unknown')
  // The files first: a course that comes back needs to know which of them are here.
  for (const f of b.files) await putBlob(f.sha, await unbase64(f.data, f.mime))
  const rows = b.rows.filter(r => r.kind !== 'blob' && typeof (r.data as { id?: unknown } | null)?.id === 'string')
  await db.bringIn(rows.map(r => ({ kind: r.kind as Kind, data: r.data })))
  syncSoon()
  return rows.length
}
