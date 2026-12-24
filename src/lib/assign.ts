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
  const known = knownOf(plan).add(fileId)
  return { ...plan, known: [...known], topics: plan.topics.map(t => {
    const mine = (k: string) => k.startsWith(`${fileId}/`), at = t.problems.findIndex(mine), rest = t.problems.filter(k => !mine(k))
    const own = order.filter(id => places.get(id)?.includes(t.id)).map(id => `${fileId}/${id}`), put = at < 0 ? rest.length : t.problems.slice(0, at).filter(k => !mine(k)).length
    return { ...t, problems: [...rest.slice(0, put), ...own, ...rest.slice(put)] }
  }) }
}
/** The files that found their topic already. */
export const knownOf = (plan: PlanRec) => new Set(plan.known ?? plan.topics.flatMap(t => [...t.sources.map(s => s.fileId), ...t.problems.map(k => k.slice(0, k.indexOf('/')))]))

type Removed = NonNullable<PlanRec['removed']>
/** Where a topic is now: itself, the topic that took it in, or empty if it was deleted. */
export function homeOf(removed: Removed | undefined, id: string): string {
  for (const seen = new Set<string>(); id && removed?.[id] && !seen.has(id); id = removed[id].to) seen.add(id)
  return id
}
/** Puts topics into this order. Those that it does not name come last, as they were. */
export function inOrder(topics: Topic[], ids: string[]): Topic[] {
  const at = new Map(ids.map((id, i) => [id, i])), place = (t: Topic) => at.get(t.id) ?? ids.length
  return [...topics].sort((a, b) => place(a) - place(b))
}
/** A topic with the pages and problems of another one at the end. */
export function takeIn(t: Topic, other: Pick<Topic, 'sources' | 'problems'>): Topic {
  const page = (s: Topic['sources'][number]) => `${s.fileId}:${s.from}-${s.to}`, have = new Set(t.sources.map(page))
  return { ...t, sources: [...t.sources, ...other.sources.filter(s => !have.has(page(s)))], problems: [...new Set([...t.problems, ...other.problems])] }
}
/** What either side removed. Nothing may get lost, so merging counts more than deleting, and a topic that just took another one in is not deleted. */
function joinRemoved(mine: Removed, theirs: Removed): Removed {
  const out = { ...mine }, takes = (r: Removed, id: string) => Object.values(r).some(x => x.to === id)
  for (const [id, x] of Object.entries(mine)) if (!x.to && !theirs[id] && takes(theirs, id)) delete out[id]
  for (const [id, x] of Object.entries(theirs)) {
    if (!x.to) { if (!out[id] && (mine[id] || !takes(mine, id))) out[id] = x }
    // Two devices merged the same two topics, each into the other one: this device wins.
    else if (!out[id]?.to && homeOf(out, x.to) !== id) out[id] = x
  }
  return out
}
/**
 * Two versions of the topics of a course: those of `mine`, and what the person did only in the other one. That is topics
 * that were added, renamed, deleted or merged, and the order if it was changed later there.
 */
export function joinPlans(mine: PlanRec, theirs: PlanRec): PlanRec {
  const was = mine.removed ?? {}, removed = joinRemoved(was, theirs.removed ?? {}), into = new Set(Object.values(removed).map(x => x.to))
  const here = new Map(mine.topics.map(t => [t.id, t])), there = new Map(theirs.topics.map(t => [t.id, t])), placed = new Set(mine.topics.flatMap(t => t.problems))
  const all = new Map([...mine.topics.map(t => { const o = there.get(t.id); return o && (o.named ?? 0) > (t.named ?? 0) ? { ...t, title: o.title, summary: o.summary, look: o.look, named: o.named } : t }), ...theirs.topics.filter(t => !here.has(t.id) && (t.own || into.has(t.id)))].map(t => [t.id, t]))
  // Merged only on the other device: what the topic had here goes the same way.
  for (const [id, { to }] of Object.entries(removed)) {
    const home = to && was[id]?.to !== to ? all.get(homeOf(removed, id)) : undefined
    if (!home) continue
    const old = here.get(id), other = there.get(home.id)
    let t = old ? takeIn(home, old) : home
    if (other) t = takeIn(t, { sources: other.sources, problems: other.problems.filter(k => !placed.has(k)) })
    all.set(home.id, t)
  }
  const topics = [...all.values()].filter(t => !removed[t.id]), later = (theirs.sorted ?? 0) > (mine.sorted ?? 0), known = mine.known ?? theirs.known
  return { ...mine, topics: later ? inOrder(topics, theirs.topics.map(t => t.id)) : topics, ...(known ? { known } : {}), ...(Object.keys(removed).length ? { removed } : {}), ...(later ? { sorted: theirs.sorted } : {}) }
}
