import * as db from './db'
import { flush } from '../pen/ink'
import { snapshot } from '../pen/surface'
import { officialShots, shots, writtenPages } from './check'
import { answerOf, isPractice, pretty, problemsOf, regionOf, workInk, type Problem } from './course'
import { counted, totalOf } from './exam'
import { pdfOf } from './pdf'
import { readText } from './pdftext'
import { span, statsOf } from './stats'
import { openFile } from './sync'
import { examTyped, typedText } from './typed'
import { isVideoNotes, parseVideo, videoDoc } from './video'
import { BLOCK } from './visuals'
import type { AttemptRec, ChatMessage, CourseRec, FileRec, NotesRec, Topic } from './types'

/*
 * What the tutor in the chat knows: where the student is and what is on the screen, how the course is going, what was
 * remembered, and the parts of the course that fit the question. All of it is put together on this device, and only
 * when a question is asked.
 */

export type Spot = { kind: 'course' } | { kind: 'topic'; topicId: string } | { kind: 'problem'; fileId: string; markerId: string } | { kind: 'file'; fileId: string } | { kind: 'exam'; attemptId: string; markerId?: string }
/** The place in the course that an address stands for. null: no chat here. */
export function spotOf(route: string): { courseId: string; spot: Spot } | null {
  const [, a, courseId, b, c, d] = route.split('/').map(s => { try { return decodeURIComponent(s) } catch { return s } })
  if (a !== 'c' || !courseId || b === 'split' || b === 'quiz' || b === 'chapters' || b === 'link') return null
  return { courseId, spot: (b === 't' || b === 'learn') && c ? { kind: 'topic', topicId: c } : b === 'p' && c ? { kind: 'problem', fileId: c, markerId: d ?? '' } : b === 'f' && c ? { kind: 'file', fileId: c } : b === 'a' && c ? { kind: 'exam', attemptId: c, markerId: d } : { kind: 'course' } }
}
/** Nobody helps during an exam. Afterwards it can be talked about. */
export const allowed = (spot: Spot, a?: AttemptRec) => spot.kind !== 'exam' || a?.state === 'done'

const plain = (s: string) => s.replace(/!\[[^\]]*\]\(fig:[^)]*\)/g, '[figure]')
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) + ' [...]' : s)

const pageCache = new Map<string, string[]>()
/** The text of every page of a lecture, kept on this device so that it is only read out of the PDF once. */
async function pagesOf({ sha, mime }: FileRec): Promise<string[]> {
  const known = pageCache.get(sha) ?? await db.meta<{ pages: string[] }>(`lecture:${sha}`).then(m => m?.pages)
  if (known) { pageCache.set(sha, known); return known }
  try {
    const doc = isVideoNotes({ mime }) ? videoDoc(parseVideo(await (await openFile(sha)).text())) : await readText(await pdfOf(sha)), pages: string[] = []
    for (let p = 1; p <= doc.pages; p++) pages.push(doc.lines.filter(l => l.page === p).map(l => l.text).join('\n'))
    const few = pages.map(t => t.slice(0, 4000))
    pageCache.set(sha, few); void db.setMeta(`lecture:${sha}`, { pages: few }).catch(() => {})
    return few
  } catch { return [] }
}
/** The pages of a lecture that speak of the words, the best two. */
export function pickPages(pages: string[], words: string[]): number[] {
  return pages.map((t, i) => ({ n: i + 1, s: words.reduce((n, w) => n + (t.toLowerCase().includes(w) ? 1 : 0), 0) })).filter(h => h.s > 0).sort((a, b) => b.s - a.s || a.n - b.n).slice(0, 2).map(h => h.n)
}
const STOP = new Set('about again also been before being between could does doing explain from have help here into just know like make more most much need please problem question really should some start step tell than that their them then there these they thing this topic understand very want what when where which while will with would your aber alle auch bitte dann dass diese dieser eine einen einer erkläre etwas haben hier kann können mehr mein nicht noch oder schon sein sind soll über und warum was wenn wer werden wie wird wieder'.split(' '))
export const wordsOf = (s: string) => [...new Set((s.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? []).filter(w => !STOP.has(w)))]
/** How well a text fits. Rare words count more, and a word in the title counts most. */
export function rank<T>(items: T[], words: string[], read: (x: T) => { title: string; text: string }): T[] {
  const all = items.map(x => { const r = read(x); return { x, title: r.title.toLowerCase(), text: r.text.toLowerCase() } }), n = all.length
  const stem = (w: string) => (w.length > 6 ? w.slice(0, -2) : w)
  const weight = words.map(w => { const k = stem(w), d = all.filter(a => a.title.includes(k) || a.text.includes(k)).length; return { k, w: d ? Math.log(1 + n / d) : 0 } })
  return all.map(a => ({ x: a.x, s: weight.reduce((s, { k, w }) => s + (a.title.includes(k) ? 3 * w : 0) + (a.text.includes(k) ? w : 0), 0) })).filter(a => a.s > 0).sort((a, b) => b.s - a.s).map(a => a.x)
}

// The screen -----------------------------------------------------------------------

const onScreen = (e: Element) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth && (e as HTMLElement).checkVisibility?.({ visibilityProperty: true }) !== false }
/** The words that can be read right now, with formulas as LaTeX. */
export function readScreen(): string {
  const out: string[] = []
  for (const e of document.querySelectorAll<HTMLElement>('main h1, main h2, main [data-rich], main .visual figcaption')) {
    if (e.closest('.explain-card') || !onScreen(e)) continue
    for (const p of e.matches('div[data-rich]') ? [...e.children].filter(onScreen) : [e]) {
      const c = p.cloneNode(true) as HTMLElement
      c.querySelectorAll<HTMLElement>('[data-tex]').forEach(f => f.replaceWith(`$${f.dataset.tex}$`))
      const t = (c.textContent ?? '').replace(/\s+/g, ' ').trim()
      if (t && out[out.length - 1] !== t) out.push(t)
    }
  }
  return cut(out.join('\n'), 5000)
}
/** A picture of what a page of paper or a PDF shows right now, in its own colours whatever the look is. */
function photo(host: Element): string | null {
  const layers = [...host.querySelectorAll<HTMLCanvasElement>('canvas.surface-layer')], w = layers[0]?.width ?? 0, h = layers[0]?.height ?? 0
  if (!w || !h) return null
  const k = Math.min(1, 1300 / Math.max(w, h)), cv = document.createElement('canvas'), c = cv.getContext('2d')!
  cv.width = Math.round(w * k); cv.height = Math.round(h * k)
  c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height)
  for (const l of layers) c.drawImage(l, 0, 0, cv.width, cv.height)
  return cv.toDataURL('image/jpeg', 0.8).split(',')[1] || null
}
const photoOf = (selector: string) => { const s = [...document.querySelectorAll(selector)].find(onScreen); return s ? photo(s) : null }

// Everything together ----------------------------------------------------------------

export interface Knows { context: string; images: string[]; labels: string[]; /** For the person: what was looked at. */ saw: string[]; /** Short names in an answer, and where they lead. */ links: Map<string, string>; /** Less of it, for a small model. */ brief: string }
const done = { done: 'done', started: 'started', open: '' } as const

export async function gather(course: CourseRec, spot: Spot, question: string, before: ChatMessage[], screen: boolean): Promise<Knows> {
  await flush()
  const id = course.id
  const [plan, lessons, typeset, all, progress, checks, times, attempts, terms, notes] = await Promise.all([db.get('plan', id), db.list('lesson', id), db.list('typeset', id), db.list('file', id), db.list('progress', id), db.list('check', id), db.list('time', id), db.list('attempt', id), db.list('term', id), db.get('notes', id)])
  const files = all.filter(f => !f.deleted && f.category !== 'note').sort((a, b) => a.order - b.order), problems = files.filter(f => !f.replacedBy && (f.category === 'exercise' || f.category === 'exam')).flatMap(problemsOf)
  const texts = new Map(typeset.map(t => [t.id, t])), status = new Map(progress.map(p => [p.id, p.status])), newest = new Map<string, (typeof checks)[number]>()
  for (const c of counted(checks, attempts)) if ((newest.get(c.problemId)?.at ?? 0) < c.at) newest.set(c.problemId, c)
  const links = new Map<string, string>(), out: string[] = [], images: string[] = [], labels: string[] = [], saw: string[] = []
  const add = (head: string, ...lines: (string | undefined | false)[]) => { const l = lines.filter((x): x is string => !!x); if (l.length) out.push(`## ${head}\n${l.join('\n')}`) }
  const see = (image: string | null, label: string) => { if (image && images.length < 8) { images.push(image); labels.push(label) } return !!image }
  plan?.topics.forEach((t, i) => links.set(`T${i + 1}`, `#/c/${id}/t/${t.id}`)); problems.forEach((p, i) => links.set(`P${i + 1}`, `#/c/${id}/p/${p.file.id}/${encodeURIComponent(p.marker.id)}`))
  const tag = (p: Problem) => `P${problems.findIndex(x => x.key === p.key) + 1}`, nameOf = (p: Problem) => `${pretty(p.file.name)}, ${p.index < 0 ? 'whole sheet' : `problem ${p.marker.label} ${p.marker.title}`}`.trim()
  const lessonText = (t: Topic, room: number) => { const l = lessons.find(x => x.id === `${id}/${t.id}`); return l ? cut(plain(l.sections.map(s => `[${s.kind}]\n${s.text}`).join('\n\n')), room) : `${t.summary} (This topic is not written yet.)` }
  const problemOf = (fileId: string, markerId?: string) => { const f = files.find(x => x.id === fileId), l = f ? problemsOf(f) : []; return l.find(p => p.marker.id === markerId) ?? l[0] }

  // 1. Where the student is.
  let topic: Topic | undefined, brief = ''
  if (spot.kind === 'topic') {
    topic = plan?.topics.find(t => t.id === spot.topicId)
    if (topic) { const n = plan!.topics.indexOf(topic) + 1; add('WHERE THE STUDENT IS', `Reading topic T${n}: ${topic.title}`); saw.push(topic.title); brief = `The student reads the topic "${topic.title}".` }
  } else if (spot.kind === 'problem' || spot.kind === 'exam') {
    const a = spot.kind === 'exam' ? attempts.find(x => x.id === spot.attemptId) : undefined
    const p = a ? problemsOf(a.file).find(x => x.marker.id === spot.markerId) : spot.kind === 'problem' ? problemOf(spot.fileId, spot.markerId) : undefined
    if (a) { const t = totalOf(a); add('WHERE THE STUDENT IS', `Looking at the result of a finished mock exam: ${pretty(a.file.name)}, ${t.open ? 'not fully graded yet' : `${t.points} of ${t.max} points`}.`, ...Object.entries(a.marks).map(([k, m]) => `Problem ${a.file.markers.find(x => x.id === k)?.label ?? k}: ${m.points} points. ${m.summary} ${m.wrong.map(w => w.what).join(' | ')}`.slice(0, 500))); saw.push(pretty(a.file.name)) }
    if (p) {
      topic = plan?.topics.find(t => t.problems.includes(p.key) || t.id === p.file.topicId)
      const t = texts.get(p.key), good = t && !t.doubt && (isPractice(p.file) || t.sha === p.file.sha) ? t : undefined, solution = files.find(f => f.forId === p.file.id && f.category === 'solution' && f.mime === 'application/pdf') ?? null
      const hints = (await db.get('hint', p.key))?.list ?? [], last = newest.get(p.key), own = await db.get('aisolution', p.key)
      add('WHERE THE STUDENT IS', `Working on ${tag(p)}: ${nameOf(p)}${p.marker.points ? `, ${p.marker.points} points` : ''}. Status: ${done[status.get(p.key) ?? 'open'] || 'not started'}.`, topic && `It belongs to topic T${plan!.topics.indexOf(topic) + 1}: ${topic.title}`)
      const fileText = p.file.mime === 'text/plain' ? await openFile(p.file.sha).then(b => b.text(), () => '') : ''
      add('THE PROBLEM', good ? cut(plain(good.text), 6000) : fileText && cut(fileText, 6000)); add(isPractice(p.file) ? 'MODEL SOLUTION, written by AI, can be wrong. Do not give it away unasked' : 'OFFICIAL SOLUTION. Do not give it away unasked', good?.solution && cut(plain(good.solution), 6000)); add('SOLUTION WRITTEN BY AI, can be wrong', own && cut(own.text, 4000))
      add('HINTS THE STUDENT ALREADY HAS', ...hints.slice(-4).map(h => `- ${h.text.slice(0, 500)}`))
      add('VOICE NOTES OF THE STUDENT on this problem, written down by a small model that mishears', ...all.filter(f => !f.deleted && f.voice?.problem === p.key && f.voice.text).slice(-4).map(f => `- ${cut(f.voice!.text!, 1200)}`))
      add('LAST CHECK OF THE WORK', last && `${last.score} of 5. ${last.summary}`, ...(last?.wrong ?? []).slice(0, 6).map(w => `- ${w.what} Fix: ${w.fix}`))
      saw.push(p.index < 0 ? pretty(p.file.name) : `Problem ${p.marker.label}`.trim()); brief = `The student works on this problem:\n${good ? cut(plain(good.text), 1500) : nameOf(p)}`
      const typed = screen ? await typedText(a ? examTyped(a.id, p.marker.id) : p.key) : ''
      if (typed) { add('ANSWER THE STUDENT TYPED for this problem, in Markdown with LaTeX', cut(typed, 8000)); saw.push('your typed answer'); brief += `\nThe student typed this answer:\n${cut(typed, 1000)}` }
      if (screen && !a) {
        if (!good) for (const s of await regionOf(p.file, p.index).then(r => shots(r, 3)).catch(() => [])) see(s, 'PROBLEM STATEMENT')
        if (solution && !good?.solution) { const s = await officialShots(p, solution, ' (do not give it away unasked)').catch(() => null); s?.images.slice(0, 3).forEach((x, i) => see(x, s.labels[i])) }
        const ink = (await db.range('ink', `w:${p.key}:`)).filter(i => i.strokes.length).map(i => Number(i.id.split(':').pop())).sort((x, y) => x - y)
        const mine = await writtenPages(p, ink.map(n => ({ w: 1000, h: 1414, key: workInk(p.key, n) }))).catch(() => [])
        for (const m of mine.slice(-4)) see(await snapshot(m.page, m.strokes), "STUDENT'S HANDWRITING on this problem")
        if (mine.length) saw.push('your handwriting')
      }
    }
  } else if (spot.kind === 'file') { const f = files.find(x => x.id === spot.fileId); if (f) { add('WHERE THE STUDENT IS', `Looking at the file "${pretty(f.name)}" (${f.category})`); saw.push(pretty(f.name)); topic = plan?.topics.find(t => t.sources.some(s => s.fileId === f.id)) } }
  else add('WHERE THE STUDENT IS', 'On the overview page of the course')
  if (screen) {
    const words = readScreen()
    add('TEXT ON THE SCREEN RIGHT NOW. "This" and "here" mean something in it', words); if (words && spot.kind === 'topic') brief += `\nOn the screen:\n${cut(words, 1500)}`
    if (spot.kind !== 'course' && spot.kind !== 'topic' && see(photoOf('main .pane:not(.work) .surface'), 'THE PAGE ON THE SCREEN RIGHT NOW') && !saw.includes('the page on your screen')) saw.push('the page on your screen')
  }

  // 2. The student in this course.
  const s = statsOf({ courses: [{ ...course, deleted: false }], files: all, progress, checks, times, plans: plan ? [plan] : [], attempts }, id)
  add('PROGRESS OF THE STUDENT', `Today is ${new Date().toDateString()}. ${s.done} of ${s.all} problems done, ${s.started} started. ${s.score === null ? 'Nothing checked yet.' : `Average check: ${s.score.toFixed(1)} of 5.`} Studied ${span(s.week)} in the last 7 days, ${span(s.total)} in total.`,
    ...s.exams.slice(0, 4).map(e => `Mock exam ${e.title}: ${e.percent} %`),
    ...[...newest.values()].filter(c => c.score < 4).sort((a, b) => b.at - a.at).slice(0, 8).flatMap(c => { const p = problems.find(x => x.key === c.problemId); return p ? [`Difficulty with ${tag(p)} (${nameOf(p)}), ${c.score} of 5: ${c.wrong.slice(0, 2).map(w => w.what).join(' | ').slice(0, 260)}`] : [] }),
    terms.length > 0 && `Terms the student had explained lately: ${[...terms].sort((a, b) => b.at - a.at).slice(0, 12).map(t => t.term.slice(0, 40)).join('; ')}`)
  const kept = notes && !notes.off ? notes.notes : []
  add('MEMORY: what you noted about this student earlier', ...kept.map((n, i) => `${i + 1}. ${n.text}`))

  // 3. The course.
  add('THE COURSE', `${course.title}${course.info ? `. Notes from the student about it: ${course.info.slice(0, 1500)}` : ''}`, ...(plan?.topics ?? []).map((t, i) => { const x = s.topics[i]; return `T${i + 1}: ${t.title}. ${t.summary.slice(0, 160)}${x?.all ? ` (${x.done} of ${x.all} problems done)` : ''}` }))
  const words = wordsOf(`${question} ${before.filter(m => m.role === 'user').slice(-1).map(m => m.text).join(' ')}`)
  if (topic) add(`TOPIC T${plan!.topics.indexOf(topic) + 1}: ${topic.title}`, lessonText(topic, spot.kind === 'topic' ? 14_000 : 7000))
  for (const t of rank((plan?.topics ?? []).filter(t => t !== topic), words, t => ({ title: `${t.title} ${t.summary}`, text: lessonText(t, 20_000) })).slice(0, topic ? 1 : 3)) add(`TOPIC T${plan!.topics.indexOf(t) + 1}: ${t.title}`, lessonText(t, 5000))
  const here = spot.kind === 'problem' ? `${spot.fileId}/${spot.markerId}` : ''
  for (const p of rank(problems.filter(p => p.key !== here && texts.has(p.key)), wordsOf(question), p => ({ title: nameOf(p), text: texts.get(p.key)!.text })).slice(0, 3)) add(`PROBLEM ${tag(p)}: ${nameOf(p)}`, cut(plain(texts.get(p.key)!.text), 1500))
  // The lecture pages that speak of the question, named: those of the topic in play, and the one lecture whose name fits.
  const lectures = files.filter((f): f is FileRec => f.category === 'lecture' && !f.replacedBy)
  const want = new Map<string, FileRec>()
  for (const s of topic?.sources ?? []) { const f = files.find(x => x.id === s.fileId); if (f?.category === 'lecture') want.set(f.id, f) }
  for (const f of rank(lectures.filter(l => !want.has(l.id)), words, l => ({ title: l.name, text: '' })).slice(0, 1)) want.set(f.id, f)
  for (const f of [...want.values()]) for (const n of pickPages(await pagesOf(f), words)) {
    const text = (await pagesOf(f))[n - 1], place = isVideoNotes(f) ? `at ${text.split(' ')[0]}` : `page ${n}`
    add(`${isVideoNotes(f) ? 'VIDEO' : 'LECTURE PAGE'}: ${pretty(f.name)}, ${place}`, cut(plain(text), 2500))
    if (!saw.some(x => x.startsWith(pretty(f.name)))) saw.push(`${pretty(f.name)}, ${place}`)
  }
  add('PROBLEMS OF THE COURSE', ...problems.slice(0, 130).map((p, i) => `P${i + 1}: ${nameOf(p).slice(0, 110)}${done[status.get(p.key) ?? 'open'] ? ` (${done[status.get(p.key)!]})` : ''}`))
  add('THE CONVERSATION SO FAR', ...before.slice(-14).map(m => `${m.role === 'user' ? 'STUDENT' : 'YOU'}: ${cut(m.text.replace(BLOCK, '[drawing]'), m.role === 'user' ? 1500 : 1800)}`))
  return { context: out.join('\n\n'), images, labels, saw, links, brief: brief || `The course has these topics: ${(plan?.topics ?? []).map(t => t.title).join('; ').slice(0, 900)}` }
}

// Reading the answer ---------------------------------------------------------------------

/** Separates the answer from what the tutor wants to remember. */
export function readAnswer(answer: string): { text: string; add: string[]; drop: number[] } {
  const at = answer.search(/^[^\w\n]*={2,}\s*MEMORY\s*={2,}[^\w\n]*$/m), tail = at < 0 ? '' : answer.slice(at)
  const lines = (k: string) => [...tail.matchAll(new RegExp(`^\\W*${k}\\W*:\\s*(.+)$`, 'gmi'))].map(m => m[1].trim())
  return { text: (at < 0 ? answer : answer.slice(0, at)).trim(), add: lines('ADD').map(t => t.replace(/\*\*/g, '').slice(0, 220)).filter(t => t.length > 5).slice(0, 3), drop: lines('DROP').flatMap(t => (t.match(/\d+/g) ?? []).map(Number)) }
}
/** "[Kernels](T3)" becomes a link into the course. A name that does not exist stays plain text. */
export const linked = (text: string, links: Map<string, string>) => text.replace(/\[([^\]\n]+)\]\(\s*#?([TP]\d+)\s*\)/g, (_, name, tag) => (links.has(tag) ? `[${name}](${links.get(tag)})` : name))

export const MOST_NOTES = 30
export function noted(old: NotesRec | undefined, courseId: string, add: { id: string; text: string }[], drop: number[], now: number): NotesRec {
  const was = old ?? { id: courseId, courseId, notes: [], removed: [] }, gone = drop.flatMap(n => was.notes[n - 1]?.id ?? [])
  const same = (a: string, b: string) => a.toLowerCase().replace(/\W+/g, '') === b.toLowerCase().replace(/\W+/g, ''), kept = was.notes.filter(n => !gone.includes(n.id))
  const notes = [...kept, ...add.filter(a => !kept.some(n => same(n.text, a.text))).map(a => ({ ...a, at: now }))], over = notes.slice(0, Math.max(0, notes.length - MOST_NOTES)).map(n => n.id)
  return { ...was, notes: notes.slice(-MOST_NOTES), removed: [...new Set([...was.removed, ...gone, ...over])].slice(-200) }
}

