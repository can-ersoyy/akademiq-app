import type { Marker, PlanRec, Topic } from './types'

/** Which topics each problem of a sheet belongs to, by the ids of the problems. "all" is a sheet that is not separated. */
export type Places = Map<string, string[]>

export function placesOf(plan: Pick<PlanRec, 'topics'>, fileId: string): Places {
  const out: Places = new Map()
  for (const t of plan.topics) for (const k of t.problems) if (k.startsWith(`${fileId}/`)) { const id = k.slice(fileId.length + 1); out.set(id, [...(out.get(id) ?? []), t.id]) }
  return out
}
/** The topics of every part: chosen by hand or known already. A new part takes those of the part before it, or of the sheet if that was whole until now. `old` are the parts that were there before: without a topic they stay without one. */
export function inherit(markers: Pick<Marker, 'id' | 'skip'>[], chosen: Places, saved: Places, old: Set<string> = new Set()): Places {
  const out: Places = new Map()
  let last = saved.get('all') ?? []
  for (const m of markers) {
    if (m.skip) continue
    last = chosen.get(m.id) ?? saved.get(m.id) ?? (old.has(m.id) ? [] : last)
    out.set(m.id, last)
  }
  return out
}
/** Puts the problems of one sheet into the topics. Everything else stays where it is, in its order. */
export function assignTo(plan: PlanRec, fileId: string, places: Places, order: string[]): PlanRec {
  const known = new Set(plan.known ?? plan.topics.flatMap(t => [...t.sources.map(s => s.fileId), ...t.problems.map(k => k.slice(0, k.indexOf('/')))])); known.add(fileId)
  return { ...plan, known: [...known], topics: plan.topics.map(t => {
    const mine = (k: string) => k.startsWith(`${fileId}/`), at = t.problems.findIndex(mine), rest = t.problems.filter(k => !mine(k))
    const own = order.filter(id => places.get(id)?.includes(t.id)).map(id => `${fileId}/${id}`), put = at < 0 ? rest.length : t.problems.slice(0, at).filter(k => !mine(k)).length
    return { ...t, problems: [...rest.slice(0, put), ...own, ...rest.slice(put)] }
  }) }
}
/** Two versions of the topics of a course: those of `mine`, and at the end what the person added only in the other one. */
export function keepOwn(mine: Topic[], other: Topic[] = []): Topic[] {
  const have = new Set(mine.map(t => t.id))
  return [...mine, ...other.filter(t => t.own && !have.has(t.id))]
}
