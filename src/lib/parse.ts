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
  const sections = b.filter(x => KINDS[x.name] && x.body).map(x => ({ kind: KINDS[x.name], text: x.body }))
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
