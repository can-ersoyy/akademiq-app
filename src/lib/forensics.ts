import { askHealed, askLocalForm } from './heal'
import { flat, form, list, listOf, oneOf, parseForm, SLASHES, text } from './forms'
import { LEVELS, USUAL_LEVEL } from './level'
import { PROBLEM_RULES, problemForm, problemsText } from './practice'
import { LoopError, orCloud, UseCloud } from './loop'
import { pretty, isPractice, problemsOf } from './course'
import * as db from './db'
import { guessMinutes, paperOf } from './exam'
import { languageName } from './languages'
import type { By } from './local'
import { keepMock, type MockPart } from './mock'
import { shares } from './notebookai'
import { readPractice } from './parse'
import { syncSoon } from './sync'
import { answerLang } from './translate'
import { wordsOf } from './tutor'
import type { CourseRec, ExamStyle, FileRec, Fingerprint, LessonRec, Level, Topic, TopicRef } from './types'
import { onlyWords } from './visuals'
import { problemText } from './writer'

/*
 * What the past exams of a course have in common. Counting happens here, without AI and without the internet. An AI can
 * then read the problems and describe the habits behind the numbers. That is kept in the course, so it is only done
 * again when the exams change. Both together are the plan for a boss exam.
 */

export const STYLES: Record<ExamStyle, string> = { calculation: 'Calculations', proof: 'Proofs and derivations', concept: 'Understanding', trick: 'Tricks and edge cases' }
const KINDS = Object.keys(STYLES) as ExamStyle[]

/** Real past exams. Mock exams that were made here say nothing about the professor. */
export const pastExams = (files: FileRec[]) => files.filter(f => f.category === 'exam' && !f.deleted && !f.replacedBy && !isPractice(f))

const year = (s: string) => (s.length === 4 ? Number(s) : 2000 + Number(s))
/** When an exam was written, as a year with a fraction, from its name, its folder or its cover page. null: it does not say. */
export function whenOf(f: Pick<FileRec, 'name' | 'path' | 'intro'>): number | null {
  for (const raw of [f.name, f.path, (f.intro ?? '').slice(0, 1500)]) {
    const s = raw.replace(/_/g, ' '), again = /retake|resit|wiederholung|nachklausur|nachholklausur/i.test(s) ? 0.1 : 0
    const winter = /\b(?:WS|WiSe|Wintersemester|HS)\s*-?(20\d\d|\d\d)/i.exec(s)
    // The exam of a winter semester is written at its end, so in the year after.
    if (winter) return year(winter[1]) + 1.1 + again
    const summer = /\b(?:SS|SoSe|Sommersemester|FS|Summer|Spring)\s*-?(20\d\d|\d\d)(?!\d)/i.exec(s)
    if (summer) return year(summer[1]) + 0.5 + again
    const fall = /\b(?:Fall|Autumn|Winter)\s*-?(20\d\d)(?!\d)/i.exec(s)
    if (fall) return year(fall[1]) + 0.9 + again
    const day = /\b(20\d\d)-(\d\d)-\d\d\b/.exec(s) ?? /\b\d{1,2}\.\s?(\d{1,2})\.\s?(20\d\d)\b/.exec(s)
    if (day) { const [y, m] = day[1].length === 4 ? [day[1], day[2]] : [day[2], day[1]]; return Number(y) + (Number(m) - 1) / 12 }
    const only = /(?<!\d)(20[0-4]\d)(?!\d)/.exec(s)
    if (only) return Number(only[1]) + 0.5 + again
  }
  return null
}

const SIGNS: Record<ExamStyle, RegExp> = {
  proof: /\bprove\b|\bproof\b|\bshow that\b|\bderive\b|\bbeweis\w*|\bzeigen? sie\b|\bzeige\b|\bherleit\w*|\bleiten? sie\b/gi,
  calculation: /\bcalculate\b|\bcompute\b|\bdetermine\b|\bevaluate\b|\bsolve\b|\bfind the\b(?! (?:error|mistake))|\bberechne\w*|\bbestimme\w*|\blösen? sie\b|\blöse\b|\bermittel\w*/gi,
  concept: /\bexplain\b|\bdescribe\b|\bdefine\b|\bcompare\b|\bdiscuss\b|\bwhy\b|\bjustify\b|\btrue or false\b|\berklär\w*|\bbeschreib\w*|\bdefinier\w*|\bvergleich\w*|\bwarum\b|\bbegründe\w*|\bnennen? sie\b|\b(?:wahr|richtig) oder falsch\b/gi,
  trick: /\bcounter-?example\w*|\bedge cases?\b|\bspecial cases?\b|\bdegenerate\b|\bfind the (?:error|mistake)\b|\bgegenbeispiel\w*|\bsonderf[aä]ll\w*|\brandf[aä]ll\w*|\b(?:finden? sie|finde) den fehler\b/gi,
}
/** How a problem divides between the styles, by the words with which it asks. null: it has none of them. */
export function styleOf(text: string): Record<ExamStyle, number> | null {
  const n = KINDS.map(k => text.match(SIGNS[k])?.length ?? 0), all = n.reduce((a, b) => a + b, 0)
  return all ? Object.fromEntries(KINDS.map((k, i) => [k, n[i] / all])) as Record<ExamStyle, number> : null
}

/** The topic whose name fits a problem best, for problems that nobody has sorted into the topics yet. */
export function guessTopic(text: string, topics: Pick<Topic, 'id' | 'title'>[]): string | null {
  const t = text.toLowerCase(), stem = (w: string) => (w.length > 6 ? w.slice(0, -2) : w)
  let best: string | null = null, most = 0.5
  for (const x of topics) { const words = wordsOf(x.title), s = words.length ? words.filter(w => t.includes(stem(w))).length / words.length : 0; if (s > most) { best = x.id; most = s } }
  return best
}

export interface TopicRow { id: string; title: string; problems: number; /** Points that are printed on the exams. */ points: number; /** The average share of an exam, from 0 to 1. */ share: number; /** In how many exams it was. */ exams: number; /** How many of the newest exams in a row did not have it. null: the order of the exams is not known. */ missed: number | null; /** After how many exams it usually came back. */ gap: number | null }
export interface PairRow { a: string; b: string; /** Problems about both, and exams that had both. */ problems: number; exams: number }
export interface LikelyRow { topic: TopicRef; level: 'high' | 'medium'; why: string }
export interface Report {
  exams: { file: FileRec; when: number | null; problems: number; points: number; /** Its problems are not separated. */ whole: boolean }[]
  problems: number; points: number
  /** Problems without a topic, and those whose topic was only guessed from its name. */
  loose: number; guessed: number
  /** True if every exam says when it was written. */
  dated: boolean
  topics: TopicRow[]; pairs: PairRow[]
  /** Shares from 0 to 1, together 1. null: no problem says how it asks. `read` are the problems that do. */
  styles: Record<ExamStyle, number> | null; read: number
  likely: LikelyRow[]
}
const percent = (n: number) => `${Math.round(n * 100)} %`
const sum = (l: number[]) => l.reduce((a, b) => a + b, 0)
export const middle = (l: number[]) => { const s = [...l].sort((a, b) => a - b), m = s.length >> 1; return !s.length ? 0 : s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2 }

/** Counts everything that can be known without AI. `texts` are the problems that can be read already, by their keys. */
export function reportOf(files: FileRec[], topics: Pick<Topic, 'id' | 'title' | 'problems'>[], texts: Map<string, string> = new Map()): Report {
  const dates = pastExams(files).map(file => ({ file, when: whenOf(file) })), dated = dates.length > 0 && dates.every(d => d.when !== null)
  dates.sort((a, b) => (dated ? a.when! - b.when! : 0) || a.file.order - b.file.order)
  const sorted = new Map<string, string[]>()
  for (const t of topics) for (const k of t.problems) sorted.set(k, [...(sorted.get(k) ?? []), t.id])
  const rows = new Map(topics.map(t => [t.id, { problems: 0, points: 0, share: 0, at: new Set<number>() }])), pairs = new Map<string, { problems: number; at: Set<number> }>()
  const styles = { calculation: 0, proof: 0, concept: 0, trick: 0 }, pairOf = (a: string, b: string) => { const k = [a, b].sort().join('\n'), p = pairs.get(k) ?? { problems: 0, at: new Set<number>() }; pairs.set(k, p); return p }
  let loose = 0, guessed = 0, read = 0
  const exams = dates.map(({ file, when }, at) => {
    const ps = problemsOf(paperOf(file)), known = ps.flatMap(p => p.marker.points || []), usual = known.length ? sum(known) / known.length : 1, total = sum(ps.map(p => p.marker.points || usual)), here = new Set<string>()
    for (const p of ps) {
      const text = `${p.marker.title}\n${texts.get(p.key) ?? ''}`, part = (p.marker.points || usual) / total
      let mine = sorted.get(p.key) ?? []
      if (!mine.length) { const g = p.index < 0 && !texts.has(p.key) ? null : guessTopic(text, topics); if (g) { mine = [g]; guessed++ } else loose++ }
      for (const id of mine) { const r = rows.get(id)!; r.problems++; r.points += (p.marker.points ?? 0) / mine.length; r.share += part / mine.length; r.at.add(at); here.add(id) }
      mine.forEach((a, i) => mine.slice(i + 1).forEach(b => pairOf(a, b).problems++))
      const s = styleOf(text)
      if (s) { read++; for (const k of KINDS) styles[k] += s[k] * part }
    }
    const ids = [...here]
    ids.forEach((a, i) => ids.slice(i + 1).forEach(b => pairOf(a, b).at.add(at)))
    return { file, when, problems: ps.length, points: sum(known), whole: ps.length === 1 && ps[0].index < 0 }
  })
  const n = exams.length, list = topics.map((t): TopicRow => {
    const r = rows.get(t.id)!, at = [...r.at].sort((a, b) => a - b), k = at.length
    return { id: t.id, title: t.title, problems: r.problems, points: Math.round(r.points * 10) / 10, share: n ? r.share / n : 0, exams: k, missed: dated && k ? n - 1 - at[k - 1] : null, gap: dated && k > 1 ? (at[k - 1] - at[0]) / (k - 1) : null }
  }).sort((a, b) => b.share - a.share || b.exams - a.exams)
  const all = sum(Object.values(styles))
  return {
    exams, problems: sum(exams.map(e => e.problems)), points: sum(exams.map(e => e.points)), loose, guessed, dated, topics: list, read,
    pairs: [...pairs].map(([k, p]) => ({ a: k.split('\n')[0], b: k.split('\n')[1], problems: p.problems, exams: p.at.size }))
      // Topics that only share an exam say little, unless they do so nearly every time.
      .filter(p => p.problems > 0 || (n >= 3 && p.exams * 3 >= n * 2)).sort((a, b) => b.problems - a.problems || b.exams - a.exams).slice(0, 5),
    styles: all ? Object.fromEntries(KINDS.map(k => [k, styles[k] / all])) as Report['styles'] : null,
    likely: likelyOf(list, n),
  }
}
/** Topics that come nearly every time, and those that have been away for longer than usual. One exam alone shows no pattern. */
export function likelyOf(topics: TopicRow[], n: number): LikelyRow[] {
  if (n < 2) return []
  return topics.flatMap(t => {
    const often = t.exams / n, worth = `about ${percent(t.share)} of the points`
    if (t.exams < 2) return []
    const overdue = !!t.missed && t.gap !== null && t.missed >= t.gap
    if (!overdue && often < 0.6) return []
    const why = overdue ? `Overdue: in ${t.exams} of ${n} past exams, but not in the last ${t.missed === 1 ? 'one' : t.missed}. It is worth ${worth}.` : `${t.exams === n ? `In all ${n}` : `In ${t.exams} of ${n}`} past exams, with ${worth}.`
    return [{ row: { topic: { id: t.id, title: t.title }, level: often >= (overdue ? 0.5 : 0.8) ? 'high' as const : 'medium' as const, why }, s: often + t.share }]
  }).sort((a, b) => b.s - a.s).slice(0, 7).map(x => x.row)
}

/** Changes when an exam is added, removed, replaced or separated in another way. */
export function sigOf(files: FileRec[]): string {
  const s = pastExams(files).map(f => `${f.id}:${f.sha}:${f.markers.filter(m => !m.skip).map(m => `${m.id}=${m.points ?? ''}`).join()}`).sort().join('|')
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193) >>> 0
  return `${pastExams(files).length}-${h.toString(36)}`
}

const line = (s: string, n: number) => s.replace(/\s+/g, ' ').trim().slice(0, n)
/** Reads what the AI says about the exams. null: nothing in it can be used. */
export function readFingerprint(text: string, cut: boolean, topics: Pick<Topic, 'id' | 'title'>[]): Omit<Fingerprint, 'sig' | 'exams' | 'model' | 'at'> | null {
  const out: Omit<Fingerprint, 'sig' | 'exams' | 'model' | 'at'> = { habits: [], traps: [], combos: [], phrases: [], likely: [] }, styles: Partial<Record<ExamStyle, number>> = {}
  const ref = (s: string): TopicRef | null => {
    const code = /^\W*T\s?(\d+)\b/.exec(s), title = line(s.replace(/[*`]/g, ''), 140), t = code ? topics[Number(code[1]) - 1] : topics.find(t => t.title.toLowerCase() === title.toLowerCase())
    return t ? { id: t.id, title: t.title } : code || !title ? null : { title }
  }
  const lines = text.replace(/\r/g, '').split('\n')
  if (cut) lines.pop()
  for (const l of lines) {
    const [head, ...r] = l.replace(/^[\s*>#`-]+/, '').split('|'), kind = head.replace(/\W/g, '').toUpperCase()
    // The last field is free text, where a formula can have the same sign.
    const rest = (n: number) => line(r.slice(n).join('|'), 600)
    if (kind === 'STYLE') { const k = KINDS.find(k => r[0]?.toLowerCase().includes(k)), n = Number(/\d+(?:\.\d+)?/.exec(r[1] ?? '')?.[0]); if (k && n >= 0) styles[k] = n }
    if (kind === 'HABIT' && rest(0)) out.habits.push(rest(0))
    if (kind === 'TRAP' && rest(1)) out.traps.push({ title: line(r[0].replace(/\*/g, ''), 100), text: rest(1) })
    if (kind === 'PHRASE' && rest(0)) out.phrases.push(rest(0).replace(/^["“„»«]+|["”“»«]+$/g, ''))
    if (kind === 'COMBO' && rest(1)) { const ts = (r[0].match(/T\s?\d+/g)?.length ?? 0) > 1 ? r[0].match(/T\s?\d+/g)! : r[0].split(/[;,]|\s\+\s/), found = ts.flatMap(t => ref(t) ?? []); if (new Set(found.map(t => t.title)).size > 1) out.combos.push({ topics: found.slice(0, 4), text: rest(1) }) }
    if (kind === 'LIKELY' && rest(2)) { const topic = ref(r[0]); if (topic && !out.likely.some(x => x.topic.title === topic.title)) out.likely.push({ topic, level: /high/i.test(r[1]) ? 'high' : 'medium', why: rest(2) }) }
  }
  if (!out.habits.length && !out.traps.length && !out.likely.length) return null
  const all = sum(Object.values(styles)), most = { habits: 8, traps: 8, combos: 6, phrases: 6, likely: 8 }
  for (const k of Object.keys(most) as (keyof typeof most)[]) (out[k] as unknown[]).splice(most[k])
  return { ...out, ...(all > 0 ? { styles: Object.fromEntries(KINDS.map(k => [k, Math.round((100 * (styles[k] ?? 0)) / all)])) as Fingerprint['styles'] } : {}) }
}

/** The form in which a small model describes the exams. A topic can only be one that exists. */
export const printForm = (topics: number) => form({ habits: list(text, 1, 4), traps: list(form({ title: text, text }), 0, 3), likely: list(form({ topic: topics ? oneOf(Array.from({ length: topics }, (_, i) => `T${i + 1}`)) : text, level: oneOf(['high', 'medium']), why: text }), 0, 4) })
/** The filled in form as the lines that `readFingerprint` reads. */
export function printText(answer: string): string {
  const o = parseForm<{ habits: string[]; traps: { title: string; text: string }[]; likely: { topic: string; level: string; why: string }[] }>(answer), field = (v: unknown) => flat(v).replace(/\|/g, '/')
  const lines = [...(Array.isArray(o.habits) ? o.habits : []).map(h => `HABIT | ${flat(h)}`), ...listOf(o.traps).map(t => `TRAP | ${field(t.title)} | ${flat(t.text)}`), ...listOf(o.likely).map(l => `LIKELY | ${field(l.topic)} | ${field(l.level)} | ${flat(l.why)}`)]
  return lines.length ? lines.join('\n') : answer
}

/** The radar: what the AI expects comes first, then what the numbers alone say. */
export function radar(report: Report, print: Fingerprint | undefined): LikelyRow[] {
  const rows = new Map(report.topics.map(t => [t.id, t])), ai = (print?.likely ?? []).filter(l => !l.topic.id || rows.has(l.topic.id)).map(l => ({ ...l, topic: l.topic.id ? { id: l.topic.id, title: rows.get(l.topic.id)!.title } : l.topic }))
  return [...ai, ...report.likely.filter(l => !ai.some(x => x.topic.id === l.topic.id))].sort((a, b) => Number(b.level === 'high') - Number(a.level === 'high')).slice(0, 8)
}

export type Slot = { topics: TopicRef[]; points: number; style: ExamStyle | null }
/** Always gives the next seat to whoever has the most for each seat so far. */
function seats<T>(items: { x: T; w: number }[], n: number): T[] {
  const got = items.map(() => 0), out: T[] = []
  for (let k = 0; k < n && items.length; k++) { let best = 0; items.forEach((it, i) => { if (it.w / (got[i] + 1) > items[best].w / (got[best] + 1)) best = i }); got[best]++; out.push(items[best].x) }
  return out
}
/** What a boss exam consists of: as many problems and points as usual, divided like the past exams, with more weight on what is likely. */
export function blueprint(report: Report, print?: Fingerprint, most = 10): Slot[] {
  const split = report.exams.filter(e => !e.whole), count = Math.min(most, Math.max(3, Math.round(middle(split.map(e => e.problems))) || 6)), total = middle(split.filter(e => e.points >= 10).map(e => e.points)) || count * 10
  const likely = radar(report, print), boost = new Map(likely.map(l => [l.topic.title, l.level === 'high' ? 0.08 : 0.04]))
  let from = report.topics.map(t => ({ x: { id: t.id, title: t.title } as TopicRef, w: t.share + (boost.get(t.title) ?? 0) })).filter(t => t.w > 0)
  // Without topics, all that is known are the names that the AI gave.
  if (!from.length) from = likely.map(l => ({ x: l.topic, w: boost.get(l.topic.title)! }))
  const picked = seats(from, count), weight = new Map(from.map(f => [f.x, f.w])), of = (t: TopicRef) => weight.get(t)! / picked.filter(x => x === t).length
  const styles = print?.styles ?? report.styles, kinds = styles ? seats(KINDS.map(k => ({ x: k, w: styles[k] })).filter(k => k.w > 0), count) : []
  // The styles are dealt out over the exam, so that not every proof lands on the same topic.
  const used = new Map<ExamStyle, number>()
  const pairs = [...(print?.combos ?? []).map(c => c.topics), ...report.pairs.filter(p => p.problems > 0).map(p => [p.a, p.b].map(id => ({ id, title: report.topics.find(t => t.id === id)!.title })))]
  const slots = Array.from({ length: count }, (_, i): Slot => { const t = picked[i], style = kinds[i] ?? null; if (style) used.set(style, (used.get(style) ?? 0) + 1); return { topics: t ? [t] : [], points: t ? of(t) : 1 / count, style } })
  for (const pair of pairs.slice(0, 2)) { const s = slots.find(s => s.topics.length === 1 && pair.some(t => t.title === s.topics[0].title)); if (s) s.topics = [s.topics[0], ...pair.filter(t => t.title !== s.topics[0].title)].slice(0, 3) }
  const all = sum(slots.map(s => s.points))
  for (const s of slots) s.points = Math.min(50, Math.max(2, Math.round((s.points / all) * total)))
  return slots
}

/** One problem of a past exam, as an AI gets to read it. */
export interface Asked { exam: string; label: string; points: number | null; topics: string[]; text: string }
const facts = (r: Report, codes: Map<string, string>) => [
  `Exams: ${r.exams.length}, problems: ${r.problems}${r.points ? `, points: ${r.points}` : ''}.${r.dated ? ' The exams are in the order in which they were written.' : ' It is not known when each exam was written, so nothing can be overdue.'}`,
  ...r.topics.filter(t => t.exams).map(t => `- ${codes.get(t.id)}: in ${t.exams} of ${r.exams.length} exams, ${t.problems} ${t.problems === 1 ? 'problem' : 'problems'}, ${percent(t.share)} of the points${t.missed ? `, not in the last ${t.missed}` : ''}`),
]
/** What an AI gets to read about the exams. The numbers come first, because a small model only gets the beginning, and every problem gets a fair share of the room. */
export function materialForPrint(course: Pick<CourseRec, 'info'>, report: Report, topics: Pick<Topic, 'id' | 'title'>[], asked: Asked[], room = 120_000): string {
  const codes = new Map(topics.map((t, i) => [t.id, `T${i + 1}`]))
  const head = [...(topics.length ? ['TOPICS OF THE COURSE:', ...topics.map((t, i) => `T${i + 1}: ${t.title}`), ''] : []), 'COUNTED FACTS:', ...facts(report, codes), ...(course.info ? ['', 'NOTES FROM THE STUDENT ABOUT THE COURSE:', course.info.slice(0, 2000)] : [])].join('\n').slice(0, room * 0.6)
  const names = asked.map((a, i) => `${a.exam !== asked[i - 1]?.exam ? `\nEXAM: ${a.exam}\n` : ''}[Problem ${a.label || i + 1}${a.points ? `, ${a.points} points` : ''}${a.topics.length ? `, ${a.topics.map(t => codes.get(t)).join(' + ')}` : ''}] `)
  const cut = shares(asked.map(a => a.text.length), Math.max(0, room - head.length - names.join('\n').length - 2))
  return `${head}\n${asked.map((a, i) => names[i] + a.text.slice(0, cut[i])).join('\n')}`.slice(0, room)
}
/** What an AI needs to write a boss exam. */
export function materialForBoss(course: Pick<CourseRec, 'info'>, slots: Slot[], print: Fingerprint | undefined, topics: Pick<Topic, 'id' | 'title' | 'summary'>[], lessons: Map<string, LessonRec>, asked: Asked[], room = 120_000): string {
  const ids = new Set(slots.flatMap(s => s.topics.flatMap(t => t.id ?? []))), mine = topics.filter(t => ids.has(t.id))
  const head = ['THE PLAN OF THE EXAM:', ...slots.map((s, i) => `${i + 1}. ${s.topics.map(t => t.title).join(' combined with ') || 'a subject of the past exams'}, ${s.points} points${s.style ? `, mostly ${STYLES[s.style].toLowerCase()}` : ''}`),
    ...(print ? ['', 'HOW THE PROFESSOR SETS EXAMS:', ...print.habits.map(h => `- ${h}`), ...print.traps.map(t => `- Trap, ${t.title}: ${t.text}`), ...print.combos.map(c => `- Combination of ${c.topics.map(t => t.title).join(' and ')}: ${c.text}`), ...print.phrases.map(p => `- Typical wording: "${p}"`)] : []),
    ...(course.info ? ['', 'NOTES FROM THE STUDENT ABOUT THE COURSE:', course.info.slice(0, 2000)] : []),
    ...(mine.length ? ['', 'WHAT THE TOPICS ARE ABOUT:', ...mine.map(t => `- ${t.title}: ${t.summary}`)] : [])].join('\n').slice(0, room * 0.6)
  // Problems about the topics of this exam show the style best. The newest come first.
  const old = [...asked].reverse().sort((a, b) => Number(b.topics.some(t => ids.has(t))) - Number(a.topics.some(t => ids.has(t)))).slice(0, 24), left = room - head.length
  const oldCut = shares(old.map(a => a.text.length), left * 0.45), chapters = mine.flatMap(t => { const l = lessons.get(t.id); return l ? [{ title: t.title, text: onlyWords(l.sections.filter(s => s.kind !== 'idea').map(s => s.text).join('\n\n').replace(/!\[[^\]]*\]\(fig:[^)]*\)/g, '')) }] : [] }), cut = shares(chapters.map(c => c.text.length), left * 0.45)
  return [head, ...(old.length ? ['', 'PROBLEMS FROM PAST EXAMS, only to show the style:', ...old.map((a, i) => `- ${a.points ? `(${a.points} points) ` : ''}${a.text.slice(0, oldCut[i])}`)] : []), ...chapters.flatMap((c, i) => ['', `CHAPTER ${c.title}:`, c.text.slice(0, cut[i])])].join('\n').slice(0, room)
}

/** The words of every problem of the past exams. Problems on scans that are not typeset yet only have their title. */
export async function askedOf(report: Report, topics: Topic[]): Promise<Asked[]> {
  const out: Asked[] = []
  let read = 0
  for (const { file } of report.exams) for (const p of problemsOf(paperOf(file))) {
    const text = await problemText(p).then(t => { read++; return t }, () => p.index < 0 ? '' : p.marker.title)
    if (text) out.push({ exam: pretty(file.name), label: p.marker.label, points: p.marker.points, topics: topics.filter(t => t.problems.includes(p.key)).map(t => t.id), text })
  }
  if (!read) throw new Error('scans')
  return out
}
/** Everything about the exams of a course that is on this device. */
export async function look(courseId: string) {
  const [files, plan, typeset] = await Promise.all([db.list('file', courseId), db.get('plan', courseId), db.list('typeset', courseId)]), topics = plan?.topics ?? []
  return { files, topics, report: reportOf(files, topics, new Map(typeset.map(t => [t.id, t.text]))) }
}

/** Lets an AI describe how the professor sets exams, and keeps it in the course. Uses one request. */
export const analyse = (course: CourseRec, by: By, model?: string): Promise<Fingerprint> => orCloud(by, by => describe(course, by, model))
async function describe(course: CourseRec, by: By, model?: string): Promise<Fingerprint> {
  const { files, topics, report } = await look(course.id)
  if (!report.exams.length) throw new Error('no exams')
  const asked = await askedOf(report, topics), lang = answerLang(course)
  const r = by === 'device' ? { ...await askLocalForm(printText, LOCAL_PRINT(languageName(lang)), `Course: ${course.title}\n${materialForPrint(course, report, topics, asked, 6000)}`, 700, printForm(topics.length)), cut: false } : await askHealed({ mode: 'fingerprint', model, lang, title: course.title, context: materialForPrint(course, report, topics, asked), labels: [] }, []) as { text: string; model: string; cut: boolean }
  const read = readFingerprint(r.text, !!r.cut, topics)
  if (!read) throw new Error('no fingerprint')
  const print: Fingerprint = { ...read, sig: sigOf(files), exams: report.exams.length, model: String(r.model), at: Date.now() }
  await db.update('course', course.id, c => ({ ...c!, fingerprint: print }))
  syncSoon()
  return print
}

/** Lets an AI write one problem for each slot of a plan. The cloud does it in one request. Fewer problems can come back than were asked for. */
export async function writeSlots(course: CourseRec, slots: Slot[], print: Fingerprint | undefined, topics: Topic[], asked: Asked[], by: By, step: (label: string) => void, level: Level, model?: string): Promise<MockPart[]> {
  const parts: MockPart[] = []
  const add = (made: ReturnType<typeof readPractice>, model: string, at = 0) => made.forEach((p, i) => parts.push({ text: p.text, solution: p.solution, result: p.result, points: p.points ?? slots[at + i]?.points ?? null, title: p.title, solutionSha: 'ai', doubt: false, model, level }))
  if (by === 'device') {
    // A small model loses the thread in a whole exam, so it writes one problem at a time.
    let failed: unknown
    for (const [i, s] of slots.entries()) {
      step(`Writing problem ${i + 1} of ${slots.length}`)
      const near = asked.filter(a => a.topics.some(t => s.topics.some(x => x.id === t)))
      const r = await askLocalForm(problemsText, LOCAL_BOSS(languageName(course.lang)), `Course: ${course.title}\nDifficulty: ${LEVELS[level].exam}\n${materialForBoss(course, [s], print, topics, new Map(), near.length ? near.slice(-2) : asked.slice(-2), 5000)}`, 900, problemForm(1)).catch(e => { if (e instanceof UseCloud || e instanceof LoopError) throw e; failed = e; return null })
      if (r) add(readPractice(r.text, false).slice(0, 1), r.model, i)
    }
    if (failed && parts.length * 2 < slots.length) throw failed
  } else {
    const lessons = new Map((await Promise.all(topics.map(t => db.get('lesson', `${course.id}/${t.id}`)))).flatMap((l, i) => (l ? [[topics[i].id, l] as const] : [])))
    const r = await askHealed({ mode: 'practice', base: 'exam', level, model, lang: course.lang, title: course.title, context: materialForBoss(course, slots, print, topics, lessons, asked), labels: [] }, []) as { text: string; model: string; cut: boolean }
    add(readPractice(r.text, r.cut).slice(0, slots.length), String(r.model))
  }
  return parts
}

/** Writes an exam in the style of the professor and puts it into the course. Reads the past exams first if that was not done yet. Returns the id of its file. */
export const makeBoss = (course: CourseRec, by: By, level: Level = USUAL_LEVEL, step: (label: string) => void = () => {}, model?: string): Promise<string> => orCloud(by, by => writeBoss(course, by, level, step, model))
async function writeBoss(course: CourseRec, by: By, level: Level, step: (label: string) => void, model?: string): Promise<string> {
  const { files, topics, report } = await look(course.id)
  if (!report.exams.length) throw new Error('no exams')
  let print = (await db.get('course', course.id))?.fingerprint
  if (print?.sig !== sigOf(files)) {
    step('Reading the past exams')
    // An answer that says nothing is no reason to stop: the numbers alone are a plan too.
    print = await analyse(course, by, model).catch(e => { if ((e as Error).message === 'no fingerprint') return undefined; throw e })
  }
  step('Writing the exam')
  const asked = await askedOf(report, topics), slots = blueprint(report, print, by === 'device' ? 4 : 10)
  const parts = await writeSlots(course, slots, print, topics, asked, by, step, level, model)
  // Half an exam would only look like one.
  if (parts.length * 2 < slots.length) throw new Error('no problems')
  const minutes = Math.round(middle(report.exams.map(e => guessMinutes(e.file))) / 5) * 5
  return keepMock(course, parts, `Boss exam, ${new Date().toLocaleDateString([], { day: 'numeric', month: 'short' })}`, `${Math.max(20, minutes)} minutes`)
}

const LOCAL_PRINT = (language: string) => `You study past exams of a university course and say how its professor sets exams. Write in ${language}. Say only what the exams show. Answer as JSON:
"habits" are 3 sentences about how the problems are built. "traps" are 2 mistakes that the exams provoke: "title" has 2 to 6 words, "text" says what goes wrong and how to avoid it. "likely" are the 3 topics that will most likely come: "topic" is the code of a topic, like T3, "level" is high or medium, and "why" is the reason, from the counted facts. ${SLASHES}`
const LOCAL_BOSS = (language: string) => `You write one problem for a university exam, in the style of the past problems. Write in ${language}. Answer as JSON with 1 problem. "points" is the number from the plan. Never copy a past problem. Choose numbers that work out well. ${PROBLEM_RULES}`
