import { backend } from './backend'
import { classify, norm } from './classify'
import type { Sent } from './importer'
import { readLink } from './links'
import { readPages } from './parse'
import type { Missed } from './receive'
import type { Category } from './types'

/*
 * Finds the files of a course on its website: on the page itself, and on the pages of the same site that belong to it.
 * The server only passes the pages on. Nothing is downloaded before the person has chosen from the list.
 */
export interface WebFile { url: string; /** Folders and name in the course. */ path: string; label: string; category: Category; /** In bytes, if the page says so. */ size: number; /** Worth having without a second look. */ on: boolean }
export interface WebLink { url: string; label: string; section: string }
export interface Look { title: string; files: WebFile[]; pages: WebLink[]; videos: string[]; /** It asks for a password. */ closed: boolean; /** Hardly anything to read, so scripts may build it. */ bare: boolean }
export interface Finding { title: string; url: string; files: WebFile[]; videos: number; pages: number; /** Pages that could not be opened. */ lost: number }

export const MOST_PAGES = 30
const DEPTH = 2, AT_ONCE = 3, MOST_FILES = 400
const KINDS = 'pdf|zip|ipynb|md|txt|tex|csv|py|m|jl|r|c|h|cpp|hpp|java|rs|hs|sql|docx|pptx|xlsx'
const FILE = new RegExp(`\\.(?:${KINDS})$`, 'i')
/** akademiq cannot show these, so they are only offered. */
const OFFICE = /\.(?:docx|pptx|xlsx)$/i
/** Files of a person or group, not of a course. */
const AWAY = /\b(publications?|publikationen|veroeffentlichungen|papers?|cv|lebenslauf|curriculum vitae|poster|flyer|news|aktuelles|datenschutz|privacy|impressum|imprint)\b/
/** A link that says only this leads to material, wherever it goes. */
const MATERIAL = /^(?:(?:the|all|zu|den|zur|course|kurs|lecture|vorlesungs?|exercise|uebungs?|past|old|alte|and|und|week|woche|part|teil|sheets?|blaetter|blatt|slides?|folien|notes?|skript|script|materials?|materialien|unterlagen|downloads?|files|dateien|documents?|dokumente|exercises?|uebung|uebungen|aufgaben|assignments?|homeworks?|hausaufgaben|tutorials?|tutorien|problem|sets?|solutions?|loesung|loesungen|exams?|klausuren|altklausuren|lectures?|vorlesung|vorlesungen|chapters?|kapitel|schedule|zeitplan|resources?|labs?|projects?|\d+) ?)+$/
const AROUND = 'nav,header,footer,aside,[role="navigation"],[role="banner"],[role="contentinfo"],.breadcrumb,.breadcrumbs'

const flat = (s: string | null | undefined) => (s ?? '').replace(/\s+/g, ' ').trim()
const decode = (s: string) => { try { return decodeURIComponent(s) } catch { return s } }
const safe = (s: string, most: number) => flat(s.normalize('NFC').replace(/[/\\:*?"<>|\u0000-\u001f]/g, ' ')).replace(/^\.+/, '').slice(0, most).trim()
const host = (u: URL) => u.hostname.toLowerCase().replace(/^www\./, '')
/** The page itself, however it is written. */
const same = (u: URL) => `${host(u)}${u.pathname.replace(/\/(?:index\.(?:html?|php))?$/i, '')}${u.search}`

/** The address that leads to a file itself, where a service shows a page around it. */
function direct(u: URL): URL {
  if (/(?:^|\.)dropbox\.com$/i.test(u.hostname) && /^\/(?:scl|s|sh)\//.test(u.pathname)) { const d = new URL(u); d.searchParams.delete('raw'); d.searchParams.set('dl', '1'); return d }
  const git = u.hostname === 'github.com' ? /^\/([^/]+\/[^/]+)\/blob\/(.+)$/.exec(u.pathname) : null
  if (git) return new URL(`https://raw.githubusercontent.com/${git[1]}/${git[2]}`)
  const drive = u.hostname === 'drive.google.com' ? /^\/file\/d\/([\w-]+)/.exec(u.pathname)?.[1] : null
  return drive ? new URL(`https://drive.google.com/uc?export=download&id=${drive}`) : u
}
/** The name of the file behind an address. null: it does not look like a file. */
function fileName(u: URL, label: string): string | null {
  const last = decode(u.pathname.split('/').filter(Boolean).pop() ?? '')
  if (FILE.test(last)) return last
  // Wikis and older sites name the file in the query: fetch.php?media=course:sheet1.pdf
  for (const v of u.searchParams.values()) { const name = v.split(/[/:\\]/).pop()!; if (FILE.test(name)) return name }
  return u.hostname === 'drive.google.com' && u.pathname === '/uc' ? label || 'File' : null
}
const UNITS: Record<string, number> = { k: 1024, m: 1024 ** 2, g: 1024 ** 3 }
function sizeIn(s: string): number { const m = /(\d+(?:[.,]\d+)?)\s*([kmg])i?b\b/i.exec(s); return m ? Math.round(Number(m[1].replace(',', '.')) * UNITS[m[2].toLowerCase()]) : 0 }

/** What one page has. `under`: the folder for its files, for a page that was reached from another one. */
export function look(html: string, url: string, under = ''): Look {
  const d = new DOMParser().parseFromString(html, 'text/html'), closed = !!d.querySelector('input[type="password"]')
  let base = url
  try { base = new URL(d.querySelector('base[href]')?.getAttribute('href') ?? '', url).href } catch { /* the address of the page is good enough */ }
  d.querySelectorAll('script,style,noscript,template').forEach(e => e.remove())
  const me = new URL(url), files: WebFile[] = [], pages: WebLink[] = [], videos = new Set<string>(), seen = new Set<string>()
  const heads: { level: number; text: string }[] = []
  const tops: string[] = []
  for (const e of d.querySelectorAll('h1,h2,h3,h4,h5,h6,a[href]')) {
    const around = !!e.closest(AROUND)
    if (e.tagName !== 'A') {
      const level = Number(e.tagName[1]), text = safe(e.textContent ?? '', 70)
      if (around || !text) continue
      while (heads.length && heads.at(-1)!.level >= level) heads.pop()
      heads.push({ level, text })
      if (level === 1) tops.push(text)
      continue
    }
    let u: URL
    try { u = direct(new URL(e.getAttribute('href')!.trim(), base)) } catch { continue }
    if (!/^https?:$/.test(u.protocol)) continue
    u.hash = ''
    const label = flat(e.textContent) || flat(e.getAttribute('title')) || flat(e.getAttribute('aria-label')), video = readLink(u.href)
    if (video?.kind === 'youtube') { if (!around) videos.add(video.id); continue }
    if (seen.has(u.href)) continue
    const name = fileName(u, label), over = heads.filter(h => h.level > 1).slice(-2).map(h => h.text)
    if (name) {
      if (around || files.length >= MOST_FILES) continue
      seen.add(u.href)
      const away = [...over, label, name.replace(/\.\w+$/, '')].some(t => AWAY.test(norm(t)))
      // What only stands below the course on the page, like news at the side, is not part of its last section.
      const path = [under, ...(away ? over.slice(-1) : over), safe(name, 120)].filter(Boolean).join('/'), pdf = /\.pdf$/i.test(name) || !FILE.test(name)
      let g = classify(path, pdf)
      // A name like "ex01.pdf" can say less than the words of its link.
      if (pdf && !g.sure) { const byLabel = classify(`${label}.pdf`, true); if (byLabel.sure) g = byLabel }
      files.push({ url: u.href, path, label: label.slice(0, 160) || name, category: g.category, size: sizeIn(`${e.getAttribute('title') ?? ''} ${label} ${e.nextSibling?.nodeType === 3 ? e.nextSibling.textContent : ''}`), on: !OFFICE.test(name) && !away })
    } else if (!around && label && host(u) === host(me) && same(u) !== same(me) && !/\.[a-z]\w{1,4}$/i.test(u.pathname.replace(/\.(?:html?|php|aspx?|jsp)$/i, '')) && !/[?&](?:do|action|rev|login|share|print)=|\/(?:login|logout|signin|search)\b/i.test(u.href)) {
      seen.add(u.href)
      pages.push({ url: u.href, label: label.slice(0, 120), section: over.at(-1) ?? '' })
    }
  }
  // The first heading is often that of the university. The one that is also in the title of the tab is about this page.
  const title = tops.find(t => flat(d.title).includes(t) && !flat(d.title).startsWith(t)) ?? tops.find(t => flat(d.title).includes(t)) ?? tops[0] ?? safe(d.title.split(/\s+[|\u2013\u2014-]\s+/)[0], 120)
  return { title, files, pages, videos: [...videos], closed, bare: !files.length && flat(d.body?.textContent).length < 400 }
}

/** The part of the site that belongs to a page: everything below it. Empty for the front page of a site, below which is everything. */
function below(url: string): string { const p = new URL(url).pathname.replace(/\/(?:index\.(?:html?|php))?$/i, '').replace(/\.(?:html?|php)$/i, ''); return p ? `${p}/` : '' }
/** Links that surely belong to the course: they lie below its page, or next to it with words that only say "Exercises" or "Lecture 3". */
export const belongs = (l: WebLink, start: string) => { const u = new URL(l.url), root = below(start); return (!!root && u.pathname.startsWith(root)) || (u.pathname.startsWith(new URL(start).pathname.replace(/\/$/, '').replace(/[^/]*$/, '') || '/') && MATERIAL.test(norm(l.label))) }

async function open(url: string, under = '', first = false): Promise<Look & { at: string }> {
  const r = await backend.website(url), one = look(r.html, r.url, under)
  if (!first || !one.bare || one.closed) return { ...one, at: r.url }
  // Only the start page is worth the few minutes of the browser. Without it, what is there has to do.
  try { const s = await backend.website(url, true), two = look(s.html, s.url, under); return two.bare && one.pages.length >= two.pages.length ? { ...one, at: r.url } : { ...two, at: s.url } } catch { return { ...one, at: r.url } }
}
/** Lets the AI choose, for a start page that neither has files nor says clearly where they are. Without an answer nothing is chosen. */
async function choose(title: string, url: string, links: WebLink[], lang: 'de' | 'en'): Promise<WebLink[]> {
  const list = links.slice(0, 200)
  if (!list.length) return []
  try {
    const context = [`START PAGE: ${title}, ${url}`, 'LINKS:', ...list.map((l, i) => `L${i + 1}: ${l.label} | ${l.section || '-'} | ${l.url.slice(0, 200)}`)].join('\n')
    return readPages((await backend.ai({ mode: 'pages', lang, title: title || 'Course', context, labels: [] }, [])).text, list.length).map(n => list[n - 1])
  } catch { return [] }
}

/** Looks through the website of a course. Throws `closed` if it needs a sign-in, or what the server said if it cannot be opened. */
export async function discover(url: string, lang: 'de' | 'en', step: (pages: number, files: number) => void, stop?: AbortSignal): Promise<Finding> {
  const start = await open(url, '', true), at = start.at, files = new Map<string, WebFile>(), videos = new Set(start.videos), paths = new Set<string>()
  const halt = () => { if (stop?.aborted) throw new DOMException('Stopped', 'AbortError') }
  const take = (list: WebFile[]) => {
    for (const f of list) {
      if (files.has(f.url) || files.size >= MOST_FILES) continue
      // Two files with one name in one folder both stay.
      let path = f.path
      for (let n = 2; paths.has(path.toLowerCase()); n++) path = /\.\w+$/.test(f.path) ? f.path.replace(/(\.\w+)$/, ` (${n})$1`) : `${f.path} (${n})`
      paths.add(path.toLowerCase()); files.set(f.url, { ...f, path })
    }
  }
  halt(); take(start.files); step(1, files.size)
  const known = new Set([same(new URL(at)), same(new URL(url))]), fresh = (l: WebLink) => { const k = same(new URL(l.url)); return !known.has(k) && !!known.add(k) }
  let next = start.pages.filter(l => belongs(l, at))
  if (!next.length && files.size < 3) { next = await choose(start.title, at, start.pages, lang); halt() }
  next = next.filter(fresh)
  let pages = 1, lost = 0
  for (let depth = 0; depth < DEPTH && next.length && pages < MOST_PAGES; depth++) {
    const round = next.slice(0, MOST_PAGES - pages), looks: (Look | null)[] = []
    let n = 0
    await Promise.all(Array.from({ length: AT_ONCE }, async () => {
      while (n < round.length && !stop?.aborted) { const i = n++; try { looks[i] = await open(round[i].url, safe(round[i].label, 70)) } catch { looks[i] = null; lost++ } step(++pages, files.size) }
    }))
    halt()
    // In the order of the page, however fast they came.
    for (const l of looks) if (l) { take(l.files); l.videos.forEach(v => videos.add(v)) }
    step(pages, files.size)
    next = looks.flatMap(l => l?.pages ?? []).filter(l => belongs(l, at)).filter(fresh)
  }
  if (start.closed && !files.size) throw new Error('closed')
  return { title: start.title, url: at, files: [...files.values()], videos: videos.size, pages, lost }
}

const WHY: Record<string, string> = { nofile: 'it needs a sign-in or is not a file', closed: 'the website does not allow it', size: 'it is larger than 40 MB', address: 'the address is not public' }
/** Gets the chosen files. What cannot be loaded is named and left out. */
export async function collect(list: WebFile[], step: (done: number, name: string, bytes: number) => void, stop?: AbortSignal): Promise<{ files: Sent['files']; missed: Missed[] }> {
  const got: (Sent['files'][number] | null)[] = [], missed: Missed[] = []
  let n = 0, done = 0, bytes = 0
  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    while (n < list.length && !stop?.aborted) {
      const i = n++, f = list[i]
      try {
        const blob = await backend.webfile(f.url), pdf = await blob.slice(0, 5).text() === '%PDF-'
        if (!blob.size || (/\.pdf$/i.test(f.path) && !pdf)) throw new Error('nofile')
        got[i] = { path: pdf && !/\.pdf$/i.test(f.path) ? `${f.path}.pdf` : f.path, blob }; bytes += blob.size
      } catch (e) {
        const m = e instanceof Error ? e.message : ''
        if (m === 'signin') throw e
        missed.push({ name: f.label, why: WHY[m] ?? 'it could not be loaded' })
      }
      step(++done, f.label, bytes)
    }
  }))
  if (stop?.aborted) throw new DOMException('Stopped', 'AbortError')
  return { files: got.filter(f => !!f), missed }
}
