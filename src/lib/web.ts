import { backend } from './backend'
import { loadPdf } from './pdf'
import { readText } from './pdftext'
import { excerpt } from './small'

/** Websites that the person wants AI to read for a course. Their text is read on the device, the server only passes it on. */
export interface Site { url: string; title: string }
export const MAX_SITES = 12
interface Read { title: string; text: string }
const known = new Map<string, Promise<Read>>()

/** Makes an address complete. null: it is none. */
export function address(s: string): string | null {
  try { const u = new URL(/^[a-z]+:\/\//i.test(s.trim()) ? s.trim() : `https://${s.trim()}`); return /^https?:$/.test(u.protocol) && /\.[a-z]{2,}$/i.test(u.hostname) ? u.href : null } catch { return null }
}
/** The words of a page without menus. Formulas come back as LaTeX where the page still has it. Nothing of the page is run or shown. */
export function wordsOf(html: string): Read {
  const d = new DOMParser().parseFromString(html, 'text/html'), title = d.title.replace(/\s+/g, ' ').trim().slice(0, 200)
  const put = (e: Element, tex: string) => e.replaceWith(d.createTextNode(tex.trim() ? ` $${tex.trim()}$ ` : ' '))
  d.querySelectorAll('script[type^="math/tex"]').forEach(e => put(e, e.textContent ?? ''))
  d.querySelectorAll('.katex,.mwe-math-element,math').forEach(e => { if (e.isConnected) put(e, e.querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? e.getAttribute('alttext') ?? e.textContent ?? '') })
  d.querySelectorAll('script,style,noscript,template,svg,nav,header,footer,aside,form,button,iframe,[aria-hidden="true"],[role="navigation"]').forEach(e => e.remove())
  const long = (e: Element | null) => (e?.textContent ?? '').trim().length > 600, box = [...d.querySelectorAll('main,article,[role="main"],#content,.content')].find(long) ?? d.body
  box.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6,pre,tr,dt,dd,div,section,blockquote,br').forEach(e => e.append('\n'))
  box.querySelectorAll('br').forEach(e => e.replaceWith(d.createTextNode('\n')))
  return { title, text: (box.textContent ?? '').replace(/[^\S\n]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().slice(0, 300_000) }
}
/** Reads a website or a PDF on the web. Throws if there is nothing to read. */
export function readSite(url: string): Promise<Read> {
  let r = known.get(url)
  if (!r) {
    r = (async () => {
      const blob = await backend.page(url), head = await blob.slice(0, 5).text()
      let got: Read
      if (head === '%PDF-') { const pdf = await loadPdf(blob); try { const doc = await readText(pdf, 80); got = { title: '', text: Array.from({ length: doc.pages }, (_, i) => doc.lines.filter(l => l.page === i + 1).map(l => l.text).join(' ')).join('\n').slice(0, 300_000) } } finally { void pdf.loadingTask.destroy() } }
      else got = wordsOf(await blob.text())
      if (got.text.length < 300) throw new Error('empty')
      return { ...got, title: got.title || decodeURIComponent(new URL(url).pathname.split('/').filter(Boolean).pop() ?? new URL(url).hostname) }
    })()
    known.set(url, r); r.catch(() => known.delete(url))
  }
  return r
}

export interface Found { title: string; url: string; text: string }
/** What open sources and the websites of the course say about one part of a topic. A source that cannot be reached is left out. */
export async function lookUp(course: { lang: 'de' | 'en'; web?: boolean; sites?: Site[] }, look: string, about: string): Promise<Found[]> {
  const [open, own] = await Promise.all([
    course.web === false || !look ? [] : backend.sources(look, course.lang, true).catch(() => []),
    Promise.all((course.sites ?? []).map(s => readSite(s.url).then(r => ({ title: s.title || r.title, url: s.url, text: r.text }), () => null))),
  ])
  // Pages of the person come first: they were chosen, the others only found.
  const cut = (s: Found, room: number) => ({ title: s.title, url: s.url, text: excerpt(s.text, about, room) || s.text.slice(0, 600) })
  const words = about.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? [], fit = (s: Found) => { const t = s.text.toLowerCase(); return words.filter(w => t.includes(w)).length }
  const mine = own.filter(s => s !== null).sort((a, b) => fit(b) - fit(a)).slice(0, 3)
  return [...mine.map(s => cut(s, 9000)), ...open.slice(0, 5).map(s => cut(s, 6000))].filter(s => s.text)
}
