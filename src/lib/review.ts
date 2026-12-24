import { dayOf } from './clock'
import * as db from './db'
import { syncSoon } from './sync'
import type { ReviewRec } from './types'

/*
 * Spaced repetition: the cards of a chapter and the explained terms come back shortly before they are
 * forgotten. Every item keeps its own schedule. It syncs, so every device knows what is due today.
 */

/** How an item was remembered: not at all, with effort, remembered, or easily. */
export type Grade = 'again' | 'hard' | 'got' | 'easy'
export const idOf = {
  card: (lessonId: string, i: number) => `card:${lessonId}:${i}`,
  term: (termId: string) => `term:${termId}`,
}

const later = (day: string, days: number) => { const d = new Date(`${day}T12:00`); d.setDate(d.getDate() + days); return dayOf(d) }

/** The schedule after one more answer. Forgotten items come back the same day and grow more slowly from then on. */
export function next(prev: ReviewRec | undefined, courseId: string, id: string, g: Grade, now = new Date()): ReviewRec {
  const today = dayOf(now)
  if (!prev && g === 'again') return { id, courseId, due: today, days: 0, n: 0, factor: 1.8, at: Date.now() }
  // Otherwise the first time counts as remembered: tomorrow, or in 3 days if it was easy.
  if (!prev) return { id, courseId, due: later(today, g === 'easy' ? 3 : 1), days: g === 'easy' ? 3 : 1, n: 1, factor: Math.min(3, g === 'easy' ? 2.2 * 1.05 : 2.2), at: Date.now() }
  if (g === 'again') return { id, courseId, due: today, days: 0, n: 0, factor: Math.max(1.3, prev.factor * 0.6), at: Date.now() }
  const factor = Math.min(3, g === 'easy' ? prev.factor * 1.05 : g === 'hard' ? prev.factor * 0.95 : prev.factor)
  // The second time always waits 3 days: 1, then 3, 7, 15 and so on, until it is half a year. Hard takes a shorter step.
  const days = Math.min(180, prev.n < 1 ? (g === 'easy' ? 3 : 1) : g === 'hard' ? Math.max(1, Math.round(prev.days * factor * 0.6)) : Math.max(3, Math.round(prev.days * factor)))
  return { ...prev, due: later(today, days), days, n: prev.n + 1, factor, at: Date.now() }
}

export interface Item { id: string; q: string; a: string; /** Where the item belongs, for the way back. */ href?: string; review?: ReviewRec }

/** What should come back now: everything due today or earlier, then up to 20 items that were never scheduled. */
export async function queue(courseId: string, now = new Date()): Promise<Item[]> {
  const today = dayOf(now), [lessons, terms, reviews] = await Promise.all([db.list('lesson', courseId), db.list('term', courseId), db.list('review', courseId)])
  const at = new Map(reviews.map(r => [r.id, r])), due: Item[] = [], fresh: Item[] = []
  const of = (id: string) => at.get(id), place = (item: Item) => { if (!item.review) fresh.push(item); else if (item.review.due <= today) due.push(item) }
  for (const l of lessons) l.cards.forEach((c, i) => place({ id: idOf.card(l.id, i), q: c.q, a: c.a, href: `#/c/${courseId}/t/${l.id.slice(courseId.length + 1)}`, review: of(idOf.card(l.id, i)) }))
  for (const t of terms) place({ id: idOf.term(t.id), q: t.term, a: t.text, review: of(idOf.term(t.id)) })
  due.sort((a, b) => (a.review!.due < b.review!.due ? -1 : a.review!.due > b.review!.due ? 1 : 0))
  return [...due, ...fresh.slice(0, 20)]
}

/** Keeps the answer to one item. */
export async function answer(courseId: string, item: Item, g: Grade, now = new Date()): Promise<ReviewRec> {
  const r = next(item.review, courseId, item.id, g, now)
  await db.put('review', r)
  syncSoon()
  return r
}
