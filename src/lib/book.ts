import type { DraftTopic } from './parse'
import { findBands, slug, splitProblems, type DocText } from './split'
import type { Marker, PageBand } from './types'

export interface Chapter { title: string; from: number; to: number; sections: { title: string; from: number }[] }
interface Entry { title: string; page: number; items: Entry[] }

/** The chapters that the PDF itself lists. Takes any pdf.js document, so tests can run it in Node. */
export async function outlineOf(pdf: any): Promise<Chapter[]> {
  const pageOf = async (dest: any): Promise<number> => {
    try {
      const d = typeof dest === 'string' ? await pdf.getDestination(dest) : dest
      return d?.[0] === undefined || d[0] === null ? 0 : typeof d[0] === 'number' ? d[0] + 1 : (await pdf.getPageIndex(d[0])) + 1
    } catch { return 0 }
  }
  const read = async (list: any[] | null, depth: number): Promise<Entry[]> => {
    const out: Entry[] = []
    for (const x of list ?? []) {
      const items = depth < 3 ? await read(x.items, depth + 1) : [], page = (await pageOf(x.dest)) || items[0]?.page
      if (page) out.push({ title: String(x.title).replace(/\s+/g, ' ').trim().slice(0, 140), page, items })
    }
    return out
  }
  let top = await read(await pdf.getOutline(), 0)
  // A single entry for the whole book, and parts that only group chapters, are opened up.
  if (top.length === 1 && top[0].items.length > 1) top = top[0].items
  top = top.flatMap(e => (/^(part|teil)\b/i.test(e.title) && e.items.length ? e.items : [e]))
  return toChapters(top, pdf.numPages)
}
export function toChapters(top: Entry[], pages: number): Chapter[] {
  const list = [...top].sort((a, b) => a.page - b.page)
  return list.map((e, i) => {
    const to = i + 1 < list.length ? Math.max(e.page, list[i + 1].page - 1) : pages
    return { title: e.title, from: e.page, to, sections: e.items.filter(s => s.page >= e.page && s.page <= to).map(s => ({ title: s.title, from: s.page })) }
  })
}

/** Finds "Chapter 3" headings when the PDF has no list of its own. */
export function chaptersFromText(doc: DocText): Chapter[] {
  const seen = new Map<string, Entry>()
  doc.lines.forEach((l, i) => {
    const m = /^(?:Chapter|Kapitel)\s+(\d{1,2}|[IVX]{1,5})\b[\s:.\-–]*(.*)$/i.exec(l.text)
    if (!m || l.top > 0.5 || l.size < doc.bodySize * 1.15 || /\.{4,}|\s\d+$/.test(l.text.slice(8 + m[1].length)) || seen.has(m[1])) return
    const next = doc.lines[i + 1], name = m[2] || (next?.page === l.page && next.size > doc.bodySize * 1.15 ? next.text : '')
    seen.set(m[1], { title: `${m[1]} ${name}`.trim().slice(0, 140), page: l.page, items: [] })
  })
  return seen.size > 1 ? toChapters([...seen.values()], doc.pages) : []
}

const AIM = 14, MOST = 20
/** Divides a chapter into topics that one lesson can cover without leaving pages out. */
export function topicsOf(c: Chapter, file = 0): DraftTopic[] {
  const parts: { titles: string[]; from: number; to: number }[] = []
  const starts = c.sections.length ? [...(c.sections[0].from > c.from ? [{ title: '', from: c.from }] : []), ...c.sections] : [{ title: '', from: c.from }]
  starts.forEach((s, i) => {
    // The next section often starts in the middle of a page, so that page belongs to both.
    const to = i + 1 < starts.length ? Math.max(s.from, starts[i + 1].from) : c.to, last = parts[parts.length - 1]
    if (last && to - last.from + 1 <= AIM) { last.to = to; if (s.title) last.titles.push(s.title) } else parts.push({ titles: s.title ? [s.title] : [], from: s.from, to })
  })
  const out = parts.flatMap(p => {
    const n = p.to - p.from + 1, k = n > MOST ? Math.ceil(n / AIM) : 1, step = Math.ceil(n / k)
    return Array.from({ length: k }, (_, i) => ({ ...p, from: p.from + i * step, to: Math.min(p.to, p.from + (i + 1) * step - 1), of: k, no: i + 1 })).filter(x => x.from <= x.to)
  })
  return out.map(p => {
    const name = out.length === 1 || !p.titles.length ? c.title : p.titles.length === 1 ? p.titles[0] : `${p.titles[0]} – ${p.titles[p.titles.length - 1]}`
    const part = p.of > 1 ? ` (${p.no}/${p.of})` : ''
    return { title: name.slice(0, 132) + part, summary: p.titles.length > 2 ? p.titles.slice(1, -1).join(', ').slice(0, 300) : name === c.title ? '' : c.title, pages: [{ file, from: p.from, to: p.to }] }
  })
}

const HEADING = /^(?:\d+(?:\.\d+)*\.?\s+)?(?:Exercises?|Problems?|Review Questions|Questions|Übungen|Übungsaufgaben|Aufgaben)(?:\s+(?:for|zu|zum)\b.{0,60})?$/i
const NUMBER = /^(\d{1,2}\.\d{1,3}|\d{1,3})[.)]?\s+(\S.*)$/
const short = (s: string) => { const t = s.replace(/\s+/g, ' '); return t.length > 56 ? t.slice(0, t.lastIndexOf(' ', 56)) + '…' : t }

/** The exercises printed in some pages of a book, with the page bands they need. */
export function exercisesOf(doc: DocText, from: number, to: number): { markers: Marker[]; bands: PageBand[] } {
  const lines = doc.lines.filter(l => l.page >= from && l.page <= to).map(l => ({ ...l, page: l.page - from + 1 }))
  const own: DocText = { ...doc, pages: to - from + 1, lines }, bands = findBands(own)
  // "Exercise 3.4" anywhere in the text.
  let markers = splitProblems(own, bands).filter(m => !m.skip)
  if (markers.length < 2) {
    // A list "1. …, 2. …" or "3.1 …" under a heading such as "Exercises".
    markers = []
    let list = 0, last = 0, x = 0
    lines.forEach(l => {
      if (HEADING.test(l.text.trim())) { list++; last = 0; return }
      const m = list ? NUMBER.exec(l.text) : null
      if (!m || (last && Math.abs(l.x - x) > 0.04) || Number(m[1].split('.').pop()) !== last + 1) return
      last++; x = l.x
      const again = markers.some(k => k.label === m[1]), label = again ? `${list}/${m[1]}` : m[1]
      markers.push({ id: slug(label), label, title: short(m[2]), points: null, page: l.page, y: Math.max(bands[l.page - 1].top, l.top - 0.006) })
    })
    if (markers.length < 2) return { markers: [], bands: [] }
  }
  // Between exercises that stand far apart there is normal text, which belongs to neither.
  const out: Marker[] = []
  markers.forEach((m, i) => { out.push(m); const next = markers[i + 1]; if ((next ? next.page : own.pages) > m.page + 1) out.push({ id: `skip-${i + 1}`, label: '', title: '', points: null, page: m.page + 1, y: bands[m.page].top, skip: true }) })
  return { markers: out.map(m => ({ ...m, page: m.page + from - 1 })), bands: [...Array.from({ length: from - 1 }, () => ({ top: 0, bottom: 1 })), ...bands] }
}
