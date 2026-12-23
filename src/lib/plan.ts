import { dayOf } from './clock'

/*
 * The plan for an exam: the open topics of the course, spread over the days until the exam, in the order
 * of the course. The last days are kept free for repeating and for writing a past exam against the clock.
 * Pure arithmetic on what is already done — no AI, no requests.
 */

export interface PlanDay { day: string; items: { id: string; title: string }[]; note?: string }
export interface PlanTopic { id: string; title: string; /** How much of it is still open: problems that are not done. */ work: number }

/** The plan from today to the day of the exam. Days with nothing to do are left out. */
export function examPlan(exam: string, topics: PlanTopic[], now = new Date()): PlanDay[] {
  const days: string[] = []
  // The day of the exam itself is not a day of study.
  for (const d = new Date(`${dayOf(now)}T12:00`); ; d.setDate(d.getDate() + 1)) { const day = dayOf(d); if (day >= exam || days.length >= 90) break; days.push(day) }
  if (!days.length) return []
  const open = topics.filter(t => t.work > 0), work = open.reduce((n, t) => n + t.work, 0)
  const keep = open.length ? Math.min(2, Math.floor(days.length / 4)) : Math.min(2, days.length)
  const study = days.slice(0, days.length - keep), rest = days.slice(days.length - keep)
  const rows: PlanDay[] = [], each = study.length ? work / study.length : 0
  let at = 0
  for (const day of study) {
    const items: PlanDay['items'] = [], push = (t: PlanTopic) => { items.push({ id: t.id, title: t.title }) }
    for (let taken = 0; at < open.length && (!items.length || taken + open[at].work <= each * 1.5); at++) { push(open[at]); taken += open[at].work }
    rows.push({ day, items })
  }
  // Topics that fit nowhere go to the last day of study.
  while (at < open.length && rows.length) rows[rows.length - 1].items.push({ id: open[at].id, title: open[at].title }), at++
  return [...rows, ...rest.map(day => ({ day, items: [] as PlanDay['items'], note: 'Repeat: look over everything and write a past exam against the clock' }))].filter(d => d.items.length || d.note)
}
