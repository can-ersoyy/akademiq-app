import type { Depth } from './types'

/*
 * How long a topic gets. The free models write about the same amount in every answer, whatever they are asked for. So a long
 * topic is planned first, then written part by part, each with its own pages and sources, and finished with the rest.
 */
export const DEPTHS: Record<Depth, { name: string; about: string; parts: number; range: string; words: string; requests: number }> = {
  short: { name: 'Short', about: 'An overview of the main ideas', parts: 0, range: '', words: '', requests: 1 },
  full: { name: 'Full', about: 'A real lecture in 3 or 4 parts, with worked examples', parts: 3, range: '3 or 4', words: '700 to 1100', requests: 5 },
  deep: { name: 'In depth', about: 'Every slide worked through in 6 to 8 parts, with derivations and more examples', parts: 7, range: '6 to 8', words: '900 to 1400', requests: 9 },
}
/** What is written if nobody chose anything. */
export const USUAL: Depth = 'full'
export const isDepth = (d: unknown): d is Depth => d === 'short' || d === 'full' || d === 'deep'

export interface PartPlan { title: string; about: string; /** What to look up in open sources. */ look: string; /** Numbers of the pages, from 1. */ pages: number[] }
const MOST = 9
/** Reads how a topic is divided. Pages that were forgotten go to the part before them, so nothing of a lecture gets lost. */
export function readParts(text: string, pages: number): PartPlan[] {
  const parts: PartPlan[] = [], left = new Set(Array.from({ length: pages }, (_, i) => i + 1))
  const numbers = (s: string) => [...s.matchAll(/(\d+)(?:\s*[-–]\s*#?(\d+))?/g)].flatMap(m => { const a = Number(m[1]), b = Math.min(pages, Number(m[2] ?? m[1])); return a < 1 ? [] : Array.from({ length: Math.max(0, b - a + 1) }, (_, i) => a + i) })
  for (const line of text.split('\n')) {
    const [head, ...r] = line.replace(/^[\s*>#`-]+/, '').split('|').map(x => x.trim().replace(/\*\*/g, ''))
    if (/^SKIP$/i.test(head)) for (const n of numbers(r.join())) left.delete(n)
    if (!/^PART(?:\s*\d+)?$/i.test(head) || !r[0] || parts.length >= MOST) continue
    const own = [...new Set(numbers(r[2] ?? ''))].sort((a, b) => a - b)
    parts.push({ title: r[0].replace(/^\d+[.):]\s*/, '').slice(0, 140), about: (r[1] ?? '').slice(0, 600), look: (r[3] ?? '').replace(/["<>]/g, '').slice(0, 100), pages: own })
  }
  if (!parts.length) return []
  for (const p of parts) for (const n of p.pages) left.delete(n)
  for (const n of left) (parts.findLast(p => p.pages.length && p.pages[0] <= n) ?? parts.find(p => p.pages.length) ?? parts[0]).pages.push(n)
  for (const p of parts) p.pages.sort((a, b) => a - b)
  return parts
}

/** The text of one part, under its own heading. Everything inside it is a level below. null: too little to be one. */
export function partText(answer: string, title: string): string | null {
  let t = answer.replace(/\r/g, '').replace(/^[\s\S]*?^\W*={2,}\s*PART\s*={2,}\W*$/m, '').replace(/^\W*={2,}\s*END\s*={2,}[\s\S]*$/m, '').trim()
  for (const sign of ['```', '$$']) if (t.split(sign).length % 2 === 0) t = t.slice(0, t.lastIndexOf(sign)).trim()
  const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\d]+/gu, ''), first = /^#{1,6}\s+(.+)\n/.exec(t)
  if (first && plain(first[1]).endsWith(plain(title))) t = t.slice(first[0].length).trim()
  let code = false
  t = t.split('\n').map(l => { if (/^\s*```/.test(l)) code = !code; return code ? l : l.replace(/^#{1,6}\s+/, '#### ') }).join('\n')
  return t.length < 300 ? null : `### ${title}\n\n${t}`
}
/** Figures name the pictures of their own request. The topic counts all of its pages. */
export const renumber = (text: string, at: number[]) => text.replace(/\(fig:\s*(\d+)\s*:/g, (_, n: string) => `(fig:${(at[Number(n) - 1] ?? -1) + 1}:`)
