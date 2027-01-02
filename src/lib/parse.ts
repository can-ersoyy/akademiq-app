import { cleanVisuals } from './visuals'
import type { Category, LessonRec, SectionKind, Topic } from './types'

/** The first free name for a new topic. Texts, terms and practice sets are kept under it, so a name that anything ever used is not free. */
export function freeTopicId(used: Set<string>): string { let n = 1; while (used.has(`t${n}`)) n++; used.add(`t${n}`); return `t${n}` }
/** Reads the topic list the AI returns. Every problem ends up in exactly one topic, and topics that already exist all stay. */
export function readPlan(text: string, files: { id: string; pages: number }[], problems: string[], existing: Topic[] = [], once: Iterable<string> = []): Topic[] {
  const used = new Set([...once, ...existing.map(t => t.id)]), before = new Set(existing.map(t => t.id))
  const topics: Topic[] = existing.map(t => ({ ...t, sources: [...t.sources], problems: [...t.problems] })), taken = new Set<string>()
  let cur: Topic | undefined
  for (const line of text.split('\n')) {
    const [head, ...rest] = line.replace(/^[\s*>#`-]+/, '').split('|').map(x => x.trim().replace(/\*\*/g, ''))
    if (/^TOPIC$/i.test(head) && rest[0]) {
      const old = /^T(\d+)\b/.exec(rest[0]), is = existing.length && old ? topics[Number(old[1]) - 1] : undefined
      if (is) cur = is
      else { cur = { id: freeTopicId(used), title: rest[0].slice(0, 140), summary: (rest[1] ?? '').slice(0, 400), sources: [], problems: [] }; topics.push(cur) }
    }
    const t = cur
    if (!t) continue
    if (/^PAGES$/i.test(head)) {
      const f = files[Number(/\d+/.exec(rest[0] ?? '')?.[0]) - 1], [a, b] = (rest[1]?.match(/\d+/g) ?? []).map(Number)
      if (f && a) { const from = Math.min(Math.max(1, a), f.pages); t.sources.push({ fileId: f.id, from, to: Math.min(f.pages, Math.max(from, b ?? a)) }) }
    }
    if (/^PROBLEMS$/i.test(head)) for (const m of (rest.join(',')).matchAll(/P?(\d+)(?:\s*[-–]\s*P?(\d+))?/g)) for (let n = Number(m[1]); n <= Math.min(Number(m[2] ?? m[1]), problems.length); n++) { const k = problems[n - 1]; if (k && !taken.has(k)) { taken.add(k); t.problems.push(k) } }
  }
  return topics.filter(t => before.has(t.id) || t.sources.length || t.problems.length)
}

export interface Sorted { category: Category; to: string | null; title: string }
const CATS = new Set<string>(['lecture', 'exercise', 'exam', 'solution', 'hint', 'supplement', 'other'])
/** Reads how the AI sorted uploaded files: number of the file to its type, sheet and title. */
export function readSorting(text: string): { course: string; files: Map<number, Sorted> } {
  const files = new Map<number, Sorted>()
  let course = ''
  for (const line of text.split('\n')) {
    const [head, ...r] = line.replace(/^[\s*>#`-]+/, '').split('|').map(x => x.trim().replace(/[*`"]/g, ''))
    if (/^COURSE$/i.test(head)) course = (r[0] ?? '').slice(0, 120)
    const n = /^F(\d+)$/i.exec(head), c = r[0]?.toLowerCase()
    if (n && CATS.has(c)) files.set(Number(n[1]), { category: c as Category, to: /^[FS]\d+$/i.test(r[1] ?? '') ? r[1].toUpperCase() : null, title: (r[2] ?? '').replace(/[/\\:*?<>|]/g, ' ').replace(/\s+/g, ' ').slice(0, 90).trim() })
  }
  return { course, files }
}

/** Reads which links the AI chose: numbers from 1 to `of`, each once. */
export const readPages = (text: string, of: number): number[] => [...new Set([...text.matchAll(/^\W*L(\d+)\b/gim)].map(m => Number(m[1])))].filter(n => n >= 1 && n <= of).slice(0, 12)

const KINDS: Record<string, SectionKind> = { IDEA: 'idea', EXPLANATION: 'explanation', FORMULAS: 'formulas', EXAMPLE: 'example', MISTAKES: 'mistakes' }
function blocks(text: string): { name: string; body: string }[] {
  const out: { name: string; body: string }[] = []
  for (const line of text.replace(/\r/g, '').split('\n')) {
    const m = /^\W*={2,}\s*([A-Z]+(?:\s+\d+)?)\s*={2,}\W*$/.exec(line.trim())
    if (m) out.push({ name: m[1].replace(/\s+/g, ' '), body: '' })
    else if (out.length) out[out.length - 1].body += line + '\n'
  }
  return out.map(b => ({ ...b, body: b.body.trim() }))
}
export const PARTS = ['idea', 'explanation', 'formulas', 'example', 'mistakes', 'cards'] as const
export type LessonPart = (typeof PARTS)[number]
export type LessonText = Pick<LessonRec, 'sections' | 'cards'> & { missing: LessonPart[] }
/**
 * Puts a chapter together from what is there and a new answer, and says what is still missing. If the answer broke off,
 * its last section is half: it is kept to be read, but counts as missing. null: there is no explanation, not even a half one.
 */
export function joinLesson(have: LessonText | null, text: string, cut: boolean): LessonText | null {
  const b = blocks(text), ended = b.some(x => x.name === 'END'), last = b.findLast(x => x.name !== 'END')?.name.toLowerCase()
  const now = readSections(text), got = new Set<string>([...now.sections.map(s => s.kind), ...(now.cards.length ? ['cards'] : [])])
  const broken = cut && !ended, half = (p: LessonPart) => p === 'cards' ? !!have?.cards.length : !!have?.sections.some(s => s.kind === p)
  // Whoever writes END, or everything up to the cards, means it to be complete, also without a section that did not fit the topic.
  const missing = have ? have.missing.filter(p => (got.has(p) ? broken && p === last : !ended || half(p))) : ended || (!cut && got.has('cards')) ? [] : PARTS.filter(p => !got.has(p) || (broken && p === last))
  if (broken) now.sections = now.sections.map(s => (s.kind === last ? { ...s, text: closed(s.text) } : s)).filter(s => s.text)
  const sections = PARTS.flatMap(kind => {
    const old = have?.sections.find(s => s.kind === kind), fresh = now.sections.find(s => s.kind === kind)
    if (!old || !fresh) return old ?? fresh ?? []
    return !have!.missing.includes(kind as LessonPart) || (missing.includes(kind as LessonPart) && old.text.length >= fresh.text.length) ? old : fresh
  })
  const cards = have && (!have.missing.includes('cards') || now.cards.length < have.cards.length) ? have.cards : now.cards
  return sections.some(s => s.kind === 'explanation') ? { sections, cards, missing } : null
}
/** Takes away a block or formula that was open when the answer broke off. */
function closed(t: string): string {
  for (const sign of ['```', '$$']) if (t.split(sign).length % 2 === 0) t = t.slice(0, t.lastIndexOf(sign))
  return t.trim()
}
export function readLesson(text: string): Pick<LessonRec, 'sections' | 'cards'> | null { const l = readSections(text); return l.sections.some(s => s.kind === 'explanation') ? l : null }
function readSections(text: string): Pick<LessonRec, 'sections' | 'cards'> {
  const b = blocks(text)
  const sections = b.filter(x => KINDS[x.name] && x.body).map(x => ({ kind: KINDS[x.name], text: cleanVisuals(x.body) }))
  const cards = [...(b.find(x => x.name === 'CARDS')?.body ?? '').matchAll(/^\W*Q\W*:\s*([\s\S]+?)\n\W*A\W*:\s*([\s\S]+?)(?=\n\W*Q\W*:|$(?![\s\S]))/gm)].map(m => ({ q: m[1].trim(), a: m[2].trim() }))
  return { sections, cards }
}
export interface Typeset { text: string; solution: string; /** The answer broke off in its solution. */ half?: boolean }
/** Problem number to text. The last block of an answer that was cut off is left out. */
export function readTypeset(text: string, cut: boolean): Map<number, Typeset> {
  const b = blocks(text), whole = b.some(x => x.name === 'END') || !cut ? b : b.slice(0, -1)
  const out = new Map<number, Typeset>()
  for (const x of whole) {
    const m = /^(PROBLEM|SOLUTION) (\d+)$/.exec(x.name)
    if (!m || !x.body) continue
    const o = out.get(Number(m[2])) ?? { text: '', solution: '' }
    if (m[1] === 'PROBLEM') o.text = x.body; else if (!/^\W*none\W*$/i.test(x.body)) o.solution = x.body
    out.set(Number(m[2]), o)
  }
  const lost = whole === b ? null : /^SOLUTION (\d+)$/.exec(b[b.length - 1]?.name ?? ''), of = lost && out.get(Number(lost[1]))
  if (of) of.half = true
  return new Map([...out].filter(([, v]) => v.text))
}

const words = (s: string) => s.toLowerCase().replace(/([a-zäöüß])-\s*\n\s*([a-zäöüß])/g, '$1$2').match(/[a-zäöüß]{5,}/g) ?? []
/** Share of the longer words of the PDF text that the transcription contains. */
export function coverage(pdf: string, typeset: string): number {
  const want = [...new Set(words(pdf))]
  if (want.length < 6) return 1
  const have = typeset.toLowerCase().replace(/[-\n]/g, '')
  return want.filter(w => have.includes(w)).length / want.length
}

const numbers = (s: string): string[] => s.replace(/(\d)(?:\{,\}|,)(?=\d)/g, '$1.').match(/\d+\.\d+|\d{2,}/g) ?? []
/** False if most longer numbers of the PDF are not in the transcription: then other values were copied. A few always differ, because PDFs tear formulas apart, and the labels of a figure are not copied at all. */
export function sameNumbers(pdf: string, typeset: string): boolean {
  const want = numbers(pdf.replace(/[([]\s*\d+(?:[.,]\d+)?\s*(?:P\b|Punkte?|Pkt|points?|pts|credits?)[^)\]]*[)\]]/gi, ' '))
  if (want.length < 4 || typeset.includes('](fig:')) return true
  const have = numbers(typeset)
  return want.filter((n: string) => { const i = have.indexOf(n); if (i >= 0) have.splice(i, 1); return i >= 0 }).length * 2 >= want.length
}

export interface DraftTopic { title: string; summary: string; look?: string; /** Number of the file, from 0, and its pages. */ pages: { file: number; from: number; to: number }[] }
/** Reads the topics that the AI suggests for a course that starts from a topic or from papers. */
export function readOutline(text: string, files: { pages: number }[] = []): { title: string; topics: DraftTopic[] } {
  const topics: DraftTopic[] = []
  let title = ''
  for (const line of text.split('\n')) {
    const [head, ...r] = line.replace(/^[\s*>#`-]+/, '').split('|').map(x => x.trim().replace(/\*\*/g, ''))
    if (/^COURSE$/i.test(head)) title = (r[0] ?? '').slice(0, 120)
    if (/^TOPIC$/i.test(head) && r[0]) topics.push({ title: r[0].slice(0, 140), summary: (r[1] ?? '').slice(0, 400), look: r[2]?.replace(/["<>]/g, '').slice(0, 100) || undefined, pages: [] })
    const t = topics[topics.length - 1]
    if (t && /^PAGES$/i.test(head)) {
      const file = Number(/\d+/.exec(r[0] ?? '')?.[0]) - 1, [a, b] = (r[1]?.match(/\d+/g) ?? []).map(Number)
      if (files[file] && a) { const from = Math.min(Math.max(1, a), files[file].pages); t.pages.push({ file, from, to: Math.min(files[file].pages, Math.max(from, b ?? a)) }) }
    }
  }
  return { title, topics: topics.slice(0, 40) }
}

export interface PracticeProblem { title: string; points: number | null; text: string; solution: string; /** The final result as a formula of numbers only, stated by the AI. */ result?: string }
/** Some models number every problem 1. Then the order decides which solution belongs to which problem. */
function renumber(text: string): string {
  const heads = [...text.matchAll(/^\W*={2,}\s*PROBLEM\s+(\d+)/gm)].map(m => m[1])
  if (new Set(heads).size === heads.length) return text
  let n = 0
  return text.replace(/^(\W*={2,}\s*)(PROBLEM|SOLUTION)\s+\d+/gm, (_, a, kind) => `${a}${kind} ${kind === 'PROBLEM' ? ++n : n}`)
}
export interface Start { label: string; title: string; points: number | null; line?: number; image?: number; at?: number }
/** Reads where the AI says that problems start. */
export function readStarts(text: string): Start[] {
  return text.split('\n').flatMap((line): Start[] => {
    const [head, label, title, points, where] = line.replace(/^[\s*>#`-]+/, '').split('|').map(x => x.trim().replace(/[*`]/g, ''))
    if (!/^P$/i.test(head) || !where) return []
    const l = /^L\s*(\d+)/i.exec(where), i = /^IMAGE\s*(\d+)\s*@\s*(\d+)/i.exec(where)
    return l || i ? [{ label: label.slice(0, 12), title: title === '-' ? '' : title.slice(0, 120), points: Number(/\d+(?:[.,]\d+)?/.exec(points)?.[0].replace(',', '.')) || null, ...(l ? { line: Number(l[1]) } : { image: Number(i![1]), at: Math.min(1000, Number(i![2])) }) }] : []
  })
}
/** Only problems that have a solution count. */
export function readPractice(text: string, cut: boolean): PracticeProblem[] {
  return [...readTypeset(renumber(text), cut).values()].filter(p => p.solution).flatMap(p => {
    let title = '', points: number | null = null, result = ''
    const body = p.text.split('\n').filter(l => {
      const m = /^\W*(TITLE|POINTS)\W*:\W*(.*)$/.exec(l)
      if (!m) return true
      if (m[1] === 'TITLE') title = m[2].replace(/[*]/g, '').trim().slice(0, 80); else points = Number(/\d+/.exec(m[2])?.[0]) || null
      return false
    }).join('\n').trim()
    const solution = p.solution.replace(/^[ \t]*RESULT[ \t]*:[ \t]*(\S.*?)[ \t]*$/mi, (_, r: string) => { result = r; return '' }).replace(/\n{3,}/g, '\n\n').trim()
    return body ? [{ title, points: points && Math.min(50, points), text: body, solution, result: result || undefined }] : []
  })
}

/** Numbers the sources in the order in which the text cites them, and drops those it never cites. `before` are those that already have a number. */
export function cite<T>(sections: { kind: SectionKind; text: string }[], sources: T[], before: T[] = []): { sections: { kind: SectionKind; text: string }[]; used: T[] } {
  const used: T[] = [...before]
  const out = sections.map(s => ({ ...s, text: s.text.replace(/\s?\[(S\d+(?:\s*[,;]\s*S\d+)*)\]/g, (_, list: string) => {
    const ns = [...new Set(list.match(/\d+/g)!.map(n => sources[Number(n) - 1]).filter(x => x !== undefined))].map(x => { if (!used.includes(x)) used.push(x); return used.indexOf(x) + 1 })
    return ns.length ? ` [${ns.join(', ')}]` : ''
  }) }))
  return { sections: out, used }
}
