import * as db from './db'
import { askHealed, askLocalHealed } from './heal'
import { load, flush, newId } from '../pen/ink'
import { snapshot, type PageSpec } from '../pen/surface'
import { answerOf, isPractice, isText, regionOf, type Problem } from './course'
import { strokeLines, type InkLine } from './lines'
import { workLabel } from './answers'
import type { AiMark, AiSolutionRec, CheckMark, CheckRec, CourseRec, FileRec, Stroke } from './types'
import { openFile, syncSoon } from './sync'
import { codeAnswer, typedText } from './typed'
import type { By } from './local'
import { orCloud } from './loop'
import { problemText } from './writer'
import { answerLang } from './translate'
import { languageName } from './languages'

export const AI_ERRORS: Record<string, string> = {
  signin: 'Sign in to use the AI check. Everything else works without an account.',
  empty: 'There is nothing to check yet. Write or type your solution first.',
  nokey: 'The AI is not set up yet: the server has no Gemini or OpenRouter key.',
  packages: 'AI only used Python packages that do not run here, so nothing was saved. Try again, or choose Google Colab as the place where it runs.',
  refused: 'The AI models refused this request. Try again, or choose another model in the admin panel.',
  setup: 'The AI models are not set up correctly right now. The admin panel shows the reason.',
  daily: 'You have used up today’s AI requests. The limit resets tomorrow.',
  nomodel: 'This course is written by the AI on a device, and none is turned on here. Turn one on in the settings, or let the cloud AI write the rest.',
  model: 'This model is no longer offered. Choose another one, also in the settings if it is your own.',
  busy: 'All free AI models are busy right now. Your work is saved, so try again in a few minutes.',
  blocked: 'This account is paused. Ask the person who runs akademiq.',
  notext: 'This problem is still syncing to this device. Try again in a moment.',
  local: 'The AI on this device could not answer. Try the cloud AI instead.',
  loop: 'The AI on this device kept repeating itself, so its answer was not used. Try again, or use the cloud AI.',
  toolong: 'This text is too long for the AI on this device. Select less, or use the cloud AI.',
  scan: 'This problem has no readable text, so only the cloud AI can work on it.',
  ownkey: 'The provider does not accept your API key. Check it in the settings, under “Your own AI”.',
  owncredit: 'Your account with the AI provider has no credit left, or no payment set up.',
  ollama: 'Ollama does not answer. Start it on this computer, and check that it allows akademiq.app (see the settings).',
  novision: 'This Ollama model cannot see pictures, and this task needs them. Choose one that can, such as a vision model, or use another AI for it.',
  moved: 'This passage could not be found in the saved text. It may have changed in the meantime, so select it again.',
  oneparagraph: 'In a translation, only one paragraph can be changed at a time. Select less text.',
  unusable: 'The AI gave no usable answer for this passage, so nothing was changed. Try again, or select less text.',
  'no variant': 'The AI did not manage a new version of this exercise, so nothing was saved. Try again, or choose another model.',
  'no steps': 'The AI made no usable lesson from this part. Try again, or choose another model.',
  pasteclosed: 'You stopped before an answer was pasted, so nothing was changed.',
  size: 'These pages are too large to send together.',
}
export const aiError = (e: unknown) => {
  const m = e instanceof Error ? e.message : ''
  return AI_ERRORS[m] ?? (navigator.onLine ? 'The AI could not answer. Try again in a moment.' : 'You are offline. The AI needs an internet connection.')
}

/** A third of the stroke has to be there: a tail that hangs over the border still belongs to the problem next to it. */
export const inside = (s: Stroke, p: PageSpec) => { const y0 = (p.y0 ?? 0) * p.h * 10, y1 = (p.y1 ?? 1) * p.h * 10; let n = 0; for (let i = 1; i < s.p.length; i += 3) if (s.p[i] >= y0 && s.p[i] <= y1) n++; return n * 9 >= s.p.length }

/** Only pages that carry handwriting: from the writing area, and from the problem's own PDF region. */
export async function writtenPages(p: Problem, work: PageSpec[]): Promise<{ page: PageSpec; strokes: Stroke[] }[]> {
  await flush()
  const out: { page: PageSpec; strokes: Stroke[] }[] = []
  for (const page of [...(await regionOf(p.file, p.index)), ...work]) {
    const strokes = (await load(page.key)).filter(s => inside(s, page))
    if (strokes.length) out.push({ page, strokes })
  }
  return out
}

/** Practice problems and Markdown exercises have no pages, so the AI gets their text. So does a solution that is a text file. */
export async function asText(p: Problem, solution: FileRec | null = null) {
  if (!isPractice(p.file)) {
    const read = async (f: FileRec, most: number) => (await (await openFile(f.sha)).text()).trim().slice(0, most)
    const official = solution && isText(solution) ? await read(solution, 7000) : '', textual = isText(p.file)
    if (!textual && !official) return null
    const statement = textual ? await read(p.file, 12_000) : p.file.intro
    if (textual && !statement) throw new Error('notext')
    const context = [statement && (textual ? `PROBLEM STATEMENT:\n${statement}` : statement), official && `OFFICIAL SOLUTION:\n${official}`].filter(Boolean).join('\n\n')
    return { ...(textual ? { textual, fromFile: true } : {}), ...(official ? { hasSolution: true } : {}), context }
  }
  const t = await db.get('typeset', p.key)
  if (!t) throw new Error('notext')
  return { textual: true, hasSolution: true, context: `PROBLEM STATEMENT:\n${t.text}\n\nMODEL SOLUTION:\n${t.solution}` }
}
/** The official solution of a problem as images. A file that is not separated is sent as a whole, and says so. */
export async function officialShots(p: Problem, solution: FileRec | null, secret = '') {
  const pages = solution ? await answerOf(p, solution) : null, whole = !!pages && p.index >= 0 && !solution!.markers.length
  const images = pages ? await shots(pages, whole ? 16 : 8) : []
  return { images, labels: images.map(() => `OFFICIAL SOLUTION${secret}${whole ? ' of the WHOLE sheet, find this problem' : ''}`) }
}
/** Names the problem as it is printed, so that the AI cannot mix it up with a neighbour. */
const nameOf = (p: Problem) => (p.index < 0 ? 'the whole sheet' : `${p.marker.label} ${p.marker.title}`.trim())
export async function shots(pages: PageSpec[], max: number) { const out: string[] = []; for (const p of pages.slice(0, max)) out.push(await snapshot(p, [])); return out }

/** What the AI gets of the code of a problem. Nothing if none was written. */
async function codeOf(p: Problem) {
  const c = await codeAnswer(p.key)
  return c.code ? { code: c.code, codeLang: c.lang, codeOut: c.out || undefined } : {}
}

/** Sends written pages, the typed answer and the code to the AI. With `exam`, the score is in points of the exam and missing parts count, and there is no code. */
export async function askCheck(course: CourseRec, p: Problem, mine: { page: PageSpec; strokes: Stroke[] }[], solution: FileRec | null, exam?: number, typed = '') {
  const problem = await shots(await regionOf(p.file, p.index), 6), solved = await officialShots(p, solution)
  // Each written line gets its number beside it, on the picture for the AI only. The answer names the number, not a place.
  const pages: string[] = [], sent = mine.slice(0, 10).map(m => ({ ...m, lines: strokeLines(m.strokes, m.page) }))
  for (const m of sent) pages.push(await snapshot(m.page, m.strokes, 1200, m.lines))
  const r = await askHealed({
    mode: 'check', lang: answerLang(course), title: nameOf(p), points: exam ?? p.marker.points, exam: exam !== undefined || undefined, typed: typed || undefined, ...(exam === undefined ? await codeOf(p) : {}), context: p.file.category === 'exercise' ? p.file.intro : undefined,
    hasSolution: !!solved.images.length, ...(await asText(p, solution)), labels: [...problem.map(() => 'PROBLEM STATEMENT'), ...solved.labels, ...sent.map(m => workLabel(m.lines.length))],
  }, [...problem, ...solved.images, ...pages])
  return { score: r.score, good: r.good, wrong: r.wrong, summary: r.summary, model: r.model, official: !!solved.images.length || (!!solution && isText(solution)), marks: pinned(r.marks, sent) } as Pick<CheckRec, 'score' | 'good' | 'wrong' | 'summary' | 'model' | 'official' | 'marks'>
}

/** Keeps every mark with the page it was drawn on, so that it stays there however the pages change later. A line number becomes the exact box of that line's ink. */
export function pinned(marks: AiMark[] | undefined, mine: { page: PageSpec; strokes?: Stroke[]; lines?: InkLine[] }[]): CheckMark[] | undefined {
  const found = new Map<number, InkLine[]>()
  const linesOf = (i: number) => { const m = mine[i], l = found.get(i) ?? m?.lines ?? (m?.strokes ? strokeLines(m.strokes, m.page) : []); found.set(i, l); return l }
  return marks?.flatMap((m): CheckMark[] => {
    const at = mine[m.image]?.page, place = at ? { page: at.key, band: [at.y0 ?? 0, at.y1 ?? 1] as [number, number] } : {}
    if (m.line === undefined) return m.box ? [{ ...m, box: m.box, shape: m.shape ?? 'box', ...place }] : []
    // No such line: better no mark than one in an empty place.
    const l = linesOf(m.image).find(l => l.line === m.line)
    return l ? [{ ...m, box: l.box, shape: l.block ? 'box' : 'underline', ...place }] : []
  })
}

export async function checkWork(course: CourseRec, p: Problem, work: PageSpec[], solution: FileRec | null): Promise<CheckRec> {
  const mine = await writtenPages(p, work), typed = await typedText(p.key)
  if (!mine.length && !typed && !(await codeAnswer(p.key)).code) throw new Error('empty')
  const rec: CheckRec = { id: newId(), courseId: course.id, problemId: p.key, at: Date.now(), ...(await askCheck(course, p, mine, solution, undefined, typed)) }
  await db.put('check', rec)
  syncSoon()
  return rec
}

/** Asks for the next small step. Works with an empty page too: then the hint is about how to begin. */
export const askHint = (course: CourseRec, p: Problem, work: PageSpec[], solution: FileRec | null, by: By = 'cloud', model?: string): Promise<void> => orCloud(by, by => hintBy(course, p, work, solution, by, model))
async function hintBy(course: CourseRec, p: Problem, work: PageSpec[], solution: FileRec | null, by: By, model?: string): Promise<void> {
  const keep = async (text: string, model: string) => { await db.update('hint', p.key, old => ({ id: p.key, courseId: course.id, list: [...(old?.list ?? []), { id: newId(), at: Date.now(), text: text.trim(), model }] })); syncSoon() }
  if (by === 'device') {
    const had = (await db.get('hint', p.key))?.list.slice(-2).map(h => `- ${h.text.slice(0, 250)}`) ?? [], typed = await typedText(p.key), code = await codeAnswer(p.key)
    const r = await askLocalHealed(`You are a patient university tutor. A student is stuck on a problem. Give exactly one hint in 1 to 3 short sentences in ${language(course)}: the idea, definition or formula to think of first. Never solve the problem and never state a result. Write formulas in LaTeX between $ signs. No heading.`, `Problem:\n${await problemText(p)}${typed ? `\n\nWhat the student has typed so far:\n${typed.slice(0, 1500)}` : ''}${code.code ? `\n\nThe student's ${code.lang} code so far:\n${code.code.slice(0, 2000)}${code.out ? `\n\nOutput of its last run:\n${code.out.slice(-600)}` : ''}` : ''}${had.length ? `\n\nHints the student already has, do not repeat them:\n${had.join('\n')}` : ''}\n\nGive one hint.`, 220)
    return keep(r.text, r.model)
  }
  const mine = await writtenPages(p, work), typed = await typedText(p.key)
  const problem = await shots(await regionOf(p.file, p.index), 6), solved = await officialShots(p, solution, ' (secret)')
  const pages: string[] = []
  for (const m of mine.slice(-8)) pages.push(await snapshot(m.page, m.strokes))
  const r = await askHealed({
    mode: 'hint', model, lang: answerLang(course), title: nameOf(p), points: p.marker.points, typed: typed || undefined, ...(await codeOf(p)), context: p.file.category === 'exercise' ? p.file.intro : undefined,
    hasSolution: !!solved.images.length, ...(await asText(p, solution)), earlier: (await db.get('hint', p.key))?.list.slice(-6).map(h => h.text) ?? [],
    labels: [...problem.map(() => 'PROBLEM STATEMENT'), ...solved.labels, ...pages.map(() => "STUDENT'S WORK so far")],
  }, [...problem, ...solved.images, ...pages])
  await keep(String(r.text), String(r.model))
}

const language = (c: CourseRec) => languageName(answerLang(c))
export const writeSolution = (course: CourseRec, p: Problem, by: By = 'cloud', model?: string): Promise<AiSolutionRec> => orCloud(by, by => solveBy(course, p, by, model))
async function solveBy(course: CourseRec, p: Problem, by: By, model?: string): Promise<AiSolutionRec> {
  const problem = by === 'device' ? [] : await shots(await regionOf(p.file, p.index), 6)
  const r = by === 'device' ? await askLocalHealed(`You are a university tutor. Solve the problem step by step in ${language(course)}, part by part, and state the result of each part. If information is missing, say so. Write formulas in LaTeX between $ signs.`, await problemText(p), 900) : await askHealed({ mode: 'solve', model, lang: answerLang(course), title: nameOf(p), points: p.marker.points, context: p.file.category === 'exercise' ? p.file.intro : undefined, ...(isText(p.file) ? await asText(p) : {}), labels: problem.map(() => 'PROBLEM STATEMENT') }, problem)
  const rec: AiSolutionRec = { id: p.key, courseId: course.id, text: r.cut ? `${r.text}\n\n*The AI stopped here, so the end is missing. Ask again for the whole solution.*` : r.text, model: r.model, at: Date.now() }
  await db.put('aisolution', rec)
  syncSoon()
  return rec
}
