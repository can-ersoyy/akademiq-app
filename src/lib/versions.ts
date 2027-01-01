/*
 * Made content carries the version of what made it, so that the person can be offered a newer one. Nothing is ever
 * upgraded on its own. Records without `v` are from before there were versions.
 */

/** Raise `v` when newly made content has something that older content lacks, and say what in `note`. */
export const VERSIONS = {
  steps: { v: 2, label: 'Small-bite lessons', note: 'Adds optional cumulative checkpoint quizzes connecting earlier subtopics.' },
  lesson: { v: 2, label: 'Topic lectures', note: 'Includes tips, diagrams, and interactive visuals.' },
}
export type Kind = keyof typeof VERSIONS
/** `extras` and `checkpoints` show that a record already has what version 2 added. */
type Rec = { v?: number; extras?: boolean; checkpoints?: unknown[] }

export function versionOf(kind: Kind, rec?: Rec | null): number {
  return rec?.v ?? ((kind === 'lesson' ? rec?.extras : rec?.checkpoints?.length) ? 2 : 1)
}
export const isOutdated = (kind: Kind, rec?: Rec | null) => versionOf(kind, rec) < VERSIONS[kind].v

// "Keep current" holds for one record and one version. The next version is offered again.
const keyOf = (kind: Kind, id: string) => `akademiq-kept:${kind}:${id}@${VERSIONS[kind].v}`
const subs = new Set<() => void>()
/** For private mode, where nothing can be saved. */
const here = new Set<string>()
let count = 0
export const onDismiss = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const dismissals = () => count
export function isDismissed(kind: Kind, id: string): boolean {
  const key = keyOf(kind, id)
  try { return here.has(key) || localStorage.getItem(key) !== null } catch { return here.has(key) }
}
export function dismissUpdate(kind: Kind, id: string) {
  const key = keyOf(kind, id)
  try { localStorage.setItem(key, '1') } catch { here.add(key) }
  count++; subs.forEach(f => f())
}
