import { backend } from './backend'
import { exercisesOf, type Chapter } from './book'
import * as db from './db'
import { sha256, shortId } from './importer'
import { problemsOf } from './course'
import { freeTopicId, readOutline, type DraftTopic } from './parse'
import { outlineHere } from './small'
import { orCloud } from './loop'
import { syncSoon } from './sync'
import { startWriting, topicIds } from './writer'
import type { DocText } from './split'
import { MAX_SITES, type Site } from './web'
import { VIDEO } from './video'
import type { CourseRec, FileRec, Topic } from './types'

/** Courses that do not begin with the files of a lecture: a topic, a syllabus, a book or papers. */
export const LEVELS = ['School', 'Bachelor', 'Master'] as const
export type Level = (typeof LEVELS)[number]
export const SIZES = { short: 4, normal: 8, deep: 14 } as const

export interface Room { limit: { courses: number; bytes: number }; used: { courses: number; bytes: number } }
const notes = (level: Level, text: string) => [`Level: ${level}`, text.trim()].filter(Boolean).join('\n')

export async function suggestTopics(what: string, syllabus: string, level: Level, size: keyof typeof SIZES, lang: 'de' | 'en', model?: string) {
  const context = [`Level: ${level}`, `Number of topics: about ${SIZES[size]}`, ...(syllabus.trim() ? ['', 'SYLLABUS OR NOTES FROM THE STUDENT:', syllabus.trim().slice(0, 30_000)] : [])].join('\n')
  const r = readOutline((await backend.ai({ mode: 'outline', base: 'web', lang, title: what.trim() || 'See the syllabus', context, labels: [], ...(model ? { model } : {}) }, [])).text)
  if (!r.topics.length) throw new Error('no topics')
  return { title: r.title || what.trim(), topics: r.topics }
}

/** The same, by the AI on this device. */
export const suggestHere = (what: string, syllabus: string, level: Level, size: keyof typeof SIZES, lang: 'de' | 'en') => orCloud('device', by => by === 'device' ? outlineHere(what, syllabus, level, SIZES[size], lang) : suggestTopics(what, syllabus, level, size, lang))

export interface PaperFile { name: string; blob: Blob; doc: DocText; /** Set for the notes of a video. */ mime?: string; /** Names the source, so that the same one is not added twice. */ key?: string }
export const sourceId = async (courseId: string, key: string) => 'f' + (await shortId(`${courseId}|${key}`))
export async function suggestForPapers(papers: PaperFile[], level: Level, lang: 'de' | 'en', model?: string) {
  const room = Math.floor(100_000 / papers.length), lines = [`Level: ${level}`]
  papers.forEach((p, i) => {
    let text = p.doc.lines.filter(l => l.page <= 2).map(l => l.text).join('\n').slice(0, 9000)
    for (let n = 3; n <= p.doc.pages; n++) text += `\n[page ${n}] ` + p.doc.lines.filter(l => l.page === n && (l.font !== p.doc.bodyFont || l.size > p.doc.bodySize * 1.08) && /[A-Za-zÄÖÜäöü]{3}/.test(l.text) && l.text.length < 120).slice(0, 8).map(l => l.text).join(' / ')
    lines.push('', `${p.mime === VIDEO ? 'VIDEO, SOURCE' : 'PAPER'} ${i + 1}: "${p.name}", ${p.doc.pages} pages`, text.slice(0, room))
  })
  const r = readOutline((await backend.ai({ mode: 'outline', base: papers.some(p => p.mime === VIDEO) ? 'video' : 'paper', lang, title: papers.map(p => p.name).join('; ').slice(0, 280), context: lines.join('\n'), labels: [], ...(model ? { model } : {}) }, [])).text, papers.map(p => p.doc))
  if (!r.topics.some(t => t.pages.length)) throw new Error('no topics')
  return { title: r.title || papers[0].name, topics: r.topics }
}

/** Exercises of the chosen chapters. */
export const chapterExercises = (doc: DocText, chapters: Chapter[]) => chapters.map(c => ({ chapter: c, ...exercisesOf(doc, c.from, c.to) })).filter(x => x.markers.length)
type Exercises = ReturnType<typeof chapterExercises>

const topicFrom = (t: DraftTopic, id: string, files: FileRec[]): Topic => ({ id, title: t.title, summary: t.summary, ...(t.pages.length ? {} : { look: t.look || t.title }), sources: t.pages.map(p => ({ fileId: files[p.file].id, from: p.from, to: p.to })), problems: [] })

function exerciseFiles(courseId: string, book: FileRec, found: Exercises, order: number, lang: 'de' | 'en'): FileRec[] {
  return found.map((x, i) => ({
    id: `${book.id}-x${x.chapter.from}`, courseId, path: `${book.path}#${x.chapter.from}`, name: `${x.chapter.title} ${lang === 'de' ? 'Aufgaben' : 'exercises'}`, folder: book.folder, order: order + i, sha: book.sha, size: book.size, mime: book.mime,
    category: 'exercise' as const, forId: null, sortedByHand: true, markers: x.markers, bands: x.bands, part: { from: x.chapter.from, to: x.chapter.to },
  }))
}
/** Every exercise goes to the topic whose pages it stands on, else to the last one before it. */
function assign(topics: Topic[], book: FileRec, files: FileRec[]) {
  const on = topics.flatMap(t => t.sources.filter(s => s.fileId === book.id).map(s => ({ t, ...s }))).sort((a, b) => a.from - b.from)
  for (const f of files) for (const p of problemsOf(f)) {
    const inside = on.filter(o => o.from >= f.part!.from && o.to <= f.part!.to), t = (inside.filter(o => o.from <= p.marker.page).pop() ?? inside[0] ?? on[0])?.t
    if (t && !t.problems.includes(p.key)) t.problems.push(p.key)
  }
}

/** Stores a PDF or the notes of a video as a lecture of a course. */
async function sourceFile(courseId: string, f: { name: string; blob: Blob; mime?: string }, order: number, id: string, folder?: string): Promise<FileRec> {
  const film = f.mime === VIDEO, sha = await sha256(await f.blob.arrayBuffer()), name = f.name.replace(/[/\\]/g, '_').replace(/\.pdf$/i, '') + (film ? '.video' : '.pdf')
  if (!(await db.getBlob(sha))) await db.putBlob(sha, f.blob)
  return { id, courseId, path: `${order + 1}/${name}`, name, folder: folder ?? (film ? 'Videos' : 'Papers'), order, sha, size: f.blob.size, mime: film ? VIDEO : 'application/pdf', category: 'lecture', forId: null, sortedByHand: true, markers: [], bands: [] }
}
/** Puts papers and videos into a course that exists. AI then adds what they teach to its topics, or makes new ones. Returns how many were new. */
export async function addSources(course: CourseRec, sources: { name: string; blob: Blob; mime?: string; key?: string }[]): Promise<number> {
  const old = await db.list('file', course.id), have = new Set(old.filter(f => !f.deleted).map(f => f.sha)), files: FileRec[] = []
  let order = Math.max(-1, ...old.filter(f => f.order < 1e6).map(f => f.order)) + 1
  for (const s of sources) { const f = await sourceFile(course.id, s, order, await sourceId(course.id, s.key?.startsWith('yt:') ? s.key : crypto.randomUUID())); if (!have.has(f.sha)) { have.add(f.sha); files.push(f); order++ } }
  if (!files.length) return 0
  await db.put('file', ...files)
  await startWriting(course.id)
  syncSoon(200)
  return files.length
}

/** Topics for a course that has only websites. They are written with these sites at hand. */
export function suggestForSites(sites: { title: string; text: string }[], level: Level, lang: 'de' | 'en', model?: string) {
  const room = Math.floor(30_000 / sites.length)
  return suggestTopics(sites.map(s => s.title).join('; ').slice(0, 280), sites.map(s => `WEBSITE "${s.title}":\n${s.text}`.slice(0, room)).join('\n\n'), level, 'normal', lang, model)
}
/** Websites that AI reads from now on when it writes for this course. Returns how many had no room. */
export async function addSites(courseId: string, sites: Site[]): Promise<number> {
  let left = 0
  await db.update('course', courseId, c => { const all = [...new Map([...(c!.sites ?? []), ...sites].map(s => [s.url, s])).values()]; left = Math.max(0, all.length - MAX_SITES); return { ...c!, sites: all.slice(0, MAX_SITES) } })
  syncSoon(200)
  return left
}

export interface NewCourseSpec { title: string; lang: 'de' | 'en'; level: Level; notes?: string; from: NonNullable<CourseRec['from']>; practice: boolean; by?: 'device'; model?: string; topics: DraftTopic[]; files: { name: string; blob: Blob; mime?: string; key?: string }[]; exercises?: Exercises; depth?: CourseRec['depth']; web?: boolean; sites?: CourseRec['sites'] }
export async function createCourse(s: NewCourseSpec): Promise<string> {
  const id = 'c' + (await shortId(crypto.randomUUID())), now = Date.now(), files: FileRec[] = []
  for (const [i, f] of s.files.entries()) files.push(await sourceFile(id, f, i, await sourceId(id, f.key?.startsWith('yt:') ? f.key : `${i}`), s.from === 'book' ? 'Book' : undefined))
  const topics = s.topics.map((t, i) => topicFrom(t, `t${i + 1}`, files))
  const extra = s.exercises?.length ? exerciseFiles(id, files[0], s.exercises, 1, s.lang) : []
  if (extra.length) assign(topics, files[0], extra)
  if (files.length) await db.put('file', ...files, ...extra)
  await db.put('plan', { id, courseId: id, topics, known: [...files, ...extra].map(f => f.id), model: '', at: now })
  await db.put('course', { id, title: s.title.trim() || 'New course', lang: s.lang, moodleKey: null, createdAt: now, importedAt: now, ai: true, from: s.from, practice: s.practice, ...(s.depth ? { depth: s.depth } : {}), ...(s.web === false ? { web: false } : {}), ...(s.sites?.length ? { sites: s.sites } : {}), ...(s.by ? { by: s.by } : {}), info: notes(s.level, s.notes ?? '') })
  await startWriting(id, s.by === 'device' ? { by: 'device' } : s.model ? { by: 'cloud', model: s.model } : undefined)
  syncSoon(200)
  return id
}

/** Puts more chapters of the same book into its course. */
export async function addChapters(course: CourseRec, book: FileRec, drafts: DraftTopic[], found: Exercises): Promise<void> {
  const order = Math.max(0, ...(await db.list('file', course.id)).filter(f => f.order < 1e6).map(f => f.order)) + 1, extra = exerciseFiles(course.id, book, found, order, course.lang)
  if (extra.length) await db.put('file', ...extra)
  const once = await topicIds(course.id)
  await db.update('plan', course.id, p => {
    const used = new Set([...once, ...p!.topics.map(x => x.id)]), added = drafts.map(t => topicFrom(t, freeTopicId(used), [book]))
    assign(added, book, extra)
    // Chapters stay in the order of the book, unless the person chose another one.
    const at = (t: Topic) => t.sources[0]?.from ?? 0
    return { ...p!, topics: p!.sorted ? [...p!.topics, ...added] : [...p!.topics, ...added].sort((a, b) => at(a) - at(b)), known: [...(p!.known ?? []), ...extra.map(f => f.id)], at: Date.now() }
  })
  await startWriting(course.id)
  syncSoon(200)
}
