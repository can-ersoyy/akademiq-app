import { ApiError, backend } from './backend'
import * as db from './db'
import { isPractice, problemsOf, pretty, type Problem } from './course'
import { pdfOf } from './pdf'
import { readText } from './pdftext'
import { cite, coverage, readLesson, readPlan, readTypeset } from './parse'
import { areaOf, assign, CODE, misplaced } from './match'
import { insertAfter, paragraphs } from './visuals'
import { importing, separate, unsplit } from './separate'
import { firstSet, writePractice } from './practice'
import { matchMarker, slicesOf, type DocText } from './split'
import { lessonHere } from './small'
import { hasLocal } from './local'
import { nextBatch, queue, waiting } from './translate'
import type { Lang } from './languages'
import type { By } from './local'
import { syncSoon } from './sync'
import type { CourseRec, FileRec, PlanRec, Source, Topic, TypesetRec } from './types'

/*
 * Writes a course with AI, one request at a time: first the table of contents, then topics and
 * typeset problems in turns. Every finished piece is saved at once, so it can stop and go on anywhere.
 */
export interface WriterState { courseId: string | null; label: string; until: number; note: string }
let state: WriterState = { courseId: null, label: '', until: 0, note: '' }
const subs = new Set<() => void>()
export const writerState = () => state
export const onWriter = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
const set = (s: Partial<WriterState>) => { state = { ...state, ...s }; subs.forEach(f => f()) }

type Unit = { id: string; label: string; run: () => Promise<unknown>; /** Cannot be divided any further. */ last?: boolean }
export interface Progress { planned: boolean; topics: number; topicsDone: number; problems: number; problemsDone: number; failed: number; /** Topics that get practice problems, and those that have them. */ sets: number; setsDone: number; /** Topics that get tips and visuals later on, and those that have them. */ extras: number; extrasDone: number }

const PAGES = 16
let first: string | null = null
let wake: (() => void) | null = null
let loop: Promise<void> | null = null

export const isOn = async (courseId: string) => (await db.meta<boolean>(`write:${courseId}`)) === true
/** Starts a course that AI has not touched yet, unless the person said no or another device is on it. */
export async function autoStart(courseId: string) {
  if (!backend.signedIn() || (await db.meta(`write:${courseId}`)) !== undefined) return
  const c = await db.get('course', courseId)
  if (!c || c.deleted || c.archived || c.ai === false || !(await db.list('file', courseId)).length || (await db.get('plan', courseId)) || (await db.list('typeset', courseId)).length) return
  await startWriting(courseId)
}
export async function startWriting(courseId: string) { await db.setMeta(`write:${courseId}`, true); await db.setMeta(`fails:${courseId}`, {}); wake?.(); go() }
/** Separates sheets into problems that were not recognised at import, and lets a finished course take them in. */
export async function separateMissing(courseId: string) {
  const course = await db.get('course', courseId), todo = (await db.list('file', courseId)).filter(f => unsplit(f) && f.splitTried !== f.sha)
  if (!course || course.deleted || course.archived || !todo.length || await isOn(courseId)) return
  const p = await progressOf(courseId), finished = p.planned && p.topicsDone + p.problemsDone + p.failed >= p.topics + p.problems, ai = backend.signedIn() && course.ai !== false
  let found = 0
  for (const f of todo) found += await separate(f.id, ai)
  if (found && finished && ai) await startWriting(courseId)
}
/** Leaves the rest of a course to the cloud, or gives it to the AI on this device. */
export async function writeBy(courseId: string, by: 'cloud' | 'device') { await db.update('course', courseId, c => { const { by: _, ...rest } = c!; return by === 'device' ? { ...rest, by } : rest }); await startWriting(courseId) }
export async function stopWriting(courseId: string) { await db.setMeta(`write:${courseId}`, false); if (state.courseId === courseId) set({ note: 'Pausing after this step' }); wake?.() }
/** Moves the sheet of a problem to the front of the line. */
export async function writeNow(p: Problem) { first = p.key; await startWriting(p.file.courseId) }

/** Same, but only while the course is being written anyway. Says if the text is on its way. */
export async function preferNow(p: Problem): Promise<boolean> {
  await autoStart(p.file.courseId)
  if (!(await isOn(p.file.courseId)) || (await db.get('typeset', p.key))) return false
  first = p.key; go()
  return true
}

/** Continues wherever this device was writing. Call it when the app starts. */
export function go() {
  loop ??= (navigator.locks ? navigator.locks.request('akademiq-writer', { ifAvailable: true }, async l => { if (l) await work() }) : work()).finally(() => { loop = null; set({ courseId: null, label: '', until: 0 }) })
}

async function work() {
  const account = db.account()
  for (;;) {
    if (!backend.signedIn() || db.account() !== account) return
    let course: CourseRec | undefined
    for (const c of await db.list('course')) if (!c.deleted && (await isOn(c.id)) && !(await importing(c.id))) { course = c; break }
    if (!course) { if (await translateNext(account)) continue; return }
    // After a crash the model is turned off, so this also keeps a course from closing the app again and again.
    if (course.by === 'device' && !hasLocal()) { await db.setMeta(`write:${course.id}`, false); set({ note: 'nomodel' }); return }
    const unit = await nextUnit(course)
    if (!unit) { await db.setMeta(`write:${course.id}`, false); continue }
    set({ courseId: course.id, label: unit.label, until: 0, note: '' })
    try {
      await unit.run()
      syncSoon()
    } catch (e) {
      if (!(await failed(e, course.id, unit, account, () => db.setMeta(`write:${course.id}`, false)))) return
    }
  }
}
/** Waits or counts, whatever fits the problem. false: the work has to stop. */
async function failed(e: unknown, courseId: string, unit: { id: string; last?: boolean }, account: string, giveUp: () => Promise<unknown>): Promise<boolean> {
  if (db.account() !== account) return false
  const refused = e instanceof ApiError && e.message === 'refused'
  const wait = e instanceof ApiError && ['busy', 'daily'].includes(e.message)
  if (e instanceof ApiError && ['nokey', 'blocked', 'signin'].includes(e.message)) { await giveUp(); set({ note: e.message }); return false }
  if (wait) await pause(Math.max(15_000, (e.retryAt || Date.now() + 60_000) - Date.now()), e.message === 'daily' ? 'Today’s limit is reached' : 'The free AI models need a break')
  else if (e instanceof TypeError || (e instanceof ApiError && e.status >= 500 && e.message !== 'server' && !refused)) await pause(30_000, 'Waiting for the internet')
  else {
    console.warn('akademiq writer', unit.id, e)
    const fails = (await db.meta<Record<string, number>>(`fails:${courseId}`)) ?? {}
    await db.setMeta(`fails:${courseId}`, { ...fails, [unit.id]: refused && unit.last ? 3 : (fails[unit.id] ?? 0) + 1 })
  }
  return true
}
/** Translates the next texts of any course. Courses that are still being written come first. false: there is nothing to do. */
async function translateNext(account: string): Promise<boolean> {
  for (const course of await db.list('course')) {
    const w = course.deleted ? undefined : await waiting(course.id)
    if (!w) continue
    const [lang, by] = w, giveUp = () => queue(course.id, lang, null)
    // After a crash the model is turned off, so this does not close the app again and again.
    if (by === 'device' && !hasLocal()) { await giveUp(); set({ note: 'nomodel' }); return true }
    const unit = await nextBatch(course, lang, (await db.meta<Record<string, number>>(`fails:${course.id}`)) ?? {})
    if (!unit) { await giveUp(); return true }
    set({ courseId: course.id, label: unit.label, until: 0, note: '' })
    try { await unit.run(by); syncSoon(); return true } catch (e) { return failed(e, course.id, unit, account, giveUp) }
  }
  return false
}
export async function startTranslating(courseId: string, lang: Lang, by: By) { await queue(courseId, lang, by); wake?.(); go() }
export async function pauseTranslating(courseId: string, lang: Lang) { await queue(courseId, lang, null); wake?.() }
async function pause(ms: number, note: string) {
  set({ until: Date.now() + ms, note })
  await new Promise<void>(r => { const t = setTimeout(r, Math.min(ms, 2 ** 31 - 1)); wake = () => { clearTimeout(t); r() } })
  wake = null
  set({ until: 0, note: '' })
}

// What is left to do ------------------------------------------------------

async function shelf(courseId: string) {
  const files = (await db.list('file', courseId)).filter(f => !f.deleted && !f.replacedBy).sort((a, b) => a.order - b.order)
  const pdf = (f: FileRec) => f.mime === 'application/pdf'
  return { files, sheets: files.filter(f => pdf(f) && f.category === 'exercise'), exams: files.filter(f => pdf(f) && f.category === 'exam'), lectures: files.filter(f => pdf(f) && f.category === 'lecture'), solutionOf: (s: FileRec) => files.find(f => f.forId === s.id && f.category === 'solution' && pdf(f)) ?? null }
}
const current = (t: TypesetRec | undefined, p: Problem, solution: FileRec | null) => !!p.marker.was || !!t && t.sha === p.file.sha && (!t.area || t.area === areaOf(p.file, p.index)) && t.solutionSha === (solution?.sha ?? '')

async function nextUnit(course: CourseRec): Promise<Unit | null> {
  const s = await shelf(course.id), fails = (await db.meta<Record<string, number>>(`fails:${course.id}`)) ?? {}
  const ok = (id: string) => (fails[id] ?? 0) < 3
  // First things first: a sheet whose problems were not recognised would be typeset as one.
  const raw = s.files.find(f => unsplit(f) && f.splitTried !== f.sha && ok(`split:${f.id}`))
  if (raw) return { id: `split:${raw.id}`, label: `Finding the problems in ${pretty(raw.name)}`, run: async () => { await separate(raw.id, true) } }
  const typeset = new Map((await db.list('typeset', course.id)).map(t => [t.id, t]))
  // The newest exams come first: their names or order usually say how new they are.
  const year = (f: FileRec) => Number(/(?:20)?(\d{2})(?!.*\d{2})/.exec(f.name)?.[1] ?? 0)
  const sheets = [...s.sheets, ...[...s.exams].sort((a, b) => year(b) - year(a))]
  const chunks = sheets.flatMap(f => chunksOf(f, s.solutionOf(f)).flatMap(c => (c.problems.length > 1 && fails[c.id] ? c.problems.map(p => ({ ...c, id: `${c.id}/${p.marker.id}`, problems: [p] })) : [c])).map(c => ({ ...c, left: c.problems.filter(p => !current(typeset.get(p.key), p, s.solutionOf(f))) }))).filter(c => c.left.length && ok(c.id))
  const typesetUnit = (c: (typeof chunks)[number]): Unit => ({ id: c.id, last: c.problems.length === 1, label: `Typesetting ${pretty(c.file.name)}`, run: () => typesetChunk(course, c.file, s.solutionOf(c.file), c.left) })
  if (first) { const c = chunks.find(x => x.left.some(p => p.key === first)); first = null; if (c) return typesetUnit(c) }

  const plan = await db.get('plan', course.id)
  if (!plan && ok('plan')) return { id: 'plan', label: 'Planning the topics', run: () => makePlan(course, s.lectures, sheets) }
  if (plan) {
    const added = newFiles(plan, [...s.lectures, ...sheets])
    const id = `extend:${added.map(f => f.id).join()}`
    if (added.length && ok(id)) return { id, label: 'Adding the new files to the topics', run: () => makePlan(course, s.lectures.filter(f => added.includes(f)), sheets.filter(f => added.includes(f)), plan) }
  }
  const lessons = new Map((await db.list('lesson', course.id)).map(l => [l.id, l]))
  const fresh = (t: Topic) => { const l = lessons.get(`${course.id}/${t.id}`); return !!l && (!l.from || l.from === pagesKey(t)) }
  const topic = plan?.topics.find(t => !fresh(t) && ok(`${course.id}/${t.id}`))
  const lessonUnit = topic && { id: `${course.id}/${topic.id}`, label: `Writing “${topic.title}”`, run: () => writeLesson(course, topic, s.files) }
  if (course.practice && plan) {
    const have = new Set((await db.list('file', course.id)).map(f => f.id))
    const t = plan.topics.find(t => fresh(t) && !have.has(firstSet(t, course.id)) && ok(`practice:${course.id}/${t.id}`))
    if (t) return { id: `practice:${course.id}/${t.id}`, label: `Making practice problems for “${t.title}”`, run: () => writePractice(course, t) }
  }
  if (course.extras && plan) {
    const t = plan.topics.find(t => fresh(t) && !lessons.get(`${course.id}/${t.id}`)!.extras && ok(`extras:${course.id}/${t.id}`))
    if (t) return { id: `extras:${course.id}/${t.id}`, label: `Adding tips and visuals to “${t.title}”`, run: () => addExtras(course, t) }
  }
  // Topics and the problems that belong to them grow together.
  if (topic && plan) {
    const before = new Set(plan.topics.slice(0, plan.topics.indexOf(topic)).flatMap(t => t.problems))
    const near = chunks.find(c => c.file.category === 'exercise' && c.left.some(p => before.has(p.key)))
    return near ? typesetUnit(near) : lessonUnit!
  }
  return chunks.length ? typesetUnit(chunks[0]) : null
}

const pagesKey = (t: Topic) => t.sources.map(s => `${s.fileId}:${s.from}-${s.to}`).join()
/** Files added after the topics were planned. */
function newFiles(plan: PlanRec, files: FileRec[]): FileRec[] {
  const known = new Set(plan.known ?? plan.topics.flatMap(t => [...t.sources.map(s => s.fileId), ...t.problems.map(k => k.slice(0, k.indexOf('/')))]))
  return files.filter(f => !known.has(f.id))
}

interface Chunk { id: string; file: FileRec; problems: Problem[] }
/** Long exams are split so that each request stays readable for the model. */
export function chunksOf(file: FileRec, solution: FileRec | null): Chunk[] {
  const out: Chunk[] = []
  let cur: Problem[] = [], pages = new Set<string>()
  for (const p of problemsOf(file)) {
    const mine = new Set([...regionPages(file, p.index).map(n => 's' + n), ...(solution ? answerPages(p, solution).map(n => 'a' + n) : [])])
    const union = new Set([...pages, ...mine])
    if (cur.length && (union.size > PAGES || cur.length >= 14)) { out.push({ id: `${file.id}#${out.length}`, file, problems: cur }); cur = []; pages = mine } else pages = union
    cur.push(p)
  }
  if (cur.length) out.push({ id: `${file.id}#${out.length}`, file, problems: cur })
  return out
}
function regionPages(f: FileRec, index: number): number[] {
  if (index < 0 || !f.markers.length) return Array.from({ length: Math.min(PAGES, f.bands.length || 1) }, (_, i) => i + 1)
  return slicesOf(f.markers, index, f.bands).map(s => s.page)
}
function answerPages(p: Problem, solution: FileRec): number[] {
  if (p.index < 0 || !solution.markers.length) return regionPages(solution, -1)
  const at = matchMarker(p.marker, p.file.markers, solution.markers)
  return at < 0 ? [] : regionPages(solution, at)
}

export async function progressOf(courseId: string): Promise<Progress & { added: number }> {
  const s = await shelf(courseId), plan = await db.get('plan', courseId), typeset = new Map((await db.list('typeset', courseId)).map(t => [t.id, t]))
  const lessons = new Map((await db.list('lesson', courseId)).map(l => [l.id, l]))
  const done = (t: Topic) => { const l = lessons.get(`${courseId}/${t.id}`); return !!l && (!l.from || l.from === pagesKey(t)) }
  const problems = [...s.sheets, ...s.exams].flatMap(f => problemsOf(f).map(p => current(typeset.get(p.key), p, s.solutionOf(f))))
  const fails = (await db.meta<Record<string, number>>(`fails:${courseId}`)) ?? {}
  const have = new Set((await db.list('file', courseId)).map(f => f.id)), course = await db.get('course', courseId), sets = course?.practice && plan ? plan.topics : []
  const late = course?.extras && plan ? plan.topics.flatMap(t => lessons.get(`${courseId}/${t.id}`) ?? []) : []
  return { extras: late.length, extrasDone: late.filter(l => l.extras).length, sets: sets.length, setsDone: sets.filter(t => have.has(firstSet(t, courseId))).length, planned: !!plan, topics: plan?.topics.length ?? 0, topicsDone: plan?.topics.filter(done).length ?? 0, added: plan ? newFiles(plan, [...s.lectures, ...s.sheets, ...s.exams]).length : 0, problems: problems.length, problemsDone: problems.filter(Boolean).length, failed: Object.entries(fails).filter(([k, n]) => n >= 3 && !k.startsWith('t:')).length }
}

// The steps ---------------------------------------------------------------

export async function shoot(src: Source, width: number, quality: number): Promise<string> {
  const page = await (await pdfOf(src.sha)).getPage(src.page), v = page.getViewport({ scale: 1 }), scale = width / Math.max(v.width, v.height * 0.7)
  const cv = document.createElement('canvas')
  cv.width = Math.round(v.width * scale); cv.height = Math.round(v.height * scale)
  await page.render({ canvas: cv, viewport: page.getViewport({ scale }), background: '#ffffff' }).promise
  const out = cv.toDataURL('image/jpeg', quality).split(',')[1]
  cv.width = 0
  return out
}
const texts = new Map<string, DocText>()
/** The text of a file. Of long books only the given pages are read. */
async function textOf(sha: string, from = 1, to = 400): Promise<DocText> {
  const pdf = await pdfOf(sha), some = pdf.numPages > 150, key = some ? `${sha}:${from}-${to}` : sha
  let t = texts.get(key)
  if (!t) { t = some ? await readText(pdf, to - from + 1, from) : await readText(pdf); if (texts.size > 6) texts.clear(); texts.set(key, t) }
  return t
}
const strip = (s: string) => s.replace(/\s+/g, ' ').trim()

async function makePlan(course: CourseRec, lectures: FileRec[], sheets: FileRec[], old?: PlanRec) {
  const files: { id: string; pages: number }[] = [], lines: string[] = [...(old ? ['EXISTING TOPICS:', ...old.topics.map((t, i) => `T${i + 1}: ${t.title}. ${t.summary}`), ''] : []), old ? 'NEW LECTURE FILES:' : 'LECTURE FILES:']
  const room = Math.floor(90_000 / Math.max(1, lectures.length))
  for (const f of lectures) {
    set({ label: `Reading ${pretty(f.name)}` })
    let doc: DocText
    try { doc = await textOf(f.sha) } catch { continue }
    files.push({ id: f.id, pages: doc.pages })
    lines.push(`File ${files.length}: "${f.name}" in folder "${f.folder}", ${doc.pages} pages`)
    if (doc.pages < 2) continue
    let out = '', last = ''
    for (let p = 1; p <= doc.pages; p++) {
      const on = doc.lines.filter(l => l.page === p && /[A-Za-zÄÖÜäöü]{3}/.test(l.text))
      const big = Math.max(0, ...on.map(l => l.size))
      const head = strip((doc.landscape ? on.filter(l => l.size === big).slice(0, 2) : on.filter(l => l.size > doc.bodySize * 1.12).slice(0, 4)).map(l => l.text).join(' / ')).slice(0, 110)
      if (head && head !== last) { out += `  p${p}: ${head}\n`; last = head }
    }
    lines.push(out.slice(0, room))
  }
  if (course.info) lines.unshift('NOTES FROM THE STUDENT ABOUT THE COURSE:', course.info, '')
  set({ label: 'Planning the topics' })
  const problems = sheets.flatMap(problemsOf)
  lines.push('', 'PROBLEMS:')
  let sheet = ''
  problems.forEach((p, i) => { if (p.file.id !== sheet) { sheet = p.file.id; lines.push(`From "${pretty(p.file.name)}" (${p.file.folder}):`) } lines.push(`P${i + 1}: ${p.marker.label} ${p.marker.title}`) })
  const r = await backend.ai({ mode: 'plan', lang: course.lang, title: course.title, context: lines.join('\n'), labels: [] }, [])
  const topics = readPlan(r.text, files, problems.map(p => p.key), old?.topics)
  if (!topics.length) throw new Error('no topics')
  const known = [...new Set([...(old?.known ?? old?.topics.flatMap(t => [...t.sources.map(s => s.fileId), ...t.problems.map(k => k.slice(0, k.indexOf('/')))]) ?? []), ...lectures.map(f => f.id), ...sheets.map(f => f.id)])]
  await db.put('plan', { id: course.id, courseId: course.id, topics, known, model: r.model, at: Date.now() } satisfies PlanRec)
}

async function writeLesson(course: CourseRec, topic: Topic, files: FileRec[]) {
  if (course.by === 'device') {
    const l = await lessonHere(course, topic, label => set({ label }))
    await db.put('lesson', { id: `${course.id}/${topic.id}`, courseId: course.id, ...l, images: [], extras: true, from: pagesKey(topic), at: Date.now() })
    return
  }
  const pages: Source[] = [], text: string[] = []
  for (const s of topic.sources) {
    const f = files.find(x => x.id === s.fileId)
    if (!f) continue
    const doc = await textOf(f.sha, s.from, s.to)
    for (let p = s.from; p <= Math.min(s.to, doc.pages); p++) { pages.push({ sha: f.sha, page: p }); text.push(`[${pretty(f.name)}, page ${p}] ${strip(doc.lines.filter(l => l.page === p).map(l => l.text).join(' ')).slice(0, 1800)}`) }
  }
  const web = topic.look && !pages.length ? await backend.sources(topic.look, course.lang).catch(e => { if (e instanceof ApiError && e.message !== 'signin') return []; throw e }) : []
  const MAX = 32, step = Math.max(1, pages.length / MAX)
  const images = pages.length <= MAX ? pages : Array.from({ length: MAX }, (_, i) => pages[Math.floor(i * step)])
  const shots: string[] = []
  for (const i of images) shots.push(await shoot(i, 1000, 0.6))
  const problems = topic.problems.slice(0, 40).map(k => { const [fileId, id] = [k.slice(0, k.indexOf('/')), k.slice(k.indexOf('/') + 1)]; const f = files.find(x => x.id === fileId); return f?.markers.find(m => m.id === id)?.title }).filter(Boolean)
  const context = [topic.summary, ...(course.info ? ['NOTES FROM THE STUDENT ABOUT THE COURSE:', course.info] : []), web.length ? `SOURCES:\n${web.map((s, i) => `S${i + 1}: ${s.title}\n${s.text}`).join('\n\n')}` : topic.look ? 'No sources were found. Use well-established textbook knowledge only.' : pages.length ? 'TEXT OF THE PAGES:' : 'There are no lecture pages for this topic. Use standard textbook knowledge.', text.join('\n').slice(0, 90_000), 'PROBLEMS STUDENTS WILL PRACTISE AFTERWARDS:', ...problems].join('\n')
  const base = topic.look && !pages.length ? 'web' : course.from === 'book' || course.from === 'paper' ? course.from : 'lecture'
  const r = await backend.ai({ mode: 'lesson', base, lang: course.lang, title: topic.title, context, labels: images.map(i => `page ${i.page}`) }, shots)
  const lesson = readLesson(r.text)
  if (!lesson) throw new Error('unreadable lesson')
  await db.put('lesson', { id: `${course.id}/${topic.id}`, courseId: course.id, ...lesson, ...(base === 'web' ? cited(lesson.sections, web) : {}), images, extras: true, from: pagesKey(topic), model: r.model, at: Date.now() })
}

/** Adds tips and visuals to a topic that is already written. Its text stays word for word. */
export async function addExtras(course: CourseRec, topic: Topic): Promise<number> {
  const id = `${course.id}/${topic.id}`, old = await db.get('lesson', id)
  if (!old) return 0
  let n = 0
  const context = old.sections.map(s => `SECTION ${s.kind.toUpperCase()}\n${paragraphs(s.text).map(p => `[${++n}] ${p}`).join('\n\n')}`).join('\n\n')
  const r = await backend.ai({ mode: 'extras', lang: course.lang, title: topic.title, context, labels: [] }, [])
  let added = 0
  await db.update('lesson', id, l => { if (!l || l.at !== old.at) return l!; const x = insertAfter(l.sections, r.text); added = x.added; return { ...l, sections: x.sections, extras: true } })
  syncSoon()
  return added
}

function cited(sections: Parameters<typeof cite>[0], web: { title: string; url: string }[]) { const c = cite(sections, web); return { sections: c.sections, web: c.used.map(s => ({ title: s.title, url: s.url })) } }

/** The words of the PDF at each problem of a sheet. */
function placesOf(doc: DocText, f: FileRec): string[] {
  return f.markers.map((_, i) => slicesOf(f.markers, i, f.bands).flatMap(s => doc.lines.filter(l => l.page === s.page && l.top >= s.y0 - 0.002 && l.bottom <= s.y1 + 0.006)).map(l => l.text).join('\n'))
}
/** A problem as text, for an AI that cannot see images. Throws if the page is a scan. */
export async function problemText(p: Problem): Promise<string> {
  const f = p.file, t = await db.get('typeset', p.key)
  const text = t && !t.doubt && (isPractice(f) || (t.sha === f.sha && (!t.area || t.area === areaOf(f, p.index)))) ? t.text.replace(/!\[[^\]]*\]\(fig:[^)]*\)/g, '[figure]')
    : isPractice(f) ? '' : await textOf(f.sha, f.part?.from, f.part?.to).then(d => (p.index < 0 ? d.lines.map(l => l.text).join('\n') : placesOf(d, f)[p.index]))
  if (text.trim().length < 20) throw new Error('scan')
  return text.trim().slice(0, 2600)
}
const looked = new Set<string>()
/** Finds texts that an earlier version saved under the wrong problem, and has them written again. */
export async function repairTexts(courseId: string) {
  if (looked.has(courseId) || (await db.meta(`texts:${courseId}`)) === 1) return
  looked.add(courseId)
  const course = await db.get('course', courseId)
  if (course?.archived) { looked.delete(courseId); return }
  const old = (await db.list('typeset', courseId)).filter(t => !t.area && t.solutionSha !== 'ai')
  if (!course || course.deleted) return
  const before = await progressOf(courseId), finished = before.planned && before.topicsDone + before.problemsDone + before.failed >= before.topics + before.problems
  let bad = 0
  for (const f of (await db.list('file', courseId)).filter(f => !f.deleted && f.markers.length)) {
    const mine = old.filter(t => t.id.startsWith(`${f.id}/`) && t.sha === f.sha)
    if (!mine.length) continue
    const places = placesOf(await textOf(f.sha, f.part?.from, f.part?.to), f)
    for (const t of mine) { const i = f.markers.findIndex(m => `${f.id}/${m.id}` === t.id); if (i >= 0 && misplaced(t.text, places, i)) { await db.remove('typeset', t.id); bad++ } }
  }
  await db.setMeta(`texts:${courseId}`, 1)
  if (bad) syncSoon()
  // Problems that got no text at all failed for the same reason.
  if ((bad || (before.failed && before.problemsDone < before.problems)) && finished && backend.signedIn() && course.ai !== false && !(await isOn(courseId))) await startWriting(courseId)
}

async function typesetChunk(course: CourseRec, file: FileRec, solution: FileRec | null, problems: Problem[]) {
  const images: Source[] = [], labels: string[] = []
  const add = (sha: string, page: number, label: string) => { if (!images.some(i => i.sha === sha && i.page === page)) { images.push({ sha, page }); labels.push(`${label}, page ${page}`) } }
  if (problems[0].index === 0 && !file.part) add(file.sha, 1, 'SHEET')
  for (const p of problems) for (const n of regionPages(file, p.index)) add(file.sha, n, 'SHEET')
  const inSheet = images.length
  if (solution) for (const p of problems) for (const n of answerPages(p, solution)) add(solution.sha, n, 'OFFICIAL SOLUTION')
  const shots: string[] = []
  for (const i of images) shots.push(await shoot(i, 1300, 0.72))
  const next = (p: Problem) => file.markers[p.index + 1], head = (m: { label: string; title: string }) => `"${`${m.label} ${m.title}`.trim()}"`
  const context = problems.map((p, i) => `PROBLEM ${CODE + i} is ${p.index < 0 ? 'the whole sheet' : `only the one that is printed as ${head(p.marker)}`}, on sheet page ${regionPages(file, p.index).join(', ')}${p.index >= 0 && next(p) && !next(p).skip ? `. It ends where ${head(next(p))} begins` : ''}.`).join('\n')
  const r = await backend.ai({ mode: 'typeset', lang: course.lang, title: pretty(file.name), context, hasSolution: images.length > inSheet, labels }, shots)
  const done = readTypeset(r.text, r.cut)
  if (!done.size) throw new Error('nothing transcribed')
  const doc = await textOf(file.sha, file.part?.from, file.part?.to)
  const recs: TypesetRec[] = [], places = placesOf(doc, file), key = solution?.markers.length ? await textOf(solution.sha, solution.part?.from, solution.part?.to) : null, keys = key ? placesOf(key, solution!) : []
  const found = assign(done, problems.map(p => (p.index < 0 ? '' : places[p.index])))
  problems.forEach((p, i) => {
    const t = found[i]
    // The text of another problem is worse than none. It is asked for again, one by one.
    if (!t || (p.index >= 0 && misplaced(t.text, places, p.index))) return
    const at = key && p.index >= 0 ? matchMarker(p.marker, file.markers, solution!.markers) : -1
    if (at >= 0 && misplaced(t.solution, keys, at)) t.solution = ''
    const cuts = p.index < 0 ? doc.pages && file.bands.map((b, n) => ({ page: n + 1, y0: b.top, y1: b.bottom })) : slicesOf(file.markers, p.index, file.bands)
    const pdf = (cuts || []).flatMap(s => doc.lines.filter(l => l.page === s.page && l.top >= s.y0 - 0.002 && l.bottom <= s.y1 + 0.006)).slice(p.index < 0 ? 0 : 1).map(l => l.text).join('\n')
    recs.push({ id: p.key, courseId: course.id, sha: file.sha, solutionSha: solution?.sha ?? '', text: t.text, solution: t.solution, images, area: areaOf(file, p.index), doubt: coverage(pdf, t.text) < 0.6, model: r.model, at: Date.now() })
  })
  await db.put('typeset', ...recs)
  if (recs.length < problems.length && !r.cut) throw new Error(`${problems.length - recs.length} problems missing`)
}
