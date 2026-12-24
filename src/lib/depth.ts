import type { Depth } from './types'
import { onlyWords } from './visuals'

/*
 * How long a topic gets. The free models write about the same amount in every answer, whatever they are asked for. So a long
 * topic is planned first, then written part by part, each with its own pages and sources, and finished with the rest.
 */
export const DEPTHS: Record<Depth, { name: string; about: string; parts: number; range: string; words: string; requests: number; /** Fewer parts than this are a mistake of the model, and fewer words in a part are too few. */ least: number; fewest: number }> = {
  short: { name: 'Short', about: 'An overview of the main ideas', parts: 0, range: '', words: '', requests: 1, least: 0, fewest: 0 },
  full: { name: 'Regular', about: 'A real lecture in 3 or 4 parts, with worked examples', parts: 3, range: '3 or 4', words: '700 to 1100', requests: 5, least: 3, fewest: 480 },
  deep: { name: 'In depth', about: 'Every slide worked through in 6 to 8 parts, with derivations and more examples', parts: 7, range: '6 to 8', words: '900 to 1400', requests: 10, least: 6, fewest: 620 },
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
  for (const raw of text.split('\n')) {
    // Small models change the form: "PART 1: Title | …", "2 | Title | …", without the search phrase, and so on.
    const line = raw.replace(/^[\s*>#`|-]+/, '').replace(/\*\*/g, '').trim(), skip = /^SKIP\b(.*)$/i.exec(line)
    if (skip) { for (const n of numbers(skip[1])) left.delete(n); continue }
    const f = (/^PART\b\s*\d*\s*[|:.)\s-]*(.+)$/i.exec(line) ?? /^\d+\s*[|:.)]\s*(.+\|.+)$/.exec(line))?.[1].split('|').map(x => x.trim())
    if (!f?.[0] || parts.length >= MOST) continue
    const at = f.findIndex((x, i) => i > 0 && (/#\s*\d/.test(x) || /^[\d\s,#–-]+$/.test(x))), end = at < 0 ? 2 : at
    parts.push({ title: f[0].replace(/^\d+[.):]\s*/, '').slice(0, 140), about: f.slice(1, end).join(' ').slice(0, 600), look: (f[at < 0 ? 2 : at + 1] ?? '').replace(/["<>]/g, '').slice(0, 100), pages: at < 0 ? [] : [...new Set(numbers(f[at]))].sort((a, b) => a - b) })
  }
  if (!parts.length) return []
  for (const p of parts) for (const n of p.pages) left.delete(n)
  for (const n of left) (parts.findLast(p => p.pages.length && p.pages[0] <= n) ?? parts.find(p => p.pages.length) ?? parts[0]).pages.push(n)
  for (const p of parts) p.pages.sort((a, b) => a - b)
  return parts
}

const MORE = {
  en: [['Terms and foundations', 'All definitions and assumptions, and why they are needed'], ['How it works in detail', 'The method step by step, with a small case calculated by hand'], ['Derivation', 'Where the central results come from, step by step'], ['Special cases and variants', 'Important cases, variants and how they differ'], ['Comparison and limits', 'Alternatives, when it fails, and how to notice'], ['Applications', 'Where it is used in practice, with a realistic case']],
  de: [['Begriffe und Grundlagen', 'Alle Definitionen und Annahmen, und warum man sie braucht'], ['So funktioniert es im Detail', 'Das Verfahren Schritt für Schritt, mit einem kleinen Fall von Hand gerechnet'], ['Herleitung', 'Woher die zentralen Ergebnisse kommen, Schritt für Schritt'], ['Sonderfälle und Varianten', 'Wichtige Fälle, Varianten und ihre Unterschiede'], ['Vergleich und Grenzen', 'Alternativen, wann es versagt und woran man das merkt'], ['Anwendungen', 'Wo es in der Praxis gebraucht wird, mit einem realistischen Fall']],
} as const
/** Makes sure that there are enough parts, whatever the model planned: the longest ones are divided, and without pages common ones are added. `heads` are the headings of the pages. */
export function enoughParts(plan: PartPlan[], least: number, pages: number, heads: string[], lang: 'de' | 'en', title: string): PartPlan[] {
  const parts = plan.length ? plan.map(p => ({ ...p })) : pages ? [{ title, about: '', look: title, pages: Array.from({ length: pages }, (_, i) => i + 1) }] : []
  while (parts.length < least) {
    const i = parts.reduce((b, p, n) => (p.pages.length > (parts[b]?.pages.length ?? 0) ? n : b), 0), p = parts[i]
    if (!p || p.pages.length < 2) break
    const half = Math.ceil(p.pages.length / 2), name = (own: number[], other: string) => own.map(n => heads[n - 1]).find(h => h && h.length < 90 && !parts.some(x => x.title === h)) ?? other
    const piece = (own: number[], t: string): PartPlan => ({ title: t, about: `Everything on pages ${own.map(n => '#' + n).join(', ')}: ${[...new Set(own.map(n => heads[n - 1]).filter(Boolean))].join('; ')}`.slice(0, 600), look: p.look, pages: own })
    const a = p.pages.slice(0, half), b = p.pages.slice(half)
    parts.splice(i, 1, { ...piece(a, p.title), about: `${p.about} ${piece(a, '').about}`.trim().slice(0, 900) }, piece(b, name(b, `${p.title} (2)`)))
  }
  for (const [t, about] of MORE[lang]) if (parts.length < least && !parts.some(p => p.title === t)) parts.push({ title: t, about, look: title, pages: [] })
  return parts
}
/** Words that are there to be read: no drawings, and a formula counts as one. */
export const wordCount = (text: string) => (onlyWords(text).replace(/\$\$[\s\S]*?\$\$|\$[^$\n]*\$/g, ' x ').match(/[\p{L}\d]+/gu) ?? []).length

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
