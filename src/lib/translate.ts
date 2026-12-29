import { backend } from './backend'
import { pretty } from './course'
import * as db from './db'
import { isLang, LANGUAGES, languageName, type Lang } from './languages'
import { askLocal, type By } from './local'
import { UseCloud } from './loop'
import { syncSoon } from './sync'
import { isBox, readBox, writeBox } from './boxes'
import { BLOCK, paragraphs } from './visuals'
import type { CourseRec, FileRec, LessonRec, Marker, PlanRec, TranslationRec, TypesetRec } from './types'

/*
 * Courses in other languages. The original texts are never changed: every translation is a record of its own that lists
 * the translated pieces of one text in order. It carries a fingerprint of the original, so a text that was written anew
 * counts as not translated. Where a piece is missing, the original is shown.
 */

// Taking texts apart and putting them together --------------------------------

const FIXED = /\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\\([\s\S]+?\\\)|\\begin\{(\w+\*?)\}[\s\S]+?\\end\{\1\}|\$[^$\n]+(?:\n(?!\s*\n)[^$\n]+)?\$|!\[[^\]]*\]\(fig:[^)]*\)|`[^`\n]+`/g
const wordy = (s: string) => /\p{L}{2}/u.test(s.replace(FIXED, ' '))
type Change = (s: string) => string
const one = (s: unknown, f: Change) => (typeof s === 'string' && wordy(s) ? f(s) : s)

/** Goes through everything in a text that has words, always in the same order. */
export function mapText(text: string, f: Change): string {
  const out: string[] = [], plain = (t: string) => { for (const p of paragraphs(t)) out.push(wordy(p) ? f(p.trim()) : p) }
  let at = 0
  for (const m of text.matchAll(BLOCK)) {
    plain(text.slice(at, m.index)); at = m.index + m[0].length
    if (m[1] === 'tip') { out.push(`\`\`\`tip\n${one(m[2], f)}\n\`\`\``); continue }
    // A proof can be long, so it is translated paragraph by paragraph like the text around it.
    if (isBox(m[1])) { const b = readBox(m[2]); out.push(writeBox(m[1], one(b.title, f) as string, paragraphs(b.text).map(p => (wordy(p) ? f(p.trim()) : p)).join('\n\n'))); continue }
    try {
      const o = JSON.parse(m[2]) as Record<string, any>
      for (const k of ['title', 'xlabel', 'ylabel']) if (k in o) o[k] = one(o[k], f)
      if (o.surface && typeof o.surface === 'object' && 'zlabel' in o.surface) o.surface.zlabel = one(o.surface.zlabel, f)
      for (const [list, k] of [['curves', 'name'], ['points', 'name'], ['lines', 'name'], ['parametric', 'name'], ['polar', 'name'], ['scatter', 'name'], ['nodes', 'label'], ['edges', 'label']]) if (Array.isArray(o[list])) for (const x of o[list]) if (x && k in x) x[k] = one(x[k], f)
      out.push(`\`\`\`${m[1]}\n${JSON.stringify(o)}\n\`\`\``)
    } catch { out.push(m[0]) }
  }
  plain(text.slice(at))
  return out.join('\n\n')
}
const change = {
  title: (t: string, f: Change) => one(t, f) as string,
  plan: (p: PlanRec, f: Change): PlanRec => ({ ...p, topics: p.topics.map(t => ({ ...t, title: one(t.title, f) as string, summary: one(t.summary, f) as string })) }),
  lesson: (l: LessonRec, f: Change): LessonRec => ({ ...l, sections: l.sections.map(s => ({ ...s, text: mapText(s.text, f) })), cards: l.cards.map(c => ({ q: mapText(c.q, f), a: mapText(c.a, f) })) }),
  typeset: (t: TypesetRec, f: Change): TypesetRec => ({ ...t, text: mapText(t.text, f), solution: mapText(t.solution, f) }),
  file: (x: { name: string; markers: Marker[] }, f: Change) => ({ name: one(x.name, f) as string, markers: x.markers.map(m => (m.skip ? m : { ...m, title: one(m.title, f) as string })) }),
}
const collect = (go: (f: Change) => unknown): string[] => { const out: string[] = []; go(s => { out.push(s); return s }); return out }
/** Fingerprint of the pieces of an original. */
export function mark(texts: string[]): string { let a = 5381, b = 52711; for (const c of texts.join('\u0000')) { const n = c.codePointAt(0)!; a = (a * 33) ^ n; b = (b * 31 + n) | 0 } return `${(a >>> 0).toString(36)}${(b >>> 0).toString(36)}` }

/** The pieces of one saved text, as its translations know them. */
export function textsOf(r: LessonRec | TypesetRec): { texts: string[]; sig: string } { const texts = collect(f => ('sections' in r ? change.lesson(r, f) : change.typeset(r, f))); return { texts, sig: mark(texts) } }
/** One part of a translated text as it is shown, and where in it each piece stands. */
export function piecesIn<R extends LessonRec | TypesetRec>(r: R, texts: (string | null)[], part: (r: R) => string): { text: string; pieces: { i: number; start: number; end: number }[] } {
  let n = 0
  const f: Change = s => { const i = n++; return `\uE000${i}\uE002${texts[i] ?? s}\uE001` }
  const marked = part(('sections' in r ? change.lesson(r, f) : change.typeset(r, f)) as R), pieces: { i: number; start: number; end: number }[] = []
  let text = ''
  for (const s of marked.split(/(\uE000\d+\uE002|\uE001)/)) { const m = /^\uE000(\d+)/.exec(s); if (m) pieces.push({ i: Number(m[1]), start: text.length, end: 0 }); else if (s === '\uE001') pieces[pieces.length - 1].end = text.length; else text += s }
  return { text, pieces }
}
/**
 * Carries a translation over to an original in which one place changed. Pieces before and after it stay. Where only
 * formulas changed, the translation gets the new ones. Otherwise the piece is shown in the original.
 */
export function followEdit(have: (string | null)[], old: string[], now: string[]): (string | null)[] {
  let a = 0, b = 0
  while (a < Math.min(old.length, now.length) && old[a] === now[a]) a++
  while (b < Math.min(old.length, now.length) - a && old[old.length - 1 - b] === now[now.length - 1 - b]) b++
  const same = old.length === now.length, words = (s: string) => s.replace(FIXED, '\uE000')
  return now.map((s, i) => {
    if (i < a) return have[i] ?? null
    if (i >= now.length - b) return have[i - now.length + old.length] ?? null
    let t = same ? have[i] ?? null : null
    if (t === null || words(old[i]) !== words(s)) return null
    const from = guard(old[i]).parts, to = guard(s).parts
    for (let k = 0; k < from.length; k++) if (from[k] !== to[k]) { if (t.split(from[k]).length !== 2) return null; t = t.replace(from[k], () => to[k]) }
    return t
  })
}

/** Formulas, figures and code are wrapped in tags, so that they can be put back exactly as they were. */
export function guard(s: string): { text: string; parts: string[] } { const parts: string[] = []; return { text: s.replace(FIXED, m => `<m${parts.push(m)}>${m}</m${parts.length}>`), parts } }
const bare = (s: string) => s.replace(/\\text\{[^{}]*\}/g, '').replace(/\s+/g, '')
/** null: the translation lost or doubled a formula, or it is no translation at all. */
export function unguard(answer: string, parts: string[], original: string): string | null {
  const seen = new Set<number>()
  let bad = false
  const t = answer.trim().replace(/<m(\d+)>([\s\S]*?)<\/m\1>|<m(\d+)\s*\/>/g, (_, a, inner, b) => {
    const n = Number(a ?? b), p = parts[n - 1]
    if (p === undefined || seen.has(n)) { bad = true; return '' }
    seen.add(n)
    // Words inside a formula may be translated. Everything else has to be the same.
    return inner && bare(inner) === bare(p) ? inner : p
  })
  return bad || seen.size !== parts.length || /<\/?m\d+/.test(t) || !t || t.length > original.length * 5 + 200 ? null : t
}
export function readNumbered(answer: string, cut: boolean): Map<number, string> {
  const parts = answer.replace(/\r/g, '').split(/^[^\w\n]*={2,}[ \t]*(\d+|END)[ \t]*={2,}[^\w\n]*$/m), out = new Map<number, string>(), whole = !cut || parts.includes('END')
  for (let i = 1; i < parts.length; i += 2) if (parts[i] !== 'END' && (whole || i < parts.length - 2)) out.set(Number(parts[i]), parts[i + 1].trim())
  return out
}

// What a course consists of -----------------------------------------------------

export interface Piece { what: string; texts: string[]; sig: string }
const piece = (what: string, texts: string[]): Piece[] => (texts.length ? [{ what, texts, sig: mark(texts) }] : [])
const fileTexts = (f: FileRec) => collect(g => change.file({ name: pretty(f.name), markers: f.markers }, g))
const planTexts = (course: CourseRec, plan?: PlanRec) => collect(f => { change.title(course.title, f); if (plan) change.plan(plan, f) })
export async function piecesOf(course: CourseRec): Promise<Piece[]> {
  const [plan, lessons, typeset, all] = await Promise.all([db.get('plan', course.id), db.list('lesson', course.id), db.list('typeset', course.id), db.list('file', course.id)])
  const files = all.filter(f => !f.deleted && !f.replacedBy && (f.category === 'exercise' || f.category === 'exam')).sort((a, b) => a.order - b.order), order = new Map((plan?.topics ?? []).map((t, i) => [`${course.id}/${t.id}`, i]))
  const mine = new Map(files.map((f, i) => [f.id, i])), fileOf = (t: TypesetRec) => mine.get(t.id.slice(0, t.id.indexOf('/')))
  return [
    ...piece('plan', planTexts(course, plan)),
    ...files.flatMap(f => piece(`file/${f.id}`, fileTexts(f))),
    ...lessons.filter(l => order.has(l.id)).sort((a, b) => order.get(a.id)! - order.get(b.id)!).flatMap(l => piece(`lesson/${l.id}`, collect(f => change.lesson(l, f)))),
    ...typeset.filter(t => fileOf(t) !== undefined).sort((a, b) => fileOf(a)! - fileOf(b)!).flatMap(t => piece(`typeset/${t.id}`, collect(f => change.typeset(t, f)))),
  ]
}
const idOf = (courseId: string, lang: string, what: string) => `${courseId}/${lang}/${what}`
const done = async (courseId: string) => new Map((await db.list('translation', courseId)).map(t => [t.id, t]))

/** Keeps what is translated already when a text gets new, moved or fewer pieces. `parts` are the texts it was made from. Where a piece is new, the original is shown. */
async function carry(courseId: string, what: string, now: string[], parts: { what: string; texts: string[]; /** What changed in all of its pieces. */ fix?: Change }[]) {
  const all = await db.list('translation', courseId), sig = mark(now), out: TranslationRec[] = []
  for (const lang of new Set(all.map(t => t.lang))) {
    const have = parts.map(p => { const sig = mark(p.texts); return all.find(t => t.lang === lang && t.what === p.what && t.sig === sig) })
    // If one of the texts is not translated yet, the whole counts as not translated, so that it can still be done.
    if (!now.length || !have.every((t): t is TranslationRec => !!t)) continue
    const known = new Map(parts.flatMap(({ texts, fix = (s: string) => s }, n) => texts.flatMap((s, i) => { const t = have[n].texts[i]; return t == null ? [] : [[fix(s), fix(t)] as const] })))
    out.push({ ...have[0], id: idOf(courseId, lang, what), what, sig, texts: now.map(s => known.get(s) ?? null), at: Date.now() })
  }
  if (out.length) await db.put('translation', ...out)
}
/** The names of the topics are translated together, so a change to one of them would hide all the others. */
export async function carryPlan(course: CourseRec, was: PlanRec, now: PlanRec) {
  const old = planTexts(course, was), next = planTexts(course, now)
  if (mark(old) !== mark(next)) await carry(course.id, 'plan', next, [{ what: 'plan', texts: old }])
}
export const carryLesson = (now: LessonRec, parts: { rec: LessonRec; fix?: Change }[]) => carry(now.courseId, `lesson/${now.id}`, textsOf(now).texts, parts.map(p => ({ what: `lesson/${p.rec.id}`, texts: textsOf(p.rec).texts, fix: p.fix })))

export interface LanguageState { lang: Lang; done: number; total: number; /** Being translated on this device right now. */ by?: By; /** Requests still needed in the cloud. */ requests: number }
export async function languagesOf(course: CourseRec): Promise<{ list: LanguageState[]; fresh: number; total: number }> {
  const [pieces, have, on] = await Promise.all([piecesOf(course), done(course.id), pending(course.id)])
  return { total: pieces.length, fresh: batches(pieces).length, list: (course.langs ?? []).filter(isLang).map(lang => { const left = pieces.filter(p => have.get(idOf(course.id, lang, p.what))?.sig !== p.sig); return { lang, done: pieces.length - left.length, total: pieces.length, by: on[lang] ? unpack(on[lang]!)[0] : undefined, requests: batches(left).length } }) }
}

// Showing it ----------------------------------------------------------------------

/** The language in which the AI answers in this course: the one that is being read. */
export const answerLang = (c: CourseRec | undefined): string => (isLang(c?.show) ? c.show : c?.lang ?? 'en')

export interface Shown { /** '' is the original. */ lang: '' | Lang; title(c: CourseRec, plan?: PlanRec): string; plan(c: CourseRec, p: PlanRec): PlanRec; lesson(l: LessonRec): LessonRec; typeset(t: TypesetRec): TypesetRec; name(f: FileRec): string; marker(f: FileRec, m: Marker): string }
export async function shownOf(course: CourseRec | undefined): Promise<Shown> {
  const lang = isLang(course?.show) ? course.show : '', list = lang ? (await db.list('translation', course!.id)).filter(t => t.lang === lang) : []
  return view(lang, new Map(list.map(t => [t.what, t])))
}
export function view(lang: Shown['lang'], map: Map<string, TranslationRec>): Shown {
  /** Only a translation of exactly this original counts. Otherwise the original object itself comes back. */
  const use = <T>(what: string, original: T, go: (f: Change) => T): T => {
    const t = map.get(what)
    if (!t || t.sig !== mark(collect(go))) return original
    let i = 0
    return go(s => t.texts[i++] ?? s)
  }
  const files = new Map<FileRec, { name: string; markers: Marker[] }>()
  const file = (f: FileRec) => { let x = files.get(f); if (!x) { const o = { name: pretty(f.name), markers: f.markers }; files.set(f, x = use(`file/${f.id}`, o, g => change.file(o, g))) } return x }
  const both = (c: CourseRec, p?: PlanRec) => use('plan', { title: c.title, plan: p }, f => ({ title: change.title(c.title, f), plan: p && change.plan(p, f) }))
  return {
    lang,
    title: (c, p) => both(c, p).title, plan: (c, p) => both(c, p).plan!,
    lesson: l => use(`lesson/${l.id}`, l, f => change.lesson(l, f)), typeset: t => use(`typeset/${t.id}`, t, f => change.typeset(t, f)),
    name: f => file(f).name, marker: (f, m) => file(f).markers.find(x => x.id === m.id)?.title ?? m.title,
  }
}
export async function showLanguage(courseId: string, lang: '' | Lang) { await db.update('course', courseId, c => ({ ...c!, show: lang })); syncSoon() }

// Translating -----------------------------------------------------------------------

const ROOM = 9000
/** Small texts share a request. */
export function batches(pieces: Piece[]): Piece[][] {
  const out: Piece[][] = []
  let size = Infinity
  for (const p of pieces) { const n = p.texts.reduce((a, t) => a + t.length + 12, 0); if (size + n > ROOM) { out.push([]); size = 0 } out[out.length - 1].push(p); size += n }
  return out
}
/** Languages that this device is working on. Kept on the device, like the writing of a course. */
type Queued = By | { by: By; model?: string }
const unpack = (v: Queued): [By, string | undefined] => (typeof v === 'string' ? [v, undefined] : [v.by, v.model])
const pending = async (courseId: string) => (await db.meta<Partial<Record<Lang, Queued>>>(`translate:${courseId}`)) ?? {}
export const waiting = async (courseId: string): Promise<[Lang, By, string | undefined] | undefined> => {
  const first = Object.entries(await pending(courseId))[0] as [Lang, Queued] | undefined
  return first && [first[0], ...unpack(first[1])]
}
export async function queue(courseId: string, lang: Lang, by: By | null, model?: string) {
  const { [lang]: _, ...rest } = await pending(courseId)
  const val: Queued | undefined = by ? (model ? { by, model } : by) : undefined
  await db.setMeta(`translate:${courseId}`, val ? { ...rest, [lang]: val } : rest)
  if (!by) return
  const fails = (await db.meta<Record<string, number>>(`fails:${courseId}`)) ?? {}
  await db.setMeta(`fails:${courseId}`, Object.fromEntries(Object.entries(fails).filter(([k]) => !k.startsWith(`t:${lang}:`))))
  await db.update('course', courseId, c => ({ ...c!, show: lang, langs: [...new Set([...(c!.langs ?? []), lang])] }))
  syncSoon()
}
/** Deletes only the translations into one language. */
export async function dropLanguage(courseId: string, lang: Lang) {
  await queue(courseId, lang, null)
  await db.update('course', courseId, c => ({ ...c!, show: c!.show === lang ? '' : c!.show, langs: (c!.langs ?? []).filter(l => l !== lang) }))
  for (const t of await db.list('translation', courseId)) if (t.lang === lang) await db.update('translation', t.id, o => ({ id: o!.id, courseId, lang, what: o!.what, sig: '', texts: [], model: '', at: Date.now(), gone: true }) as never)
  syncSoon()
}

/** The next texts to translate, for the writer. null: everything is done, or failed three times. waiting: there is more, but not now. */
export async function nextBatch(course: CourseRec, lang: Lang, fails: Record<string, number>, blocked: (id: string) => boolean = () => false): Promise<{ id: string; label: string; run: (by: By, model?: string) => Promise<void> } | 'waiting' | null> {
  const pieces = await piecesOf(course), have = await done(course.id), left = pieces.filter(p => have.get(idOf(course.id, lang, p.what))?.sig !== p.sig), open = left.filter(p => (fails[`t:${lang}:${p.what}`] ?? 0) < 3), todo = open.filter(p => !blocked(`t:${lang}:${p.what}`))
  if (!todo.length) return open.length ? 'waiting' : null
  const first = todo[0], id = `t:${lang}:${first.what}`, some = fails[id] ? [first] : batches(todo)[0]
  return { id, label: `Translating into ${LANGUAGES[lang]}, ${pieces.length - left.length} of ${pieces.length} texts done`, run: (by, model) => translate(course, lang, some, by, model) }
}
/** A long text in pieces that a small model can translate without losing its end. They end after a line or sentence, and never inside of a tag. */
export function portions(text: string, most = 2400): string[] {
  const out = ['']
  for (const part of text.match(/(?:<m(\d+)>[\s\S]*?<\/m\1>|(?!\n|[.!?:;]\s)[\s\S])*(?:\n|[.!?:;]\s|$)/g) ?? []) { if (out[out.length - 1] && out[out.length - 1].length + part.length > most) out.push(''); out[out.length - 1] += part }
  return out
}
async function translate(course: CourseRec, lang: Lang, pieces: Piece[], by: By, chosenModel?: string) {
  const flat = pieces.flatMap(p => p.texts), guarded = flat.map(guard), out: (string | null)[] = flat.map(() => null)
  let model = ''
  const open = () => out.flatMap((t, i) => (t === null ? [i] : []))
  // A second try only for what was lost or damaged.
  for (let round = 0; round < 2 && open().length; round++) {
    if (by === 'device') try {
      for (const i of open()) {
        let text = ''
        for (const part of portions(guarded[i].text)) {
          const r = await askLocal(`You translate texts of a university course into ${languageName(lang)}. Answer only with the translation, without a comment. Keep Markdown. Copy everything between tags like <m1> and </m1> exactly, together with the tags. If the text already is in ${languageName(lang)}, repeat it.`, part.trim(), Math.min(900, Math.round(part.length / 2) + 80), undefined, 0, { whole: true })
          model = r.model; text += r.text.replace(/^["“„](.*)["”“]$/s, '$1') + (/\s*$/.exec(part)?.[0] ?? '')
        }
        out[i] = unguard(text, guarded[i].parts, flat[i])
      }
    // What is translated already stays. The cloud only gets the rest.
    } catch (e) { if (!(e instanceof UseCloud)) throw e; by = 'cloud' }
    if (by === 'cloud') {
      const ask = open(), terms = await glossary(course, lang)
      const r = await backend.ai({ mode: 'translate', lang, title: course.title, labels: [], ...(chosenModel ? { model: chosenModel } : {}), context: [...(terms.length ? ['ALREADY TRANSLATED, use the same terms:', ...terms, ''] : []), ...ask.flatMap((i, n) => [`=== ${n + 1} ===`, guarded[i].text])].join('\n') }, [])
      const got = readNumbered(String(r.text), !!r.cut)
      model = String(r.model); ask.forEach((i, n) => { const t = got.get(n + 1); if (t !== undefined) out[i] = unguard(t, guarded[i].parts, flat[i]) })
    }
  }
  if (open().length > flat.length / 2) throw new Error('not translated')
  let at = 0
  const now = Date.now()
  await db.put('translation', ...pieces.map((p): TranslationRec => ({ id: idOf(course.id, lang, p.what), courseId: course.id, lang, what: p.what, sig: p.sig, texts: out.slice(at, at += p.texts.length), model, at: now })))
}
/** Titles that are translated already, so that a term has the same name everywhere. */
async function glossary(course: CourseRec, lang: Lang): Promise<string[]> {
  const t = await db.get('translation', idOf(course.id, lang, 'plan')), from = planTexts(course, await db.get('plan', course.id))
  return t && t.sig === mark(from) ? from.flatMap((s, i) => (s.length < 90 && t.texts[i] ? [`${s} = ${t.texts[i]}`] : [])).slice(0, 40) : []
}

/** Two texts of the same thing, paragraph by paragraph, as far as they belong together. */
export function zipTexts(a: string, b: string): [string, string | null][] {
  const A = paragraphs(a), B = paragraphs(b)
  return A.map((p, i) => [p, B[i] ?? null])
}
