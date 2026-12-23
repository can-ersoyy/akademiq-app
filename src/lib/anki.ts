import type { LessonRec, TermRec } from './types'

/*
 * The questions of a course for Anki: the cards of the chapters and the explained terms, as a text file
 * with one question per line. Anki reads it with File > Import.
 */

const cell = (s: string) => s.replace(/```[\s\S]*?```/g, '').trim().replace(/\s*\n\s*/g, '<br>').replace(/\t/g, ' ')
/** One line per question: front, back and the tag, apart with tabulators. */
export function cards(lessons: LessonRec[], terms: TermRec[]): string[] {
  const out: string[] = []
  for (const l of lessons) for (const c of l.cards) { const q = cell(c.q), a = cell(c.a); if (q && a) out.push(`${q}\t${a}\takademiq`) }
  for (const t of terms) { const q = cell(t.term), a = cell(t.text); if (q && a) out.push(`${q}\t${a}\takademiq`) }
  return out
}
export const ankiFile = (title: string) => `anki - ${title.replace(/[/\\:*?<>|]/g, ' ').trim()}.txt`
