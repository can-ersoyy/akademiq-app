import DOMPurify from 'dompurify'
import katex from 'katex'
import { backend } from './backend'
import { loadPdf } from './pdf'
import { readText } from './pdftext'
import { excerpt } from './small'

/** Websites that the person wants AI to read for a course. Their text is read on the device, the server only passes it on. */
export interface Site { url: string; title: string }
export const MAX_SITES = 12
interface Read { title: string; text: string }
const known = new Map<string, Promise<Read>>()

const NOISE = 'script,style,noscript,template,svg,nav,header,footer,aside,form,button,iframe,[aria-hidden="true"],[role="navigation"]'
/** The part of a page that is its text. */
function mainOf(d: Document): Element {
  const long = (e: Element | null) => (e?.textContent ?? '').trim().length > 600
  return [...d.querySelectorAll('main,article,[role="main"],#content,.content')].find(long) ?? d.body
}
/** Wikipedia keeps the LaTeX of a formula in its own notes about the element. */
function wikiTex(e: Element): string | null {
  try { const tex: unknown = JSON.parse(e.getAttribute('data-mw') ?? 'null')?.body?.extsrc; return typeof tex === 'string' ? tex : null } catch { return null }
}
/** Every formula of a page once, with its LaTeX where the page still has it. */
function formulas(d: Document, put: (e: Element, tex: string, sure: boolean) => void) {
  d.querySelectorAll('script[type^="math/tex"]').forEach(e => put(e, e.textContent ?? '', true))
  d.querySelectorAll('.katex,.mwe-math-element,math').forEach(e => { if (!e.isConnected) return; const tex = e.querySelector('annotation[encoding="application/x-tex"]')?.textContent ?? e.getAttribute('alttext') ?? e.querySelector('[alttext]')?.getAttribute('alttext') ?? wikiTex(e); put(e, tex ?? e.textContent ?? '', tex !== null) })
}

/** The words of a page without menus. Formulas come back as LaTeX where the page still has it. Nothing of the page is run or shown. */
export function wordsOf(html: string): Read {
  const d = new DOMParser().parseFromString(html, 'text/html'), title = d.title.replace(/\s+/g, ' ').trim().slice(0, 200)
  const put = (e: Element, tex: string) => e.replaceWith(d.createTextNode(tex.trim() ? ` $${tex.trim()}$ ` : ' '))
  formulas(d, put)
  d.querySelectorAll(NOISE).forEach(e => e.remove())
  const box = mainOf(d)
  box.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6,pre,tr,dt,dd,div,section,blockquote,br').forEach(e => e.append('\n'))
  box.querySelectorAll('br').forEach(e => e.replaceWith(d.createTextNode('\n')))
  return { title, text: (box.textContent ?? '').replace(/[^\S\n]+/g, ' ').replace(/\s*\n\s*/g, '\n').trim().slice(0, 300_000) }
}
/** The text of a PDF, page by page. null: it is no PDF. */
async function pdfPages(blob: Blob): Promise<string[] | null> {
  if (await blob.slice(0, 5).text() !== '%PDF-') return null
  const pdf = await loadPdf(blob)
  try { const doc = await readText(pdf, 80); return Array.from({ length: doc.pages }, (_, i) => doc.lines.filter(l => l.page === i + 1).map(l => l.text).join(' ')) } finally { void pdf.loadingTask.destroy() }
}
const nameOf = (url: string) => { const u = new URL(url), last = u.pathname.split('/').filter(Boolean).pop() ?? u.hostname; try { return decodeURIComponent(last) } catch { return last } }

/** Reads a website or a PDF on the web. Throws if there is nothing to read. */
export function readSite(url: string): Promise<Read> {
  let r = known.get(url)
  if (!r) {
    r = (async () => {
      const blob = await backend.page(url), pages = await pdfPages(blob)
      const got: Read = pages ? { title: '', text: pages.join('\n').slice(0, 300_000) } : wordsOf(await blob.text())
      if (got.text.length < 300) throw new Error('empty')
      return { ...got, title: got.title || nameOf(url) }
    })()
    known.set(url, r); r.catch(() => known.delete(url))
  }
  return r
}

/** A page to read inside the app. `html` is sanitised: only text, headings, lists, tables, code, formulas and links to the web. */
export interface Readable { title: string; html: string }
const READER = {
  ALLOWED_TAGS: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'div', 'section', 'article', 'span', 'br', 'hr', 'a', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'blockquote', 'pre', 'code', 'kbd', 'samp', 'var', 'b', 'strong', 'i', 'em', 'u', 's', 'sub', 'sup', 'mark', 'small', 'abbr', 'cite', 'q', 'table', 'caption', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td'],
  ALLOWED_ATTR: ['href', 'target', 'rel', 'colspan', 'rowspan', 'data-tex', 'data-display'], ALLOW_DATA_ATTR: false, ALLOW_ARIA_ATTR: false,
  ALLOWED_URI_REGEXP: /^https?:\/\//i, ADD_URI_SAFE_ATTR: ['target', 'rel', 'colspan', 'rowspan', 'data-tex', 'data-display'],
}
/** Takes the readable part out of a page. No style, picture or script of the page is left, so it looks like the app and loads nothing. */
export function readable(html: string, url: string): Readable {
  const d = new DOMParser().parseFromString(html, 'text/html'), title = d.title.replace(/\s+/g, ' ').trim().slice(0, 200)
  let base = url
  try { base = new URL(d.querySelector('base[href]')?.getAttribute('href') ?? '', url).href } catch { /* the address of the page is good enough */ }
  d.querySelectorAll('[data-tex]').forEach(e => e.removeAttribute('data-tex'))
  formulas(d, (e, tex, sure) => {
    // A formula of several rows gets its own line, where it can scroll.
    const s = d.createElement('span')
    s.textContent = tex.trim()
    if (sure && tex.trim()) { s.dataset.tex = tex.trim(); if (e.matches('.mwe-math-element-block,[display="block"],[type*="mode=display"]') || e.closest('.katex-display') || tex.includes('\\begin{') || e.querySelector('math[display="block"]')) s.dataset.display = '1' }
    e.replaceWith(s)
  })
  // The second line is only for Wikipedia: edit links, numbers of footnotes, and boxes of links.
  d.querySelectorAll(`${NOISE},[hidden],input,select,textarea,dialog,img,picture,video,audio,canvas,object,embed,
    .mw-editsection,sup.reference,.navbox,.noprint,.mw-jump-link`).forEach(e => e.remove())
  const box = mainOf(d)
  box.querySelectorAll('a').forEach(a => {
    let to: URL | null = null
    // A place on the same page would lead the app itself somewhere else.
    const href = a.getAttribute('href')?.trim() ?? ''
    try { if (href && !href.startsWith('#')) to = new URL(href, base) } catch { /* no address */ }
    if (!to || !/^https?:$/.test(to.protocol)) { a.replaceWith(...a.childNodes); return }
    a.href = to.href; a.target = '_blank'; a.rel = 'noopener noreferrer'
  })
  // From the inside out, because what only held a picture is empty now.
  for (const e of [...box.querySelectorAll('p,li,ul,ol,dl,div,section,a,span,h1,h2,h3,h4,h5,h6,table,blockquote')].reverse()) if (!e.textContent?.trim() && !e.querySelector('br,hr')) e.remove()
  const clean = DOMPurify.sanitize(box.innerHTML, { ...READER, RETURN_DOM: true }) as HTMLElement
  // The formulas come last: what KaTeX writes is made here, not on the page.
  clean.querySelectorAll<HTMLElement>('[data-tex]').forEach(e => { try { e.innerHTML = katex.renderToString(e.dataset.tex!, { displayMode: !!e.dataset.display, throwOnError: false, output: 'html', maxSize: 20 }) } catch { /* its LaTeX stays */ } })
  return { title, html: clean.innerHTML.trim() }
}
const escaped = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
/** Opens a website, text or PDF for the reader in the app. Throws if there is nothing to read. */
export async function openPage(url: string): Promise<Readable> {
  const blob = await backend.page(url), pages = await pdfPages(blob)
  let got: Readable, words: number
  if (pages) { const full = pages.map((t, i) => [t.trim(), i + 1] as const).filter(([t]) => t); got = { title: '', html: full.map(([t, n]) => `<h3>Page ${n}</h3><p>${escaped(t)}</p>`).join('') }; words = full.reduce((n, [t]) => n + t.length, 0) }
  else {
    // Far more than anyone reads in a small card, but not so much that the device stands still.
    const text = (await blob.text()).slice(0, 3_000_000)
    got = /<(?:!doctype|html|head|body|div|p)\b/i.test(text) ? readable(text, url) : { title: '', html: `<pre>${escaped(text.slice(0, 300_000).trim())}</pre>` }
    words = got.html.replace(/<[^>]+>/g, '').trim().length
  }
  if (words < 100) throw new Error('empty')
  return { ...got, title: got.title || nameOf(url) }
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
