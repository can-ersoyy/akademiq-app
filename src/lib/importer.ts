import { BlobReader, BlobWriter, ZipReader, type Entry } from '@zip.js/zip.js'
import { bestSheet, classify, guessLang, lectureFolder, sheetByFolder, type Guess, type Sheet } from './classify'
import { backend } from './backend'
import { isPractice } from './course'
import * as db from './db'
import { follow, keepOld } from './match'
import { loadPdf } from './pdf'
import { photoToPdf } from './photo'
import { sortWithAi, type Draft } from './sorter'
import { workedOn } from './separate'
import { openFile } from './sync'
import { go } from './writer'
import { readText } from './pdftext'
import { findBands, introOf, splitProblems, type DocText } from './split'
import type { Category, CourseRec, FileRec } from './types'

export interface ZipInfo { title: string; moodleKey: string | null; stamp: string; size: number; files: { path: string; size: number }[] }
/** Files that somebody else already got, for example the Chrome extension from a Moodle course. Without a `moodleKey` they come from another website. */
export interface Sent { title: string; moodleKey: string | null; files: { path: string; blob: Blob }[] }
export interface ImportResult { courseId: string; added: number; changed: number; same: number; moved: number; /** Files the AI did not look at. */ byName?: number }

const SKIP = /(^|\/)(__MACOSX\/|\._|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/
const MIME: Record<string, string> = {
  pdf: 'application/pdf', html: 'text/html', htm: 'text/html', txt: 'text/plain', md: 'text/plain', csv: 'text/plain', m: 'text/plain', py: 'text/plain', java: 'text/plain', c: 'text/plain', cpp: 'text/plain', h: 'text/plain', r: 'text/plain', tex: 'text/plain',
  json: 'application/json', ipynb: 'application/x-ipynb+json', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp',
  // Code and configuration of programming courses, shown as text.
  ...Object.fromEntries('zig tla cfg rs ts tsx js jsx mjs cjs hs sql go sh bash zsh yaml yml toml xml css scss hpp cc cxx hh rb php swift kt scala lua pl ml mli ex exs erl clj jl f90 asm s v sv vhd makefile cmake nix dockerfile ini conf env diff patch log'.split(' ').map(e => [e, 'text/plain'])),
  mp4: 'video/mp4', m4v: 'video/mp4', fv4: 'video/mp4', f4v: 'video/mp4', flv: 'video/x-flv', webm: 'video/webm', mov: 'video/quicktime', mkv: 'video/x-matroska', avi: 'video/x-msvideo', wmv: 'video/x-ms-wmv', mpeg: 'video/mpeg', mpg: 'video/mpeg', ogv: 'video/ogg',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', aac: 'audio/aac', zip: 'application/zip',
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('')
export const sha256 = async (b: BufferSource) => hex(await crypto.subtle.digest('SHA-256', b))
export const shortId = async (s: string) => (await sha256(new TextEncoder().encode(s))).slice(0, 20)
/** Videos stay where they are: the course only gets a note that leads to them. */
const VIDEO = /\.(mp4|m4v|webm|mov|mkv|avi|wmv|mpe?g)$/i
type FileEntry = Extract<Entry, { directory: false }>
const text = async (e: FileEntry) => (await e.getData(new BlobWriter())).text()

async function entriesOf(blob: Blob): Promise<FileEntry[]> {
  const all = await new ZipReader(new BlobReader(blob)).getEntries()
  return all.filter((e): e is FileEntry => !e.directory && !SKIP.test(e.filename))
}

export const isZip = (f: File) => /\.(zip|imscc)$/i.test(f.name) || /zip/.test(f.type)
const LOOSE = 'Added files'

/** What a selection of files holds: zips from Moodle, other zips and single files, mixed as you like. */
export async function readSelection(files: File[]): Promise<ZipInfo & { moodle: boolean }> {
  const out: ZipInfo & { moodle: boolean } = { title: '', moodleKey: null, stamp: '', size: 0, files: [], moodle: false }
  for (const f of files) {
    if (!isZip(f)) { out.size += f.size; out.files.push({ path: f.name.normalize('NFC'), size: f.size }); continue }
    const i = await readZipInfo(f)
    out.size += i.size; out.files.push(...i.files)
    if (i.moodleKey && !out.moodleKey) { out.moodleKey = i.moodleKey; out.title = i.title; out.moodle = true }
    else if (!out.title && files.length === 1) { out.title = i.title; out.moodle = i.files.length > 20 }
  }
  return out
}

/** Course name and Moodle address, from the index page Moodle puts into the zip. */
export async function readZipInfo(file: File): Promise<ZipInfo> {
  let list: FileEntry[]
  try { list = await entriesOf(file) } catch { throw new Error('This file is not a readable zip. Download the course from Moodle again and choose the .zip file.') }
  let title = file.name.replace(/\.zip$/i, '').replace(/__\d{8}_\d{4}$/, '').replace(/[_]+/g, ' ').trim()
  let moodleKey: string | null = null
  const index = list.find(e => /^[^/]*index\.html$/i.test(e.filename))
  if (index && index.uncompressedSize < 5e6) {
    const doc = new DOMParser().parseFromString(await text(index), 'text/html')
    const h1 = doc.querySelector('h1')?.textContent?.trim()
    if (h1) title = h1
    const link = [...doc.querySelectorAll('a')].map(a => a.getAttribute('href') ?? '').find(h => /course\/view\.php\?id=\d+/.test(h))
    // A relative link names no university, and must not stop the import.
    if (link) try { const u = new URL(link); moodleKey = `${u.host}/${u.searchParams.get('id')}` } catch { /* no address */ }
  }
  const sizeOf = (e: FileEntry) => (VIDEO.test(e.filename) ? 0 : e.uncompressedSize)
  return { title: title.slice(0, 200), moodleKey, stamp: /(\d{8})_\d{4}\.zip$/i.exec(file.name)?.[1] ?? '', size: list.reduce((n, e) => n + sizeOf(e), 0), files: list.map(e => ({ path: e.filename.normalize('NFC'), size: sizeOf(e) })) }
}

interface Item { path: string; blob: Blob; mime: string; video?: boolean }

const escaped = (t: string) => t.replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`)
/** Takes the place of a video. An ordinary page, so that older versions of the app can show it too. */
function videoNote(path: string, page: string): Item {
  const name = escaped(path.split('/').pop()!)
  const html = `<!doctype html><meta charset="utf-8"><title>${name}</title><p>This video is not stored in akademiq. ${page ? `<a href="${escaped(page)}">Watch “${name}” on the page of your university</a>` : 'Watch it on the page of your university.'}</p>`
  return { path, blob: new Blob([html], { type: 'text/html' }), mime: 'text/html', video: true }
}
const pageOf = (moodleKey?: string | null) => { const [host, id] = moodleKey?.split('/') ?? []; return host && id ? `https://${host}/course/view.php?id=${encodeURIComponent(id)}` : '' }

const extOf = (path: string) => /\.([a-z0-9]{1,10})$/i.exec(path)?.[1].toLowerCase() ?? ''
/** What a file is, judged by its name. `Makefile` and `Dockerfile` come without an ending. */
export const mimeOf = (path: string): string => MIME[extOf(path) || (/(^|\/)(makefile|dockerfile)$/i.exec(path)?.[2].toLowerCase() ?? '')] ?? 'application/octet-stream'
/** Moodle can cut the `.pdf` off a long name: a file of unknown kind that starts like a PDF is one. */
export async function detectMime(blob: Blob, mime: string): Promise<string> {
  if (mime !== 'application/octet-stream' || blob.size < 5) return mime
  return (await blob.slice(0, 5).text()) === '%PDF-' ? 'application/pdf' : mime
}
const tidy = (path: string) => path.normalize('NFC').replace(/\\/g, '/').split('/').filter(p => p && p !== '..' && p !== '.').join('/')
async function* unpack(file: Blob, page: string, prefix = '', depth = 0, skip = new Set<string>()): AsyncGenerator<{ item: Item; at: number; of: number }> {
  const list = await entriesOf(file)
  for (let i = 0; i < list.length; i++) {
    const e = list[i]
    if (skip.has(e.filename.normalize('NFC'))) continue
    const inner = tidy(e.filename)
    if (!inner || (!prefix && /^index\.html$/i.test(inner))) continue
    // Not even opened: one lecture recording can be larger than the memory of a phone.
    if (VIDEO.test(inner)) { yield { item: videoNote(prefix + inner, page), at: i, of: list.length }; continue }
    const blob = await e.getData(new BlobWriter(mimeOf(inner)))
    for await (const item of unfold(prefix + inner, blob, page, depth)) yield { item, at: i, of: list.length }
  }
}
/** One file of a Moodle course as it is stored: folders that arrive as a zip become their files, notebooks get their ending. */
async function* unfold(path: string, blob: Blob, page: string, depth = 0): AsyncGenerator<Item> {
  const ext = extOf(path)
  // Moodle folders arrive as .imscc or as a zip without an ending: unpack those as well.
  if (depth < 2 && (['zip', 'imscc'].includes(ext) || !MIME[ext])) {
    const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer())
    if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && !['docx', 'xlsx', 'pptx', 'jar', 'odt'].includes(ext)) {
      const folder = path.replace(/\.(zip|imscc)$/i, '')
      const stem = folder.split('/').pop()!
      let ok = false
      try { for await (const x of unpack(blob, page, folder + '/', depth + 1)) { ok = true; yield { ...x.item, path: x.item.path.replace(`${folder}/${stem}/`, `${folder}/`) } } } catch { ok = false }
      if (ok) return
    }
  }
  let mime = await detectMime(blob, blob.type)
  if (mime !== blob.type) blob = new Blob([blob], { type: mime })
  if (ext === 'json' && blob.size < 2e7) { const t = await blob.text(); if (/"nbformat"\s*:/.test(t)) { mime = MIME.ipynb; blob = new Blob([t], { type: mime }); path = path.replace(/\.json$/i, '.ipynb') } }
  yield { path, blob, mime }
}

const TEXT_FOR = new Set(['exercise', 'exam', 'solution', 'hint'])

/** Reads a PDF's text and splits it into problems. Scans and broken files simply stay whole. */
export async function splitFile(blob: Blob): Promise<Pick<FileRec, 'markers' | 'bands' | 'intro'> & { doc: DocText }> {
  const pdf = await loadPdf(blob)
  try {
    const doc = await readText(pdf)
    const bands = findBands(doc)
    const markers = splitProblems(doc, bands)
    return { markers, bands, intro: introOf(doc, markers, bands), doc }
  } finally { void pdf.loadingTask.destroy() }
}

/** A course without files yet. They can be added at any time. */
export async function emptyCourse(title: string, info: string, lang: 'de' | 'en'): Promise<string> {
  const id = 'c' + (await shortId(crypto.randomUUID())), now = Date.now()
  await db.put('course', { id, title, lang, info, moodleKey: null, createdAt: now, importedAt: now, ai: true })
  return id
}

interface Arrived { item: Item; part: number; loose: boolean }
/** All files of the selection. Single files go into a folder of their own, photos become PDFs. */
async function* collect(files: File[], skip: Set<string>, page: string): AsyncGenerator<Arrived> {
  for (let i = 0; i < files.length; i++) {
    const f = files[i], share = 1 / files.length
    if (isZip(f)) {
      const loose = !(await readZipInfo(f)).moodleKey
      for await (const x of unpack(f, page, '', 0, skip)) yield { item: x.item, part: (i + x.at / x.of) * share, loose }
      continue
    }
    if (skip.has(f.name.normalize('NFC'))) continue
    const inFolder = f.webkitRelativePath?.split('/').slice(0, -1).join('/')
    let path = `${inFolder || LOOSE}/${f.name.normalize('NFC').replace(/[/\\]/g, '_')}`, blob: Blob = f
    let mime = mimeOf(f.name)
    if (mime === 'application/octet-stream') mime = await detectMime(f, f.type || mime)
    if (/^image\/(jpeg|png|webp)$/.test(mime)) try { blob = await photoToPdf(f); mime = blob.type; path = path.replace(/\.[a-z0-9]+$/i, '.pdf') } catch { /* stays a picture */ }
    // Copied right away, because a picked file can disappear, for example from a cloud folder.
    yield { item: { path, blob: new Blob([await blob.arrayBuffer()], { type: mime }), mime }, part: i * share, loose: true }
  }
}

interface Found { path: string; sha: string; size: number; mime: string; loose: boolean; video?: boolean }
/**
 * An import whose files are stored, but not all looked into yet. It is kept on the device until the last step,
 * so that closing the app in between loses nothing.
 */
interface Job {
  at: number
  items: Found[]
  /** Paths that still have to be looked into. */
  left: string[]
  /** What was only a guess for a new course: its name, if nobody gave one, and its language. */
  guess: { title?: string; lang?: 'de' | 'en' }
  about: string
  types?: Map<string, Category>
}
const jobKey = (courseId: string) => `import:${courseId}`
const jobOf = (courseId: string) => db.meta<Job | null>(jobKey(courseId))
/** Courses that this window is importing into right now. */
const active = new Set<string>()
type Step = (label: string, part: number) => void
/** Stops if another account was opened meanwhile: files of one person must not end up with another. */
function guard() { const me = db.account(); return () => { if (db.account() !== me) throw new Error('You signed in or out while the files were added. Add them again.') } }

/**
 * Creates a course from files, or adds them to one. First everything is stored and sorted by names and folders:
 * from then on the course is there. After that the PDFs are read, and the AI looks into files whose names say little.
 */
export async function importFiles(selection: File[], into: CourseRec | null, step: Step, skip = new Set<string>(), wish = '', ai = true, extra: { info?: string; lang?: 'de' | 'en'; types?: Map<string, Category> } = {}): Promise<ImportResult> {
  step('Opening the files', 0)
  const same = guard(), info = await readSelection(selection)
  const items = await keep(collect(selection, skip, pageOf(into?.moodleKey ?? info.moodleKey)), step, same)
  const courseId = into?.id ?? (info.moodleKey ? 'c' + (await shortId(info.moodleKey)) : (await unfinished(items)) ?? 'c' + (await shortId(crypto.randomUUID())))
  return sort(courseId, items, { moodle: info.moodle, moodleKey: info.moodleKey, title: wish || info.title, ai, ...extra }, step, same)
}

/** Without `www.`: the zip and the address bar do not always name a university the same way. */
export const sameMoodle = (a?: string | null, b?: string | null) => !!a && !!b && a.toLowerCase().replace(/^www\./, '') === b.toLowerCase().replace(/^www\./, '')

/**
 * The same for files of a Moodle course that are already here. Often only some of the course is sent: what is there
 * keeps its place and order, and nothing is moved or taken away.
 */
export async function importSent(sent: Sent, into: CourseRec | null, step: Step, skip = new Set<string>(), ai = true): Promise<ImportResult> {
  step('Opening the files', 0)
  const same = guard(), items = await keep(open(sent, skip, pageOf(into?.moodleKey ?? sent.moodleKey)), step, same)
  let courseId = into?.id
  if (!courseId) {
    courseId = (sent.moodleKey ? null : await unfinished(items)) ?? 'c' + (await shortId(sent.moodleKey ?? crypto.randomUUID()))
    // Somebody who already has this course and still asks for a new one gets a new one.
    const there = await db.get('course', courseId)
    if (there && !there.deleted && !(await jobOf(courseId))) courseId = 'c' + (await shortId(crypto.randomUUID()))
  }
  return sort(courseId, items, { moodle: true, partial: true, moodleKey: sent.moodleKey, title: sent.title, ai }, step, same)
}
async function* open(sent: Sent, skip: Set<string>, page: string): AsyncGenerator<Arrived> {
  for (const [i, f] of sent.files.entries()) {
    const path = tidy(f.path), part = i / sent.files.length
    if (!path || SKIP.test(path) || skip.has(f.path)) continue
    if (VIDEO.test(path)) { yield { item: videoNote(path, page), part, loose: false }; continue }
    for await (const item of unfold(path, new Blob([f.blob], { type: mimeOf(path) }), page)) yield { item, part, loose: false }
  }
}

/** Stores the contents of all files. Nothing belongs to a course yet. */
async function keep(files: AsyncIterable<Arrived>, step: Step, same: () => void): Promise<Found[]> {
  const items: Found[] = [], paths = new Set<string>()
  for await (const { item, part, loose } of files) {
    if (paths.has(item.path)) continue
    paths.add(item.path)
    step(item.path.split('/').pop()!, 0.35 * part)
    const sha = await sha256(await item.blob.arrayBuffer())
    same()
    if (!(await db.getBlob(sha))) await db.putBlob(sha, item.blob)
    items.push({ path: item.path, sha, size: item.blob.size, mime: item.mime, loose, ...(item.video ? { video: true } : {}) })
  }
  if (!items.length) throw new Error('There are no files to add.')
  same()
  return items
}
async function sort(courseId: string, items: Found[], about: About, step: Step, same: () => void): Promise<ImportResult> {
  active.add(courseId)
  try {
    return await alone(courseId, false, async () => {
      const result = await shelve(courseId, items, about, same)
      await finish(courseId, step, same, result)
      return result
    }) as ImportResult
  } finally { active.delete(courseId); go() }
}
/** Only one window sorts the files of a course. `now`: do nothing if another one is at it. */
const alone = async <T>(courseId: string, now: boolean, run: () => Promise<T>): Promise<T | undefined> => (navigator.locks ? navigator.locks.request(`akademiq-${jobKey(courseId)}`, { ifAvailable: now }, async l => (l ? run() : undefined)) : run())

/** Goes on with an import that was interrupted. Does nothing if there is none, or if it runs in this window. */
export async function continueImport(courseId: string): Promise<void> {
  const same = guard(), course = (await jobOf(courseId)) && await db.get('course', courseId)
  if (!course || course.deleted || active.has(courseId)) return
  active.add(courseId)
  try {
    await alone(courseId, true, async () => {
      const job = await jobOf(courseId)
      same()
      if (job) await db.setMeta(jobKey(courseId), { ...job, at: Date.now() })
      await finish(courseId, () => {}, same, { courseId, added: 0, changed: 0, same: 0, moved: 0 })
    })
    // The AI waits until the files of a course are sorted.
  } finally { active.delete(courseId); go() }
}

/** The course that an interrupted import of the same files had begun. Adding them again then goes on there. */
async function unfinished(items: Found[]): Promise<string | undefined> {
  const all = (l: Found[]) => l.map(i => i.sha).sort().join(), mine = all(items)
  for (const c of await db.list('course')) { const j = c.deleted ? null : await jobOf(c.id); if (j && !active.has(c.id) && all(j.items) === mine) return c.id }
}

const needsText = (i: Found, g: Guess) => i.mime === 'application/pdf' && (i.loose || TEXT_FOR.has(g.category) || !g.sure)
/** `partial`: only some files of the course, so they say nothing about the order or place of the others. */
interface About { moodle: boolean; partial?: boolean; moodleKey: string | null; title: string; ai: boolean; info?: string; lang?: 'de' | 'en'; types?: Map<string, Category> }
/** Stores the course and its files, sorted by names and folders. A file with a new version keeps the old one until the new one was read. */
async function shelve(courseId: string, items: Found[], about: About, same: () => void): Promise<ImportResult> {
  const known = await db.list('file', courseId), byPath = new Map(known.filter(f => !f.replacedBy).map(f => [f.path, f])), paths = new Set(items.map(i => i.path)), ids = new Set(known.map(f => f.id))
  const have = await db.blobKeys(), cloud = new Set((await db.list('blob')).filter(b => b.parts > 0).map(b => b.id))
  const result: ImportResult = { courseId, added: 0, changed: 0, same: 0, moved: 0 }
  const fresh: FileRec[] = [], moved = new Map<string, Partial<FileRec>>(), left = new Set<string>(), before = await jobOf(courseId)
  // A Moodle zip brings its own order. Single files, and some files of a course, go to the end.
  let order = about.moodle && !about.partial ? 0 : Math.max(-1, ...known.map(f => f.order)) + 1
  for (const it of items) {
    const parts = it.path.split('/'), name = parts.pop()!, folder = parts.join('/'), guess = classify(it.path, it.mime === 'application/pdf')
    if (it.loose) {
      const twin = known.find(f => f.sha === it.sha && !f.replacedBy) ?? fresh.find(f => f.sha === it.sha)
      if (twin) { result.same++; if (twin.deleted) moved.set(twin.id, { deleted: false }); if (before?.left.includes(twin.path)) left.add(twin.path); continue }
    }
    let old = byPath.get(it.path)
    // The same file under a new name or in a new folder keeps its problems and handwriting.
    if (!old) {
      old = known.find(f => f.sha === it.sha && !f.replacedBy && !paths.has(f.path) && !moved.has(f.id))
      // Its own place may just not have been sent, so it stays where it is.
      if (old && about.partial) { result.same++; if (old.deleted) moved.set(old.id, { deleted: false }); continue }
      if (old) result.moved++
    }
    // Videos that an earlier version of the app stored stay as they are.
    const stored = !!old && !!it.video && /^video\//.test(old.mime) && (have.has(old.sha) || cloud.has(old.sha))
    if (old && (old.sha === it.sha || stored)) {
      const at = about.partial ? old.order : order++
      if (old.path !== it.path || old.order !== at || old.deleted) moved.set(old.id, { path: it.path, name: old.path === it.path ? old.name : name, folder, order: at, deleted: false })
      if (before?.left.includes(it.path)) left.add(it.path)
      result.same++
      continue
    }
    if (old) { result.changed++; if (!about.partial) order++; left.add(it.path); continue }
    let id = 'f' + (await shortId(`${courseId}|${it.path}`))
    while (ids.has(id)) id += 'x'
    ids.add(id)
    fresh.push({ id, courseId, path: it.path, name, folder, order: order++, sha: it.sha, size: it.size, mime: it.mime, category: guess.category, forId: null, markers: [], bands: [] })
    if (needsText(it, guess)) left.add(it.path)
    result.added++
  }
  const kept = known.filter(f => !f.deleted && !f.replacedBy).map(f => ({ ...f })), was = new Map(kept.map(f => [f.id, f.forId]))
  matchAll([...fresh, ...kept])
  // A sheet that was just added may be the one an older solution was waiting for.
  for (const f of kept) if (f.forId !== was.get(f.id)) moved.set(f.id, { ...moved.get(f.id), forId: f.forId })

  const old = await db.get('course', courseId), live = old && !old.deleted ? old : null, now = Date.now()
  const lang = about.lang ?? old?.lang ?? guessLang(items.map(i => i.path.split('/').pop()).join(' ')), title = about.title || before?.guess.title || 'New course'
  const guess: Job['guess'] = live ? before?.guess ?? {} : { ...(about.title ? {} : { title }), ...(about.lang ? {} : { lang }) }
  // Written first: from here on the import can be continued.
  same()
  await db.setMeta(jobKey(courseId), { at: now, items: [...(before?.items.filter(i => before.left.includes(i.path) && !paths.has(i.path)) ?? []), ...items], left: [...new Set([...(before?.left.filter(p => !paths.has(p)) ?? []), ...left])], guess, about: about.title || live?.title || '', types: about.types } satisfies Job)
  if (fresh.length) await db.put('file', ...fresh)
  for (const [id, change] of moved) { same(); await db.update('file', id, f => ({ ...f!, ...change })) }
  same()
  if (live) await db.update('course', courseId, c => ({ ...c!, ...(about.title && before?.guess.title === c!.title ? { title: about.title } : {}), lang: about.lang ?? c!.lang, moodleKey: c!.moodleKey ?? about.moodleKey, ai: about.ai ? true : c!.ai, info: about.info ?? c!.info, importedAt: now }))
  else await db.put('course', { id: courseId, title, lang, moodleKey: old?.moodleKey ?? about.moodleKey, ai: about.ai, info: about.info ?? old?.info, createdAt: old?.createdAt ?? now, importedAt: now, position: old?.position, deleted: false })
  return result
}

type Split = Awaited<ReturnType<typeof splitFile>>
type Drafted = Draft & { split: Split | null }
/** Looks into the files that `shelve` stored. Every file is saved by itself, so this can stop and start again anywhere. */
async function finish(courseId: string, step: Step, same: () => void, result: ImportResult): Promise<void> {
  const job = await jobOf(courseId)
  if (!job) return
  const drafts: Drafted[] = [], samples: string[] = [], waiting = new Set(job.left)
  let inked: Set<string> | null = null, worked: Set<string> | null = null, saved = Date.now()
  const known = await db.list('file', courseId), idAt = new Map(known.filter(f => !f.replacedBy).map(f => [f.path, f.id]))
  const todo = job.items.filter(i => waiting.has(i.path) && idAt.has(i.path))
  for (const [n, it] of todo.entries()) {
    step(it.path.split('/').pop()!, 0.35 + (0.45 * n) / todo.length)
    const isPdf = it.mime === 'application/pdf', id = idAt.get(it.path)!
    let guess = classify(it.path, isPdf), split: Split | null = null
    const sure = guess.sure
    if (needsText(it, guess) || (isPdf && TEXT_FOR.has((await db.get('file', id))?.category ?? 'other'))) try {
      split = await splitFile((await db.getBlob(it.sha))!)
      if (!sure) guess = classify(it.path, true, { landscape: split.doc.landscape, text: split.doc.lines.slice(0, 12).map(l => l.text).join(' ') })
      if (samples.length < 12) samples.push(split.doc.lines.slice(0, 80).map(l => l.text).join(' '))
    } catch { split = null }
    // Read again if it was changed at the same moment, for example in another window.
    for (let round = 0; round < 3; round++) {
      same()
      const old = await db.get('file', id)
      if (!old || old.deleted) break
      const changed = old.sha !== it.sha
      if (changed) {
        inked ??= new Set([...(await db.list('ink', courseId)).filter(i => i.strokes.length && i.id.startsWith('p:')).map(i => i.id.split(':')[2]), ...(await db.list('attempt', courseId)).filter(a => !a.deleted).map(a => a.file.sha)])
        worked ??= await workedOn(courseId)
      }
      const mine = changed && [...worked!].some(k => k.startsWith(`${id}/`))
      // What a person or the AI decided stays, and so does the type of a sheet that somebody already works on.
      const fixed = !!(old.sortedByHand || (old.sortedByAi && !it.loose) || mine), category = fixed ? old.category : guess.category
      const next: Pick<FileRec, 'markers' | 'bands' | 'intro' | 'whole' | 'splitByHand'> = { markers: [], bands: split?.bands ?? [], intro: undefined }
      if (split && TEXT_FOR.has(category)) Object.assign(next, { markers: split.markers, intro: split.intro })
      if (changed) {
        const keep = old.markers.length || mine ? await carryOver(old, it.sha, next, split?.doc ?? null, worked!, known.filter(f => f.replacedBy === id)) : null
        if (keep) Object.assign(next, keep.next)
        // The earlier version stays next to the new one while something still belongs to it.
        if (inked!.has(old.sha) || keep?.old) await db.put('file', { ...old, id: `${old.id}~${old.sha.slice(0, 8)}`, name: old.name.replace(/(\.[a-z0-9]+)?$/i, ' (earlier version)$1'), category: 'supplement', forId: old.id, sortedByHand: true, replacedBy: old.id })
      }
      let done = false
      const stay = JSON.stringify([old.sha, old.markers, old.sortedByHand, old.category, old.splitByHand])
      await db.update('file', id, f => {
        done = !!f && JSON.stringify([f.sha, f.markers, f.sortedByHand, f.category, f.splitByHand]) === stay
        if (!done) return f!
        if (!changed && (f!.markers.length || f!.splitByHand)) return { ...f!, category }
        return { ...f!, sha: it.sha, size: it.size, mime: it.mime, category, sortedByAi: fixed ? f!.sortedByAi : undefined, splitTried: undefined, splitByHand: undefined, whole: undefined, ...next }
      })
      if (!done) continue
      const rec = (await db.get('file', id))!
      if (isPdf && !fixed && (it.loose || !sure)) drafts.push({ rec, doc: split?.doc ?? null, split: split && { ...split, ...(changed ? { markers: next.markers } : {}) } }); else waiting.delete(it.path)
      break
    }
    if (Date.now() - saved > 3000) { saved = Date.now(); same(); await db.setMeta(jobKey(courseId), { ...job, at: saved, left: [...waiting] }) }
  }

  const files = await db.list('file', courseId), before = new Map(drafts.map(d => [d.rec.id, JSON.stringify(d.rec.markers)]))
  let named = ''
  if (drafts.length) named = await lookInside(drafts, files, samples, job.about, p => step('AI is sorting the files', 0.8 + 0.15 * p), result)
  // Types that the person chose for single files win over what the AI thinks.
  for (const d of drafts) {
    const chosen = job.types?.get(d.rec.path.slice(LOOSE.length + 1).replace(/\.[a-z0-9]+$/i, ''))
    if (!chosen || chosen === d.rec.category) continue
    const split = TEXT_FOR.has(chosen) ? d.split : null
    Object.assign(d.rec, { category: chosen, sortedByAi: true, markers: split?.markers ?? [], intro: split?.intro, forId: ['solution', 'hint', 'supplement'].includes(chosen) ? d.rec.forId : null })
  }
  for (const { rec } of drafts) {
    same()
    await db.update('file', rec.id, f => {
      if (!f || f.sha !== rec.sha || f.sortedByHand) return f!
      const borders = !f.splitByHand && JSON.stringify(f.markers) === before.get(rec.id) ? { markers: rec.markers, intro: rec.intro } : {}
      return { ...f, name: rec.name, category: rec.category, forId: rec.forId, sortedByAi: rec.sortedByAi, ...borders }
    })
  }

  step('Matching solutions', 0.96)
  const all = (await db.list('file', courseId)).filter(f => !f.deleted && !f.replacedBy && f.category !== 'note'), was = new Map(all.map(f => [f.id, `${f.category} ${f.forId}`]))
  matchAll(all)
  for (const f of all) if (`${f.category} ${f.forId}` !== was.get(f.id)) { same(); await db.update('file', f.id, x => (`${x!.category} ${x!.forId}` === was.get(f.id) && !x!.sortedByHand ? { ...x!, category: f.category, forId: f.forId } : x!)) }
  const { title, lang } = job.guess
  same()
  if ((title && named) || (lang && samples.length)) await db.update('course', courseId, c => ({ ...c!, ...(named && c!.title === title ? { title: named } : {}), ...(samples.length && c!.lang === lang ? { lang: guessLang(samples.join(' ')) } : {}) }))
  await db.setMeta(jobKey(courseId), null)
  step('Done', 1)
}

/** What of an earlier version of a sheet goes on in the new one. `old`: the earlier version has to stay as well. */
async function carryOver(old: FileRec, sha: string, now: Pick<FileRec, 'markers' | 'bands'>, doc: DocText | null, worked: Set<string>, earlier: FileRec[]): Promise<{ next: Partial<FileRec>; old: boolean }> {
  const docs = new Map<string, DocText | null>([[sha, doc]])
  for (const s of new Set([old.sha, ...old.markers.flatMap(m => m.was?.sha ?? [])])) if (!docs.has(s)) docs.set(s, await openFile(s).then(splitFile).then(x => x.doc, () => null))
  const from = { sha: old.sha, markers: old.markers, bands: old.bands, doc: docs.get(old.sha) ?? null }
  const { markers, lost } = follow(from, { sha, markers: now.markers, bands: now.bands, doc }, !!old.splitByHand, new Set(earlier.flatMap(f => f.markers.map(m => m.id))), s => docs.get(s) ?? null)
  const stay = keepOld(lost.filter(m => worked.has(`${old.id}/${m.id}`) || (old.splitByHand && !m.was)), from, now.bands), all = worked.has(`${old.id}/all`)
  // A sheet that is a page of its own, or that has nothing but old problems now, can still be opened as a whole.
  const whole = old.whole || (all && markers.length > 0) || (stay.length > 0 && !markers.length)
  return { next: { markers: [...markers, ...stay], ...(whole ? { whole: true } : {}), ...(old.splitByHand && markers.length ? { splitByHand: true } : {}) }, old: stay.length > 0 || all }
}

/** Applies what the AI says about files. If it cannot answer now, names and folders decide. */
async function lookInside(drafts: Drafted[], files: FileRec[], samples: string[], title: string, step: (p: number) => void, result: ImportResult): Promise<string> {
  if (!backend.signedIn()) { result.byName = drafts.length; return '' }
  step(0)
  const sheets = files.filter(f => !f.deleted && !f.replacedBy && (f.category === 'exercise' || f.category === 'exam') && !isPractice(f) && !drafts.some(d => d.rec.id === f.id))
  try {
    const { course, found } = await sortWithAi(guessLang(samples.join(' ')), title, drafts, sheets, step)
    for (const d of drafts) {
      const v = found.get(d.rec.id)
      if (!v) { result.byName = (result.byName ?? 0) + 1; continue }
      const linked = ['solution', 'hint', 'supplement'].includes(v.category), split = TEXT_FOR.has(v.category) ? d.split : null
      Object.assign(d.rec, { category: v.category, forId: linked ? v.sheet : null, sortedByAi: true, markers: split?.markers ?? [], intro: split?.intro })
      if (v.title) d.rec.name = v.title + (/\.[a-z0-9]+$/i.exec(d.rec.name)?.[0] ?? '')
    }
    return course
  } catch { result.byName = drafts.length; return '' }
}

/** Gives every solution, hint and handout its sheet. Leaves alone what was set by hand. */
export function matchAll(files: FileRec[]) {
  const sheets: Sheet[] = files.filter(f => (f.category === 'exercise' || f.category === 'exam') && !isPractice(f))
  for (const f of files) {
    if (f.sortedByHand || (f.sortedByAi && (f.forId || !['solution', 'hint', 'supplement'].includes(f.category)))) continue
    if (f.category === 'solution' || f.category === 'hint' || f.category === 'supplement') f.forId = bestSheet(f, sheets, f.category)?.id ?? (f.category === 'supplement' ? sheetByFolder(f.folder, sheets) : null)
    else f.forId = null
    // "Lösung der Zustandsgleichungen" among lecture handouts is a topic, not the solution of a sheet.
    if (f.category === 'solution' && !f.forId && lectureFolder(f.folder)) f.category = 'lecture'
  }
}
