import type { DailyRec } from './types'

/** Two devices began the same day apart from each other: the earlier draw counts, and what was done on either stays done. */
export function mergeDaily(a: DailyRec, b: DailyRec): DailyRec {
  const revised = { ...a.revised }
  for (const [k, t] of Object.entries(b.revised)) revised[k] = Math.max(revised[k] ?? 0, t)
  if (a.day !== b.day) return { ...(a.day > b.day ? a : b), revised }
  const [first, other] = a.at <= b.at ? [a, b] : [b, a]
  return { ...first, ticked: { ...other.ticked, ...first.ticked }, skipped: [...new Set([...first.skipped, ...other.skipped])], revised }
}
