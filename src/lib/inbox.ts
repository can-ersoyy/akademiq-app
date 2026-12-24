import { backend } from './backend'
import * as db from './db'
import { shortId } from './importer'
import { address, readLink } from './links'
import { syncSoon } from './sync'
import type { InboxRec } from './types'
import { watchAt } from './video'
import { readSite } from './web'

/*
 * Links that were put aside for later: videos, papers and websites. They belong to no course and no AI sees them until
 * the person picks some for a course. The id comes from what the link leads to, so the same source is there only once,
 * also if two devices save it at the same time.
 */
export type Source = Pick<InboxRec, 'id' | 'url' | 'kind'>

/** Parts of an address that only say where a click came from. */
const TRACK = /^(?:utm_\w+|fbclid|gclid|mc_[ce]id)$/i
/** What an address leads to, in one form for all ways to write it. null: it is no address. */
export async function sourceOf(s: string): Promise<Source | null> {
  const l = readLink(s)
  if (l?.kind === 'youtube') return { id: `youtube:${l.id}`, url: watchAt(l.id), kind: 'youtube' }
  // Versions of a paper are the same paper.
  if (l) return { id: `arxiv:${l.id.replace(/v\d+$/i, '').toLowerCase()}`, url: `https://arxiv.org/abs/${l.id}`, kind: 'arxiv' }
  const full = address(s)
  if (!full) return null
  const u = new URL(full)
  for (const k of [...u.searchParams.keys()]) if (TRACK.test(k)) u.searchParams.delete(k)
  // Some sites keep their page behind the #, in others it is only a place on the page.
  if (!/^#[!/]/.test(u.hash)) u.hash = ''
  return { id: `web:${await shortId(`${u.host.replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '')}${u.search}${u.hash}`)}`, url: u.href, kind: 'web' }
}

/** The title without what the browser adds. Empty if it only repeats the address, as the tab of a PDF does. */
export function plainTitle(s: string): string {
  const t = s.replace(/\s+/g, ' ').trim().replace(/^\(\d+\+?\) /, '').replace(/ - YouTube$/, '').replace(/^\[[\w./-]+\] (?=\S)/, '').slice(0, 300).trim()
  return !t || /^(?:youtube|https?:\/\/\S*|(?:www\.)?arxiv\.org\/\S*)$/i.test(t) || readLink(t.replace(/\.pdf$/i, '')) ? '' : t
}
export const titleOf = (r: Pick<InboxRec, 'title' | 'url' | 'kind'>) => r.title || (r.kind === 'arxiv' ? `arXiv ${readLink(r.url)?.id ?? ''}`.trim() : r.kind === 'youtube' ? 'YouTube video' : r.url.replace(/^https?:\/\/(?:www\.)?/, '').replace(/\/$/, ''))
export const isSaved = (r: InboxRec) => (r.removedAt ?? 0) < r.at
export const savedLinks = async () => (await db.list('inbox')).filter(isSaved).sort((a, b) => b.at - a.at)

/** Puts a link into the inbox. `fresh` is false if it was there already. null: it is no address. */
export async function saveLink(url: string, title = '', now = Date.now()): Promise<{ rec: InboxRec; fresh: boolean } | null> {
  const s = await sourceOf(url), name = plainTitle(title)
  if (!s) return null
  let rec!: InboxRec, fresh = false
  await db.update('inbox', s.id, old => {
    fresh = !old || !isSaved(old)
    return (rec = old && !fresh ? { ...old, title: old.title || name } : { ...old, ...s, title: name || old?.title || '', at: Math.max(now, (old?.removedAt ?? 0) + 1) })
  })
  syncSoon()
  if (!rec.title) void findTitle(rec)
  return { rec, fresh }
}
/** Several addresses at once, as they are pasted. Returns those that are none. */
export async function saveLinks(text: string): Promise<{ saved: InboxRec[]; known: InboxRec[]; bad: string[] }> {
  const saved: InboxRec[] = [], known: InboxRec[] = [], bad: string[] = []
  for (const word of text.replace(/arxiv:\s+/gi, 'arxiv:').split(/\s+/).map(w => w.replace(/^[,;<]+|[,;>]+$/g, '')).filter(Boolean)) {
    const r = await saveLink(word)
    if (!r) bad.push(word); else (r.fresh ? saved : known).push(r.rec)
  }
  return { saved, known, bad }
}
export async function removeLinks(ids: string[], now = Date.now()) {
  for (const id of ids) await db.update('inbox', id, r => ({ ...r!, removedAt: Math.max(now, r!.at) }))
  syncSoon()
}
export async function noteLink(id: string, note: string, now = Date.now()) { await db.update('inbox', id, r => ({ ...r!, note: note.trim().slice(0, 500), noteAt: now })); syncSoon() }

/** Looks up the title of a link that came without one. If that does not work now, the link stays as it is. */
async function findTitle(r: InboxRec) {
  const account = db.account(), l = readLink(r.url)
  if (!backend.signedIn()) return
  try {
    const title = plainTitle(!l ? (await readSite(r.url)).title : l.kind === 'youtube' ? (await backend.video(l.id)).title : await backend.arxivTitle(l.id))
    if (title) { await db.updateIn(account, 'inbox', r.id, now => ({ ...now!, title: now!.title || title })); syncSoon() }
  } catch { /* offline, or not public */ }
}

/** The links as one part of an address of the app, and back. An address on the web has no spaces. */
export const packLinks = (list: Pick<InboxRec, 'url'>[]) => encodeURIComponent(list.map(r => r.url).join(' '))
export const newCourseWith = (list: Pick<InboxRec, 'url'>[]) => `/new/link/${packLinks(list)}`
export const addToCourse = (courseId: string, list: Pick<InboxRec, 'url'>[]) => `/c/${courseId}/link/${packLinks(list)}`
