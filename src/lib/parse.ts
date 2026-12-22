import { cleanVisuals } from './visuals'
import type { Category, LessonRec, SectionKind, Topic } from './types'

/** Reads the topic list the AI returns. Every problem ends up in exactly one topic. */
export function readPlan(text: string, files: { id: string; pages: number }[], problems: string[], existing: Topic[] = []): Topic[] {
  const topics: Topic[] = existing.map(t => ({ ...t, sources: [...t.sources], problems: [...t.problems] })), taken = new Set<string>()
  let cur: Topic | undefined
  for (const line of text.split('\n')) {
    const [head, ...rest] = line.replace(/^[\s*>#`-]+/, '').split('|').map(x => x.trim().replace(/\*\*/g, ''))
    if (/^TOPIC$/i.test(head) && rest[0]) {
      const old = /^T(\d+)\b/.exec(rest[0]), is = existing.length && old ? topics[Number(old[1]) - 1] : undefined
      if (is) cur = is
      else { let n = topics.length + 1; while (topics.some(x => x.id === `t${n}`)) n++; cur = { id: `t${n}`, title: rest[0].slice(0, 140), summary: (rest[1] ?? '').slice(0, 400), sources: [], problems: [] }; topics.push(cur) }
    }
    const t = cur
    if (!t) continue
    if (/^PAGES$/i.test(head)) {
      const f = files[Number(/\d+/.exec(rest[0] ?? '')?.[0]) - 1], [a, b] = (rest[1]?.match(/\d+/g) ?? []).map(Number)
      if (f && a) { const from = Math.min(Math.max(1, a), f.pages); t.sources.push({ fileId: f.id, from, to: Math.min(f.pages, Math.max(from, b ?? a)) }) }
    }
    if (/^PROBLEMS$/i.test(head)) for (const m of (rest.join(',')).matchAll(/P?(\d+)(?:\s*[-–]\s*P?(\d+))?/g)) for (let n = Number(m[1]); n <= Math.min(Number(m[2] ?? m[1]), problems.length); n++) { const k = problems[n - 1]; if (k && !taken.has(k)) { taken.add(k); t.problems.push(k) } }
  }
  return topics.filter(t => t.sources.length || t.problems.length)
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
export function readLesson(text: string): Pick<LessonRec, 'sections' | 'cards'> | null {
  const b = blocks(text)
  const sections = b.filter(x => KINDS[x.name] && x.body).map(x => ({ kind: KINDS[x.name], text: cleanVisuals(x.body) }))
  const cards = [...(b.find(x => x.name === 'CARDS')?.body ?? '').matchAll(/^\W*Q\W*:\s*([\s\S]+?)\n\W*A\W*:\s*([\s\S]+?)(?=\n\W*Q\W*:|$(?![\s\S]))/gm)].map(m => ({ q: m[1].trim(), a: m[2].trim() }))
  return sections.some(s => s.kind === 'explanation') ? { sections, cards } : null
}
/** Problem number to text. The last block of an answer that was cut off is left out. */
export function readTypeset(text: string, cut: boolean): Map<number, { text: string; solution: string }> {
  const b = blocks(text), whole = b.some(x => x.name === 'END') || !cut ? b : b.slice(0, -1)
  const out = new Map<number, { text: string; solution: string }>()
  for (const x of whole) {
    const m = /^(PROBLEM|SOLUTION) (\d+)$/.exec(x.name)
    if (!m || !x.body) continue
    const o = out.get(Number(m[2])) ?? { text: '', solution: '' }
    if (m[1] === 'PROBLEM') o.text = x.body; else if (!/^\W*none\W*$/i.test(x.body)) o.solution = x.body
    out.set(Number(m[2]), o)
  }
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

export interface PracticeProblem { title: string; points: number | null; text: string; solution: string }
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
    let title = '', points: number | null = null
    const body = p.text.split('\n').filter(l => {
      const m = /^\W*(TITLE|POINTS)\W*:\W*(.*)$/.exec(l)
      if (!m) return true
      if (m[1] === 'TITLE') title = m[2].replace(/[*]/g, '').trim().slice(0, 80); else points = Number(/\d+/.exec(m[2])?.[0]) || null
      return false
    }).join('\n').trim()
    return body ? [{ title, points: points && Math.min(50, points), text: body, solution: p.solution }] : []
  })
}

/** Numbers the sources in the order in which the text cites them, and drops those it never cites. */
export function cite<T>(sections: { kind: SectionKind; text: string }[], sources: T[]): { sections: { kind: SectionKind; text: string }[]; used: T[] } {
  const used: T[] = []
  const out = sections.map(s => ({ ...s, text: s.text.replace(/\s?\[(S\d+(?:\s*[,;]\s*S\d+)*)\]/g, (_, list: string) => {
    const ns = [...new Set(list.match(/\d+/g)!.map(n => sources[Number(n) - 1]).filter(x => x !== undefined))].map(x => { if (!used.includes(x)) used.push(x); return used.indexOf(x) + 1 })
    return ns.length ? ` [${ns.join(', ')}]` : ''
  }) }))
  return { sections: out, used }
}
