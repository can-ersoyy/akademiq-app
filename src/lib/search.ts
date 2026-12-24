import { pretty } from './course'
import type { FileRec, LessonRec, PlanRec, TermRec, TypesetRec } from './types'

/*
 * Search through one course: in the topics, the texts of the problems and chapters, the explained terms and the
 * names of the files. Everything is on the device already, so the search runs here and finds things at once.
 */

export interface Hit { /** 0: the name says it, 3: it is only in the text. */ rank: number; kind: 'topic' | 'problem' | 'chapter' | 'term' | 'file'; title: string; sub: string; href: string }

const plain = (s: string) => s.toLowerCase()
/** A piece of the text around the first place where it says the word. */
const around = (text: string, at: number) => text.slice(Math.max(0, at - 40), at).replace(/\s+/g, ' ').trim() + ' … ' + text.slice(at, at + 90).replace(/\s+/g, ' ').trim()
/** The first line of a text, without the marks of Markdown. */
const head = (text: string) => (text.split('\n').find(l => l.trim()) ?? '').replace(/^[#>*\s]+/, '').replace(/\*\*/g, '').replace(/\$[^$]*\$/g, '…').trim()

/** Finds what a word or its beginning names, best matches first. */
export function find(q: string, what: { courseId: string; plan?: PlanRec; lessons: LessonRec[]; typesets: TypesetRec[]; terms: TermRec[]; files: FileRec[] }): Hit[] {
  const needle = plain(q.trim())
  if (needle.length < 2) return []
  const out: Hit[] = []
  const seen = (t: string, n: number) => { const i = plain(t).indexOf(needle); return i < 0 ? -1 : i < n ? 0 : 1 }
  for (const t of what.plan?.topics ?? []) {
    const i = seen(t.title, 1e9) >= 0 ? seen(t.title, 1e9) : -1, s = plain(t.summary).indexOf(needle)
    if (i >= 0 || s >= 0) out.push({ rank: i >= 0 ? 0 : 1, kind: 'topic', title: t.title, sub: i >= 0 ? t.summary.slice(0, 90) : around(t.summary, s), href: `#/c/${what.courseId}/t/${t.id}` })
  }
  for (const t of what.terms) { const i = plain(t.term).indexOf(needle), s = plain(t.text).indexOf(needle); if (i >= 0 || s >= 0) out.push({ rank: 2, kind: 'term', title: t.term, sub: i >= 0 ? head(t.text) : around(t.text, s), href: `#/c/${what.courseId}` }) }
  for (const f of what.files) if (!f.deleted && !f.replacedBy && f.category !== 'note') { const i = plain(f.name).indexOf(needle); if (i >= 0) out.push({ rank: 1, kind: 'file', title: pretty(f.name), sub: f.folder.replace(/\//g, ' / '), href: `#/c/${what.courseId}/f/${f.id}` }) }
  for (const t of what.typesets) {
    const p = plain(t.text).indexOf(needle), s = plain(t.solution).indexOf(needle), at = p >= 0 ? p : s
    if (at < 0) continue
    const [fileId, markerId] = t.id.split('/')
    out.push({ rank: 3, kind: 'problem', title: head(t.text), sub: around(p >= 0 ? t.text : t.solution, at), href: `#/c/${what.courseId}/p/${fileId}/${markerId}` })
  }
  for (const l of what.lessons) {
    const body = l.sections.map(s => s.text).join('\n\n'), i = plain(body).indexOf(needle)
    if (i < 0) continue
    out.push({ rank: 3, kind: 'chapter', title: head(body), sub: around(body, i), href: `#/c/${what.courseId}/t/${l.id.slice(what.courseId.length + 1)}` })
  }
  return out.sort((a, b) => a.rank - b.rank).slice(0, 40)
}
