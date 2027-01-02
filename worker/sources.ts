import { HttpError, json, readText } from './http'

/*
 * Open sources for courses that start from a topic: Wikipedia articles and arXiv abstracts, and the
 * PDFs of arXiv papers. For a video, YouTube says its title and length.
 * `websearch` finds pages on the whole web for a person who looks something up.
 * For all of these, only fixed hosts are called, with an address built here. `page` alone passes on a website that a person entered.
 */
export interface WebSource { title: string; url: string; text: string; kind: 'wikipedia' | 'arxiv' | 'wikibooks' | 'wikiversity' }
const AGENT = { 'User-Agent': 'akademiq/1.0 (https://akademiq.app; study app)' }
const MAX_PDF = 40 * 1024 * 1024, MAX_PAGE = 15 * 1024 * 1024
const get = (url: string, ms = 12_000) => fetch(url, { headers: AGENT, signal: AbortSignal.timeout(ms), cf: { cacheTtl: 86_400, cacheEverything: true } })

const plain = (s: string) => s.replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()
/** The entries of an arXiv answer. */
export function readAtom(xml: string): { id: string; title: string; text: string }[] {
  return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].flatMap(([, e]) => {
    const one = (tag: string) => plain(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`).exec(e)?.[1] ?? ''), id = /arxiv\.org\/abs\/(.+)$/.exec(one('id'))?.[1]
    return id && one('title') ? [{ id, title: one('title'), text: one('summary') }] : []
  })
}
/** Accepts an address or a bare number, old and new style. */
export function arxivId(s: string): string | null {
  const m = /^(?:(?:https?:\/\/)?(?:www\.|export\.)?arxiv\.org\/(?:abs|pdf|html)\/|arxiv:\s*)?(\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(v\d{1,2})?(?:\.pdf)?(?:[?#].*)?$/i.exec(s.trim())
  return m ? m[1] + (m[2] ?? '') : null
}

const WIKIS = { wikipedia: 'Wikipedia', wikibooks: 'Wikibooks', wikiversity: 'Wikiversity' }
async function wiki(q: string, lang: 'de' | 'en', kind: keyof typeof WIKIS = 'wikipedia', most = 2): Promise<WebSource[]> {
  const api = `https://${lang}.${kind}.org/w/api.php?format=json&formatversion=2&action=query&`
  const found = await (await get(`${api}list=search&srlimit=${most}&srsearch=${encodeURIComponent(q)}`)).json<{ query?: { search?: { pageid: number }[] } }>()
  // Full texts are only given out one article at a time.
  return (await Promise.all((found.query?.search ?? []).map(async ({ pageid }) => {
    const p = (await (await get(`${api}prop=extracts%7Cinfo&inprop=url&explaintext=1&pageids=${pageid}`)).json<{ query?: { pages?: { title: string; extract?: string; fullurl?: string }[] } }>()).query?.pages?.[0]
    return p?.extract && p.fullurl ? [{ title: `${p.title} (${WIKIS[kind]})`, url: p.fullurl, text: p.extract.slice(0, 40_000), kind }] : []
  }))).flat()
}
async function arxiv(q: string): Promise<WebSource[]> {
  const words = (q.match(/[\p{L}\d-]{2,}/gu) ?? []).slice(0, 8)
  if (!words.length) return []
  const xml = await (await get(`https://export.arxiv.org/api/query?sortBy=relevance&max_results=2&search_query=${encodeURIComponent(words.map(w => `all:${w}`).join(' AND '))}`)).text()
  return readAtom(xml).map(e => ({ title: `${e.title} (arXiv)`, url: `https://arxiv.org/abs/${e.id}`, text: e.text.slice(0, 3000), kind: 'arxiv' }))
}

export async function sources(url: URL): Promise<Response> {
  const q = (url.searchParams.get('q') ?? '').trim().slice(0, 200), lang = url.searchParams.get('lang') === 'de' ? 'de' : 'en', wide = url.searchParams.get('wide') === '1'
  if (!q) throw new HttpError(400, 'request')
  // English articles are usually fuller. The German one comes along for German courses.
  const all = await Promise.allSettled([wiki(q, 'en'), ...(lang === 'de' ? [wiki(q, 'de')] : []), ...(wide ? [wiki(q, 'en', 'wikibooks', 1), wiki(q, 'en', 'wikiversity', 1)] : []), arxiv(q)])
  for (const r of all) if (r.status === 'rejected') console.warn(JSON.stringify({ event: 'source', error: String(r.reason) }))
  return json(all.flatMap(r => (r.status === 'fulfilled' ? r.value : [])).map(s => (wide ? s : { ...s, text: s.text.slice(0, 16_000) })))
}

/** Only public names on the usual ports, never an address of numbers, a name inside a network, or this app itself. */
export function publicUrl(s: unknown): URL | null {
  try {
    const u = new URL(String(s)), h = u.hostname.toLowerCase()
    return /^https?:$/.test(u.protocol) && !u.port && !u.username && !u.password && h.length < 254 && /^(?:[a-z0-9-]+\.)+(?:[a-z]{2,}|xn--[a-z0-9-]+)$/.test(h) && !/(?:^|\.)(?:localhost|local|internal|lan|home|corp|test|akademiq\.app)$/.test(h) ? u : null
  } catch { return null }
}
export interface WebResult { title: string; url: string; snippet: string; domain: string }
const MOST_RESULTS = 10
const SIGNS: Record<string, string> = { lt: '<', gt: '>', quot: '"', apos: "'", amp: '&', nbsp: ' ', ndash: '\u2013', mdash: '\u2014', hellip: '\u2026' }
/** Marked words are joined again without a gap. Signs are decoded once, so that a written "&amp;lt;" stays what it was. */
const words = (s: string) => s.replace(/<[^>]+>/g, '').replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|(\w+));/gi, (all, d, x, name) => {
  if (name) return SIGNS[name.toLowerCase()] ?? all
  const n = d ? Number(d) : parseInt(x, 16)
  return n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : ' '
}).replace(/\s+/g, ' ').trim()
/** Only what `page` would open, and every address once. */
function tidy(list: { title: string; url: string; snippet: string }[]): WebResult[] {
  const seen = new Set<string>()
  return list.flatMap(r => {
    const u = publicUrl(r.url), title = r.title.slice(0, 200)
    if (!u || !title || seen.has(u.href)) return []
    seen.add(u.href)
    return [{ title, url: u.href, snippet: r.snippet.slice(0, 400), domain: u.hostname.replace(/^www\./, '') }]
  }).slice(0, MOST_RESULTS)
}
/** The address behind a link of DuckDuckGo. null: an ad, or a page of DuckDuckGo itself. */
function behind(href: string): string | null {
  try {
    const own = (u: URL) => /(?:^|\.)duckduckgo\.com$/.test(u.hostname), u = new URL(words(href), 'https://duckduckgo.com')
    if (!own(u)) return u.href
    const to = u.pathname === '/l/' ? u.searchParams.get('uddg') : null
    return to && !own(new URL(to)) ? to : null
  } catch { return null }
}
/** The results of the DuckDuckGo page without scripts. */
export function readDdg(html: string): WebResult[] {
  // Each piece reaches from one title to the next, so a result without a snippet never takes that of its neighbour.
  return tidy(html.split(/(?=<a\b[^>]*\bclass="result__a")/).slice(1).flatMap(part => {
    const [, tag, title] = /^(<a\b[^>]*>)([\s\S]*?)<\/a>/.exec(part) ?? [], url = tag && behind(/\bhref="([^"]*)"/.exec(tag)?.[1] ?? '')
    return url ? [{ title: words(title.replace(/<span class="result__type">[\s\S]*?<\/span>/, '')), url, snippet: words(/<(a|div|td)\b[^>]*\bclass="result__snippet"[^>]*>([\s\S]*?)<\/\1>/.exec(part)?.[2] ?? '') }] : []
  }))
}
/** The results of the Brave Web Search API. */
export function readBrave(d: unknown): WebResult[] {
  const list = (d as { web?: { results?: unknown } } | null)?.web?.results
  return Array.isArray(list) ? tidy(list.map(r => ({ title: words(String(r?.title ?? '')), url: String(r?.url ?? ''), snippet: words(String(r?.description ?? '')) }))) : []
}
async function brave(q: string, lang: 'de' | 'en', key: string): Promise<WebResult[]> {
  const r = await fetch(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(q)}&count=${MOST_RESULTS}&search_lang=${lang}`, { headers: { Accept: 'application/json', 'X-Subscription-Token': key }, signal: AbortSignal.timeout(8000) })
  if (!r.ok) { void r.body?.cancel(); throw new Error(`brave ${r.status}`) }
  return readBrave(await r.json())
}
async function ddg(q: string, lang: 'de' | 'en'): Promise<WebResult[]> {
  // If it asks for a person, it answers 202. That must not be kept.
  const r = await fetch(`https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}${lang === 'de' ? '&kl=de-de' : ''}`, { headers: { ...AGENT, Accept: 'text/html' }, signal: AbortSignal.timeout(8000), cf: { cacheEverything: true, cacheTtlByStatus: { '200': 3600, '201-599': -1 } } })
  if (r.status !== 200) { void r.body?.cancel(); throw new Error(`ddg ${r.status}`) }
  return readDdg(await r.text())
}
/** Searches the whole web: with Brave if there is a key, else with DuckDuckGo. If neither has anything, with Wikipedia and arXiv. */
export async function websearch(url: URL, env: Pick<Env, 'BRAVE_API_KEY'>): Promise<Response> {
  const query = (url.searchParams.get('q') ?? '').replace(/\s+/g, ' ').trim().slice(0, 200), lang = url.searchParams.get('lang') === 'de' ? 'de' : 'en', key = env.BRAVE_API_KEY
  if (!query) throw new HttpError(400, 'request')
  const failed = (e: unknown) => { console.warn(JSON.stringify({ event: 'websearch', error: String(e) })) }
  for (const [provider, ask] of [...(key ? [['brave', () => brave(query, lang, key)] as const] : []), ['ddg', () => ddg(query, lang)] as const]) {
    try { const results = await ask(); if (results.length) return json({ query, provider, results }) } catch (e) { failed(e) }
  }
  const all = await Promise.allSettled([wiki(query, lang, 'wikipedia', 5), arxiv(query)])
  for (const r of all) if (r.status === 'rejected') failed(r.reason)
  if (all.every(r => r.status === 'rejected')) throw new HttpError(502, 'nosearch')
  return json({ query, provider: 'fallback', results: tidy(all.flatMap(r => (r.status === 'fulfilled' ? r.value : [])).map(s => ({ title: s.title, url: s.url, snippet: s.text.replace(/\s+/g, ' ').trim().slice(0, 300) }))) })
}

/** Says where a page really was after all redirects, because its links count from there. */
const PAGE_URL = 'X-Page-Url'
const passOn = (body: BodyInit, at: string) => new Response(body, { headers: { 'Content-Type': 'application/octet-stream', 'Content-Disposition': 'attachment', 'Content-Security-Policy': "sandbox; default-src 'none'", 'Access-Control-Expose-Headers': PAGE_URL, [PAGE_URL]: at } })
/** The page as a browser shows it, for those that are empty without their scripts. The browser belongs to Cloudflare and has a few free minutes a day. */
async function rendered(u: URL, env: Pick<Env, 'BROWSER'>): Promise<Response> {
  if (!env.BROWSER) throw new HttpError(503, 'nobrowser')
  const r = await env.BROWSER.quickAction('content', { url: u.href, gotoOptions: { waitUntil: 'networkidle2', timeout: 25_000 }, bestAttempt: true, rejectResourceTypes: ['image', 'media', 'font'] }).catch(e => { console.warn(JSON.stringify({ event: 'browser', error: String(e) })); throw new HttpError(503, 'nobrowser') })
  if (!r.ok) { void r.body?.cancel(); throw new HttpError(r.status === 429 ? 503 : 502, r.status === 429 ? 'nobrowser' : 'nopage') }
  const d = await r.json<{ result?: unknown; meta?: { status?: number; finalUrl?: string } }>(), at = publicUrl(d.meta?.finalUrl ?? u.href)
  if (typeof d.result !== 'string' || !at || (d.meta?.status ?? 200) >= 400) throw new HttpError(502, 'nopage')
  return passOn(d.result, at.href)
}

/**
 * Passes on a website that a signed-in person entered. The app takes the words out of it. It is never sent as a page, so nothing in it can run here.
 * `file`: a file of a course that the page links to, of any kind but a page. `render`: the page after its scripts have run.
 */
export async function page(req: Request, env: Pick<Env, 'BROWSER'> = {}): Promise<Response> {
  if (req.method !== 'POST') throw new HttpError(405, 'method')
  let u: URL | null = null, file = false, render = false
  try { const d = JSON.parse(await readText(req, 4000)) as { url?: unknown; file?: unknown; render?: unknown }; u = publicUrl(d.url); file = d.file === true; render = d.render === true } catch (e) { if (e instanceof HttpError) throw e }
  if (render && u) return rendered(u, env)
  const most = file ? MAX_PDF : MAX_PAGE
  // Every step of a redirect has to be public too.
  for (let i = 0; i < 5; i++) {
    if (!u) throw new HttpError(400, 'address')
    const r: Response = await fetch(u.href, { headers: { ...AGENT, Accept: file ? '*/*' : 'text/html,application/pdf,text/plain' }, redirect: 'manual', signal: AbortSignal.timeout(file ? 60_000 : 20_000) }).catch(() => { throw new HttpError(502, 'nopage') })
    if ([301, 302, 303, 307, 308].includes(r.status)) { void r.body?.cancel(); u = publicUrl(new URL(r.headers.get('Location') ?? '', u).href); continue }
    const type = r.headers.get('Content-Type') ?? '', fits = file ? !/html/i.test(type) : /html|text\/(?:plain|markdown)|pdf/i.test(type)
    // Instead of a file that needs a sign-in, most sites send a page.
    if (!r.ok || !r.body || !fits) { void r.body?.cancel(); throw new HttpError(r.status === 404 ? 404 : 502, r.ok && file && !fits ? 'nofile' : r.status === 401 || r.status === 403 ? 'closed' : 'nopage') }
    if (Number(r.headers.get('Content-Length') ?? 0) > most) { void r.body.cancel(); throw new HttpError(413, 'size') }
    return passOn(r.body, u.href)
  }
  throw new HttpError(502, 'nopage')
}

export async function paper(url: URL, part: string | undefined): Promise<Response> {
  const id = arxivId(url.searchParams.get('id') ?? '')
  if (!id) throw new HttpError(400, 'request')
  if (part !== 'pdf') { const e = readAtom(await (await get(`https://export.arxiv.org/api/query?id_list=${encodeURIComponent(id)}`)).text())[0]; return json({ id, title: e?.title ?? '' }) }
  const r = await get(`https://arxiv.org/pdf/${id}`, 60_000)
  if (r.status === 404) throw new HttpError(404, 'nopaper')
  if (!r.ok || !r.body || !/pdf/.test(r.headers.get('Content-Type') ?? '')) throw new HttpError(502, 'nopaper')
  if (Number(r.headers.get('Content-Length') ?? 0) > MAX_PDF) throw new HttpError(413, 'size')
  return new Response(r.body, { headers: { 'Content-Type': 'application/pdf' } })
}

/** The title, channel and length of a public YouTube video. The length is not part of the official answer, so it can be missing (0): the app then asks for it. */
export async function video(url: URL): Promise<Response> {
  const id = url.searchParams.get('id') ?? ''
  if (!/^[\w-]{11}$/.test(id)) throw new HttpError(400, 'request')
  const page = `https://www.youtube.com/watch?v=${id}`
  const [info, seconds] = await Promise.all([
    get(`https://www.youtube.com/oembed?format=json&url=${encodeURIComponent(page)}`),
    get(page, 8000).then(async r => (r.ok ? Number(/"lengthSeconds":"(\d{1,6})"/.exec(await r.text())?.[1] ?? 0) : 0)).catch(() => 0),
  ])
  if ([400, 401, 403, 404].includes(info.status)) throw new HttpError(404, 'novideo')
  if (!info.ok) throw new HttpError(502, 'youtube')
  const d = await info.json<{ title?: string; author_name?: string }>()
  return json({ id, title: String(d.title ?? '').slice(0, 200) || 'YouTube video', channel: String(d.author_name ?? '').slice(0, 100), seconds })
}
