import { BlobReader, BlobWriter, ZipReader, type Entry } from '@zip.js/zip.js'
import { bestSheet, classify, guessLang, lectureFolder, sheetByFolder, type Sheet } from './classify'
import * as db from './db'
import { loadPdf } from './pdf'
import { readText } from './pdftext'
import { findBands, introOf, splitProblems, type DocText } from './split'
import type { CourseRec, FileRec, InkRec } from './types'

export interface ZipInfo { title: string; moodleKey: string | null; stamp: string }
export interface ImportResult { courseId: string; added: number; changed: number; same: number; moved: number }

const SKIP = /(^|\/)(__MACOSX\/|\._|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/
const MIME: Record<string, string> = {
  pdf: 'application/pdf', html: 'text/html', htm: 'text/html', txt: 'text/plain', md: 'text/plain', csv: 'text/plain', m: 'text/plain', py: 'text/plain', java: 'text/plain', c: 'text/plain', cpp: 'text/plain', h: 'text/plain', r: 'text/plain', tex: 'text/plain',
  json: 'application/json', ipynb: 'application/x-ipynb+json', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp',
  mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime', mp3: 'audio/mpeg', m4a: 'audio/mp4', zip: 'application/zip',
}

const hex = (b: ArrayBuffer) => [...new Uint8Array(b)].map(x => x.toString(16).padStart(2, '0')).join('')
const sha256 = async (b: BufferSource) => hex(await crypto.subtle.digest('SHA-256', b))
const shortId = async (s: string) => (await sha256(new TextEncoder().encode(s))).slice(0, 20)
type FileEntry = Extract<Entry, { directory: false }>
const text = async (e: FileEntry) => (await e.getData(new BlobWriter())).text()

async function entriesOf(blob: Blob): Promise<FileEntry[]> {
  const all = await new ZipReader(new BlobReader(blob)).getEntries()
  return all.filter((e): e is FileEntry => !e.directory && !SKIP.test(e.filename))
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
    if (link) { const u = new URL(link); moodleKey = `${u.host}/${u.searchParams.get('id')}` }
  }
  return { title: title.slice(0, 200), moodleKey, stamp: /(\d{8})_\d{4}\.zip$/i.exec(file.name)?.[1] ?? '' }
}

interface Item { path: string; blob: Blob; mime: string }

async function* unpack(file: Blob, prefix = '', depth = 0): AsyncGenerator<{ item: Item; at: number; of: number }> {
  const list = await entriesOf(file)
  for (let i = 0; i < list.length; i++) {
    const e = list[i]
    const inner = e.filename.normalize('NFC').replace(/\\/g, '/').split('/').filter(p => p && p !== '..' && p !== '.').join('/')
    if (!inner || (!prefix && /^index\.html$/i.test(inner))) continue
    const ext = /\.([a-z0-9]{1,5})$/i.exec(inner)?.[1].toLowerCase() ?? ''
    let blob = await e.getData(new BlobWriter(MIME[ext] ?? 'application/octet-stream'))
    // Moodle folders arrive as .imscc or as a zip without an ending: unpack those as well.
    if (depth < 2 && (['zip', 'imscc'].includes(ext) || !MIME[ext])) {
      const head = new Uint8Array(await blob.slice(0, 4).arrayBuffer())
      if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && !['docx', 'xlsx', 'pptx', 'jar', 'odt'].includes(ext)) {
        const folder = prefix + inner.replace(/\.(zip|imscc)$/i, '')
        const stem = folder.split('/').pop()!
        let ok = false
        try { for await (const x of unpack(blob, folder + '/', depth + 1)) { ok = true; yield { item: { ...x.item, path: x.item.path.replace(`${folder}/${stem}/`, `${folder}/`) }, at: i, of: list.length } } } catch { ok = false }
        if (ok) continue
      }
    }
    let mime = blob.type, path = prefix + inner
    if (ext === 'json' && blob.size < 2e7) { const t = await blob.text(); if (/"nbformat"\s*:/.test(t)) { mime = MIME.ipynb; blob = new Blob([t], { type: mime }); path = path.replace(/\.json$/i, '.ipynb') } }
    yield { item: { path, blob, mime }, at: i, of: list.length }
  }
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

export async function importZip(file: File, into: CourseRec | null, step: (label: string, part: number) => void): Promise<ImportResult> {
  step('Opening the zip', 0)
  const info = await readZipInfo(file)
  const courseId = into?.id ?? 'c' + (await shortId(info.moodleKey ?? crypto.randomUUID()))
  const known = await db.list('file', courseId)
  const byPath = new Map(known.filter(f => !f.replacedBy).map(f => [f.path, f]))
  const seen = new Set<string>()
  const result: ImportResult = { courseId, added: 0, changed: 0, same: 0, moved: 0 }
  const files: FileRec[] = []
  const archived: FileRec[] = []
  let order = 0
  const samples: string[] = []

  const items: { path: string; sha: string; size: number; mime: string }[] = []
  for await (const { item, at, of } of unpack(file)) {
    step(item.path.split('/').pop()!, (0.35 * at) / of)
    const sha = await sha256(await item.blob.arrayBuffer())
    if (!(await db.getBlob(sha))) await db.putBlob(sha, item.blob)
    items.push({ path: item.path, sha, size: item.blob.size, mime: item.mime })
  }
  if (!items.length) throw new Error('The zip is empty.')
  const paths = new Set(items.map(i => i.path))
  const inked = new Set<string>()
  for (const i of await db.list('ink', courseId)) if ((i as InkRec).strokes.length && i.id.startsWith('p:')) inked.add(i.id.split(':')[2])

  for (let n = 0; n < items.length; n++) {
    const it = items[n]
    if (seen.has(it.path)) continue
    seen.add(it.path)
    const parts = it.path.split('/'), name = parts.pop()!, folder = parts.join('/')
    step(name, 0.35 + (0.6 * n) / items.length)
    let old = byPath.get(it.path)
    if (!old) {
      // The same file under a new name or in a new folder keeps its problems and handwriting.
      const moved = known.find(f => f.sha === it.sha && !f.replacedBy && !paths.has(f.path) && !files.some(x => x.id === f.id))
      if (moved) { old = moved; result.moved++ }
    }
    if (old && old.sha === it.sha) {
      files.push({ ...old, path: it.path, name, folder, order: order++, deleted: false })
      result.same++
      continue
    }
    const isPdf = it.mime === 'application/pdf'
    let guess = classify(it.path, isPdf)
    let split: Awaited<ReturnType<typeof splitFile>> | null = null
    const category = old?.sortedByHand ? old.category : guess.category
    if (isPdf && (TEXT_FOR.has(category) || !guess.sure)) {
      try {
        split = await splitFile((await db.getBlob(it.sha))!)
        if (!guess.sure) guess = classify(it.path, true, { landscape: split.doc.landscape, text: split.doc.lines.slice(0, 12).map(l => l.text).join(' ') })
        if (samples.length < 12) samples.push(split.doc.lines.slice(0, 80).map(l => l.text).join(' '))
      } catch { split = null }
    }
    const finalCat = old?.sortedByHand ? old.category : guess.category
    const useSplit = split && TEXT_FOR.has(finalCat)
    const rec: FileRec = {
      id: old?.id ?? 'f' + (await shortId(`${courseId}|${it.path}`)), courseId, path: it.path, name, folder, order: order++, sha: it.sha, size: it.size, mime: it.mime,
      category: finalCat, forId: old?.sortedByHand ? old.forId : null, sortedByHand: old?.sortedByHand,
      markers: useSplit ? split!.markers : [], bands: split?.bands ?? [], intro: useSplit ? split!.intro : undefined,
    }
    if (old) {
      result.changed++
      // Notes drawn on the previous version stay readable: that version is kept next to the new one.
      if (inked.has(old.sha)) archived.push({ ...old, id: `${old.id}~${old.sha.slice(0, 8)}`, name: old.name.replace(/(\.[a-z0-9]+)?$/i, ' (earlier version)$1'), category: 'supplement', forId: old.id, sortedByHand: true, replacedBy: old.id })
      // Problems the new version no longer has keep their page, so writing on them is never orphaned.
      const now = new Set(rec.markers.map(m => m.id))
      const writing = new Set((await db.list('progress', courseId)).filter(p => p.pages > 0).map(p => p.id))
      for (const m of old.markers) if (!m.skip && !now.has(m.id) && writing.has(`${old.id}/${m.id}`) && rec.bands.length) rec.markers.push({ ...m, title: `${m.title} (not in the new version)`, page: rec.bands.length, y: 0.985 })
    } else result.added++
    files.push(rec)
  }

  step('Matching solutions', 0.96)
  const kept = known.filter(f => !files.some(x => x.id === f.id))
  matchAll([...files, ...kept.filter(f => !f.deleted && !f.replacedBy)])
  const now = Date.now()
  const old = await db.get('course', courseId)
  const lang = samples.length ? guessLang(samples.join(' ')) : old?.lang ?? guessLang(files.map(f => f.name).join(' '))
  await db.put('file', ...files, ...archived)
  await db.put('course', { id: courseId, title: old && !old.deleted ? old.title : info.title, lang, moodleKey: old?.moodleKey ?? info.moodleKey, createdAt: old?.createdAt ?? now, importedAt: now, deleted: false })
  step('Done', 1)
  return result
}

/** Gives every solution, hint and handout its sheet. Leaves alone what was set by hand. */
export function matchAll(files: FileRec[]) {
  const sheets: Sheet[] = files.filter(f => f.category === 'exercise' || f.category === 'exam')
  for (const f of files) {
    if (f.sortedByHand) continue
    if (f.category === 'solution' || f.category === 'hint' || f.category === 'supplement') f.forId = bestSheet(f, sheets, f.category)?.id ?? (f.category === 'supplement' ? sheetByFolder(f.folder, sheets) : null)
    else f.forId = null
    // "Lösung der Zustandsgleichungen" among lecture handouts is a topic, not the solution of a sheet.
    if (f.category === 'solution' && !f.forId && lectureFolder(f.folder)) f.category = 'lecture'
  }
}
