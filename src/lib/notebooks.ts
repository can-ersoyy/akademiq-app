import * as db from './db'
import { sha256 } from './importer'
import { emptyNotebook, type Made } from './notebook'
import { isNote } from './notes'
import { newId } from '../pen/ink'
import { syncSoon } from './sync'
import type { FileRec } from './types'

/*
 * Notebooks that a person makes in a course. Like voice notes they are files of the kind "note": they sync and are
 * backed up, but the AI does not write about them. The file itself never changes. What is written in it is in the notebook record, as with the notebooks of the course.
 */
export const isNotebook = (f: FileRec) => f.mime.includes('ipynb')
export const isOwnNotebook = (f: FileRec) => isNote(f) && isNotebook(f)
export const titleOf = (f: FileRec) => f.name.replace(/\.ipynb$/i, '')
/** The topics that an AI wrote it for. None if the person made it. */
export const topicsOf = (f: FileRec): string[] => f.topicIds ?? (f.topicId ? [f.topicId] : [])
export const notebooksOf = (files: FileRec[]) => files.filter(f => isNotebook(f) && !f.deleted && !f.replacedBy).sort((a, b) => a.order - b.order)
/** The title is also the name of the file when it is saved. */
const nameOf = (title: string) => title.replace(/[/\\]+/g, '-').replace(/\s+/g, ' ').trim().slice(0, 120)

const FIRST = 'New notebook', MIME = 'application/x-ipynb+json'
/** Makes a notebook with one empty cell, or with those that an AI wrote for one or more topics. Without a title it gets one that is still free, and so does one of the AI. */
export async function newNotebook(courseId: string, title = '', made?: Made & { topicIds: string[] }): Promise<FileRec> {
  const id = `nb-${newId()}`, blob = new Blob([emptyNotebook(id, made)], { type: MIME }), sha = await sha256(await blob.arrayBuffer())
  const used = new Set(notebooksOf(await db.list('file', courseId)).map(titleOf))
  const first = nameOf(title) || FIRST
  let name = first
  if (made || !nameOf(title)) for (let n = 2; used.has(name); n++) name = `${first} ${n}`
  const rec: FileRec = { id, courseId, path: `notes/${id}.ipynb`, name: `${name}.ipynb`, folder: 'Your notebooks', order: 2e6, sha, size: blob.size, mime: MIME, category: 'note', forId: null, sortedByHand: true, ...(made ? { topicId: made.topicIds[0], ...(made.topicIds.length > 1 ? { topicIds: made.topicIds } : {}) } : {}), markers: [], bands: [] }
  // The file first: a record without its file could not be opened.
  await db.putBlob(sha, blob); await db.put('notebook', { id, courseId, sha, cells: {}, at: Date.now() }); await db.put('file', rec); syncSoon()
  return rec
}
export async function renameNotebook(f: FileRec, title: string) {
  const name = nameOf(title)
  if (!name || !isOwnNotebook(f)) return
  await db.update('file', f.id, x => ({ ...x!, name: `${name}.ipynb` })); syncSoon()
}
/** Deletes a notebook that the person made, on all devices. Those of the course stay. */
export async function deleteNotebook(f: FileRec) {
  if (!isOwnNotebook(f)) return
  const cloud = await db.get('blob', f.sha), shared = (await db.list('file')).some(x => x.id !== f.id && x.sha === f.sha && !x.deleted)
  await db.update('file', f.id, x => ({ ...x!, deleted: true }))
  if (!shared) {
    if (cloud?.parts) await db.changeMeta<string[]>('free', now => [...new Set([...(now ?? []), f.sha])])
    await db.dropBlob(f.sha)
  }
  syncSoon()
}
