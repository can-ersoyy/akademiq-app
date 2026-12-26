import { pretty } from './course'
import type { Category, FileRec, Source, Topic } from './types'

/*
 * "Slide 7 explains this": finds such places in a text, and works out which page of which file is meant.
 * The reader makes them something to click on, see src/ui/PageRefs.tsx.
 */

/** `counted`: written as "#7", the way the pages are numbered in the material of a long topic. */
export interface PageRef { page: number; to: number; counted?: boolean }
export type RefPiece = string | (PageRef & { text: string })

// Words for one page may be followed by one number or a range. Only after words for several pages, a list like "7, 9 and 12" is one too.
const MANY = 'slides|pages|pp\\.|folien|seiten|slaytlar|sayfalar|diapositivas|láminas|páginas|diapositives|diapositive|pagine|pagina[’\']s|dia[’\']s|slajdy|strony|слайды|слайди|страницы|сторінки'
const ONE = 'slide|page|p\\.|folie|seite|s\\.|slayt|sayfa|diapositiva|lámina|página|diapo|pagina|slajd|strona|stronie|слайд|слайде|слайді|страница|странице|стр\\.|сторінка|сторінці|幻灯片|スライド|ページ|슬라이드|페이지|स्लाइड|पृष्ठ|الشريحة|شريحة|الصفحة|صفحة|اسلاید|صفحه|שקופית|עמוד|سلائیڈ'
const N = '#?\\d{1,4}', END = '(?!\\d|[.,]\\d|\\s*%)', SPAN = `${N}(?:[-–—]${N})?${END}`
const AND = '(?:\\s*(?:,|&amp;|&)\\s*(?:(?:and|und|or|oder)\\s+)?|\\s+(?:and|und|or|oder|ve|y|et|e|en|i|и|та)\\s+)'
const REACH = `${N}(?:\\s*[-–—]\\s*|\\s+(?:to|through|bis|a|à|do|до)\\s+)${N}${END}`
const GAP = '[\\s\\u00a0]*(?:(?:no|nr)\\.\\s*)?', START = '(?<![\\p{L}\\p{N}_])'
const REF = new RegExp([
  `${START}(?:${MANY})${GAP}(?:${REACH}|${SPAN})(?:${AND}(?:${REACH}|${SPAN}))*`,
  `${START}(?:${ONE})${GAP}${SPAN}`,
  // Languages that put the number first.
  `${START}\\d{1,4}\\.\\s?(?:slayt|sayfa)(?!lar)`,
  `第\\s?\\d{1,4}\\s?(?:页|頁|张幻灯片|張投影片|ページ|スライド)`, `${START}\\d{1,4}(?:ページ|페이지|쪽)`,
].join('|'), 'giu')
const NUMBERS = new RegExp(`(#?)(\\d{1,4})(?:(?:\\s*[-–—]\\s*|\\s+(?:to|through|bis|a|à|do|до)\\s+)#?(\\d{1,4}))?`, 'giu')

/** Cuts a text at its references. Put together again, the pieces are the text, letter by letter. */
export function refPieces(text: string): RefPiece[] {
  const out: RefPiece[] = []
  let at = 0
  const plain = (to: number) => { if (to > at) out.push(text.slice(at, to)); at = to }
  for (const m of text.matchAll(REF)) {
    // "s. 7" in small letters means "see 7".
    if (m[0].startsWith('s.')) continue
    let first = true
    for (const n of m[0].matchAll(NUMBERS)) {
      const page = Number(n[2]), last = Number(n[3] ?? 0)
      if (!page) continue
      const from = first ? m.index : m.index + n.index, end = m.index + n.index + n[0].length
      // What follows the number in "7. slayt" belongs to it.
      const to = /^[\p{L}#\s.’'\u00a0]/u.test(m[0]) && !m[0].startsWith('第') ? end : m.index + m[0].length
      plain(from)
      out.push({ text: text.slice(from, to), page, to: last > page ? last : page, ...(n[1] ? { counted: true } : {}) }); at = to; first = false
    }
  }
  plain(text.length)
  return out
}

/** Makes the references in the HTML of a text something to click on. Its words stay the same, because marks and explained terms are found by them. Links and code are left alone. */
export function linkRefs(html: string): string {
  let inside = 0
  return html.split(/(<[^>]*>)/).map((s, i) => {
    if (i % 2) { const t = /^<(\/?)(a|code|pre|button)\b/i.exec(s); if (t) inside = Math.max(0, inside + (t[1] ? -1 : 1)); return s }
    return inside || !/\d/.test(s) ? s : refPieces(s).map(p => (typeof p === 'string' ? p : `<span class="page-ref" role="button" tabindex="0" aria-haspopup="dialog" title="Show this page" data-page="${p.page}" data-to="${p.to}"${p.counted ? ' data-counted="1"' : ''}>${p.text}</span>`)).join('')
  }).join('')
}

const SHOWN: Category[] = ['lecture', 'supplement', 'other']
/** The files that a reference can mean: PDFs with something to read, but no sheets, exams or solutions. */
export const readable = (f: FileRec) => !f.deleted && !f.replacedBy && f.mime === 'application/pdf' && SHOWN.includes(f.category)

export interface Around {
  files: FileRec[]
  /** The pages that the topic of the text was written from. */
  sources?: Topic['sources']
  /** The pages in the order in which a long topic counted them. */
  counted?: Source[]
  /** The file that is open, or the sheet of the problem. */
  open?: string
  /** The words right before and after the reference. */
  before?: string
  after?: string
}
/** Where a page can be, best first. `sure` is false if the text leaves open which file is meant. */
export interface Found { places: { file: FileRec; page: number }[]; sure: boolean }

const words = (s: string) => ` ${s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `
const LINK = /^(?: (?:of|in|from|on|the|your|file|slides|lecture|von|aus|der|des|dem|den|im|datei|vorlesung))* $/
/** How near the name of a file stands to the reference, in letters. Infinity: it is not named. */
function named(file: FileRec, only: (n: number) => boolean, before: string, after: string): number {
  // A name in an earlier sentence is about something else. The point in "01. Introduction" ends none.
  const name = words(pretty(file.name)), b = words(before.slice(-120).split(/(?<=[^\d\s])[.!?]\s+/).pop()!), a = words(after.slice(0, 120))
  let best = Infinity
  const try_ = (s: string) => {
    const i = b.lastIndexOf(s); if (i >= 0) best = Math.min(best, b.length - i - s.length)
    // Behind a reference only "slide 7 of Lecture 3" counts: any later name begins something new.
    const j = a.indexOf(s); if (j >= 0 && LINK.test(a.slice(0, j + 1))) best = Math.min(best, j + 0.5)
  }
  if (name.trim().length > 3) try_(name)
  const n = Number(/\d+/.exec(pretty(file.name))?.[0] ?? NaN)
  if (only(n)) for (const w of ['lecture', 'vorlesung', 'chapter', 'kapitel', 'week', 'woche', 'vl', 'unit', 'part', 'teil', 'ders', 'cours', 'tema']) for (const k of [`${n}`, `0${n}`]) try_(` ${w} ${k} `)
  return best
}

export function findPage(ref: PageRef, w: Around): Found {
  const mine = new Set(w.sources?.map(s => s.fileId)), files = w.files.filter(f => readable(f) || (!f.deleted && f.mime === 'application/pdf' && (mine.has(f.id) || f.id === w.open)))
  const numbers = files.map(f => Number(/\d+/.exec(pretty(f.name))?.[0] ?? NaN)), only = (n: number) => numbers.filter(x => x === n).length === 1
  const inside = (f: FileRec) => !!w.sources?.some(s => s.fileId === f.id && ref.page >= s.from && ref.page <= s.to)
  const list = files.map(file => {
    const near = named(file, only, w.before ?? '', w.after ?? '')
    return { file, page: ref.page, score: (near < Infinity ? 1000 - near : 0) + (file.id === w.open && file.category === 'lecture' ? 200 : 0) + (inside(file) ? 100 : 0) + (mine.has(file.id) ? 50 : 0) + (file.category === 'lecture' ? 5 : 0) + (file.id === w.open ? 2 : 0) }
  }).sort((a, b) => b.score - a.score || a.file.order - b.file.order)
  // The model saw the pages of a long topic as #1, #2 and so on, and sometimes writes that number.
  const c = w.counted?.[ref.page - 1], home = c && list.find(x => x.file.sha === c.sha)
  if (c && home && (ref.counted || (list[0].score < 100))) { home.page = c.page; home.score = 2000; list.sort((a, b) => b.score - a.score) }
  // The same file can be in a course twice.
  const places = list.filter((x, i) => list.findIndex(y => y.file.sha === x.file.sha) === i)
  return { places: places.map(({ file, page }) => ({ file, page })), sure: places.length < 2 || (places[0].score >= 50 && places[0].score > places[1].score) }
}
