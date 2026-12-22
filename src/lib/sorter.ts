import { backend } from './backend'
import { readSorting, type Sorted } from './parse'
import type { DocText } from './split'
import type { FileRec } from './types'
import { shoot } from './writer'

export interface Draft { rec: FileRec; doc: DocText | null }

/** Lets the AI look into files and say what they are. Throws if it cannot answer, and names decide then. */
export async function sortWithAi(lang: 'de' | 'en', courseTitle: string, drafts: Draft[], sheets: FileRec[], step: (part: number) => void): Promise<{ course: string; found: Map<string, Sorted & { sheet: string | null }> }> {
  const found = new Map<string, Sorted & { sheet: string | null }>()
  let course = ''
  const SIZE = 40
  for (let at = 0; at < drafts.length; at += SIZE) {
    const part = drafts.slice(at, at + SIZE), lines: string[] = [], labels: string[] = [], images: string[] = []
    // Sheets from earlier rounds can be matched as well.
    const known = [...sheets, ...drafts.slice(0, at).filter(d => ['exercise', 'exam'].includes(found.get(d.rec.id)?.category ?? '')).map(d => d.rec)].slice(0, 200)
    if (known.length) lines.push('SHEETS ALREADY IN THE COURSE:', ...known.map((s, i) => `S${i + 1}: ${s.name} (${s.category})${s.markers.length ? `, problems: ${s.markers.filter(m => !m.skip).slice(0, 6).map(m => `${m.label} ${m.title}`).join('; ').slice(0, 220)}` : ''}`), '')
    lines.push('UPLOADED FILES:')
    for (let i = 0; i < part.length; i++) {
      const { rec, doc } = part[i]
      const text = doc?.lines.filter(l => l.page <= 2).map(l => l.text).join(' ').replace(/\s+/g, ' ').slice(0, 700) ?? ''
      lines.push(`F${i + 1}: "${rec.path}", ${doc?.pages ?? 0} pages. ${text ? `Begins: ${text}` : 'No text, see image.'}`)
      if (text.length < 60 && images.length < 24) { labels.push(`first page of F${i + 1}`); images.push(await shoot({ sha: rec.sha, page: 1 }, 900, 0.6)) }
    }
    const r = await backend.ai({ mode: 'sort', lang, title: courseTitle || 'New course', context: lines.join('\n'), labels }, images)
    const s = readSorting(r.text)
    course ||= s.course
    for (const [n, v] of s.files) {
      const d = part[n - 1]
      if (!d) continue
      const i = Number(v.to?.slice(1)) - 1
      found.set(d.rec.id, { ...v, sheet: v.to ? (v.to[0] === 'F' ? part[i]?.rec.id : known[i]?.id) ?? null : null })
    }
    step(Math.min(1, (at + SIZE) / drafts.length))
  }
  if (!found.size) throw new Error('unsorted')
  return { course, found }
}
