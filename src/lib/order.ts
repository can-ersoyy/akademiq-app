import * as db from './db'
import { syncSoon } from './sync'
import type { CourseRec } from './types'

/** The order the person chose. Courses added since then come first, newest on top. */
export const byOrder = (a: CourseRec, b: CourseRec) => (a.position ?? -1) - (b.position ?? -1) || b.importedAt - a.importedAt

/** A number from 0 to 5 for each course, by its age, so that it keeps its colour when the courses are sorted anew. Only the designs studio and folio show it. */
export function huesOf(list: CourseRec[]): Map<string, number> { return new Map([...list].sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1)).map((c, i) => [c.id, i % 6])) }

export async function saveOrder(ids: string[]) {
  const now = new Map((await db.list('course')).map(c => [c.id, c]))
  for (const [i, id] of ids.entries()) if (now.has(id) && now.get(id)!.position !== i) await db.update('course', id, c => ({ ...c!, position: i }))
  syncSoon(500)
}
/** Moves one entry to another place. */
export const moved = <T,>(list: T[], from: number, to: number): T[] => { const out = [...list]; out.splice(to, 0, ...out.splice(from, 1)); return out }
