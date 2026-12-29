import { joinPlans } from './assign'
import { joinCrops } from './joinCrops'
import { mergeDaily } from './mergeDaily'
import { addedOnly, joinCells } from './notebook'
import type { AttemptRec, ChatRec, HintRec, LogEntry, LogRec, NotesRec, InkRec, InboxRec, Kind, Marker, NotebookRec, QuizRec, StepsRec } from './types'

/** Two devices wrote on the same page: keep every stroke that neither of them erased. */
export function mergeInk(a: InkRec, b: InkRec): InkRec {
  const removed = new Set([...a.removed, ...b.removed])
  const strokes = new Map<string, InkRec['strokes'][number]>()
  for (const s of [...b.strokes, ...a.strokes]) if (!removed.has(s.id)) strokes.set(s.id, s)
  return { ...b, strokes: [...strokes.values()], removed: [...removed] }
}

/**
 * One exam try, changed on two devices. Points belong to their problem, so both sides keep theirs. Clock and
 * state go together and come from the newer side, but a try that was handed in never opens again.
 */
function mergeAttempt(mine: AttemptRec, theirs: AttemptRec): AttemptRec {
  const [older, newer] = mine.at >= theirs.at ? [theirs, mine] : [mine, theirs]
  const clock = older.state === 'done' && newer.state !== 'done' ? older : newer
  const own = { ...older.own, ...newer.own }
  return { ...older, ...newer, minutes: clock.minutes, used: clock.used, since: clock.since, pauses: clock.pauses, state: clock.state, frozen: clock.frozen,
    marks: { ...older.marks, ...newer.marks }, ...(older.own || newer.own ? { own } : {}), deleted: mine.deleted || theirs.deleted }
}

/** Fields that only make sense together: the version of a file with its problems, how it is sorted, where it lies. */
const TOGETHER = [['sha', 'size', 'mime', 'markers', 'bands', 'splitByHand', 'splitTried', 'whole', 'intro', 'part'], ['category', 'forId', 'sortedByHand', 'sortedByAi'], ['path', 'name', 'folder'], ['topicId', 'topicIds']]
/**
 * A course or file that both sides changed. `was` is what both began with, so what only the other device
 * changed is not undone by old values from here. If both changed the same, this device wins, as it always did.
 */
function mergeFields(mine: any, theirs: any, was: any) {
  const out = { ...theirs }, done = new Set<string>(), same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
  for (const k of new Set([...Object.keys(mine), ...Object.keys(theirs), ...Object.keys(was)])) {
    if (done.has(k)) continue
    const group = TOGETHER.find(g => g.includes(k)) ?? [k]
    for (const g of group) done.add(g)
    if (group.every(g => same(mine[g], was[g]))) continue
    for (const g of group) if (mine[g] === undefined) delete out[g]; else out[g] = mine[g]
  }
  return out
}

/** Joins two versions of a record. `was`, if known, is the version that this device had from the server before it changed it. */
export function merge(kind: Kind, mine: any, theirs: any, was?: any): { data: any; dirty: boolean } {
  if (kind === 'plan' && Array.isArray(mine.topics) && Array.isArray(theirs.topics) && !mine.gone && !theirs.gone) return { data: joinPlans(mine, theirs), dirty: true }
  // Deleted here, while another topic was merged into it on the other device: that text must not get lost.
  if (kind === 'lesson' && mine.gone && !theirs.gone && Object.keys(theirs.took ?? {}).some(id => !(id in (mine.took ?? {})))) return { data: theirs, dirty: false }
  if (kind === 'daily') return { data: mergeDaily(mine, theirs), dirty: true }
  if (kind === 'ink') return { data: mergeInk(mine, theirs), dirty: true }
  if (kind === 'attempt') return { data: mergeAttempt(mine, theirs), dirty: true }
  if (kind === 'quiz') { const a = mine as QuizRec, b = theirs as QuizRec; return { data: { ...b, deleted: a.deleted || b.deleted, tries: [...new Map([...b.tries, ...a.tries].map(t => [t.id, t])).values()].sort((x, y) => x.at - y.at).slice(-50) }, dirty: true } }
  if (kind === 'steps') {
    // The newer lesson stays. The place only counts for the lesson that it was reached in.
    const a = mine as StepsRec, b = theirs as StepsRec, r = a.at === b.at ? (theirs.gone ? b : a) : a.at > b.at ? a : b, place = a.at === b.at && (b.place?.at ?? 0) > (a.place?.at ?? 0) ? b.place : r.place
    return { data: { ...r, ...(place ? { place } : {}) }, dirty: r === a || place !== b.place }
  }
  if (kind === 'notebook') {
    // Each cell keeps its latest text and its latest place, wherever they come from.
    const a = mine as NotebookRec, b = theirs as NotebookRec
    if (a.sha !== b.sha) {
      // Two versions of the file: changes to its cells only fit one of them, but what the person added stays.
      const [older, newer] = a.at >= b.at ? [b, a] : [a, b], more = addedOnly(older.cells)
      return { data: { ...newer, cells: joinCells(more, newer.cells) }, dirty: newer === a || Object.keys(more).length > 0 }
    }
    return { data: { ...b, cells: joinCells(b.cells, a.cells), at: Math.max(a.at, b.at) }, dirty: true }
  }
  // Of two typed answers, the one that was changed last stays, like the text of a notebook cell.
  if (kind === 'progress' || kind === 'review' || kind === 'typed') return { data: mine.at >= theirs.at ? mine : theirs, dirty: mine.at >= theirs.at }
  if (kind === 'hint') return { data: { ...theirs, list: [...new Map([...(theirs as HintRec).list, ...(mine as HintRec).list].map(h => [h.id, h])).values()].sort((a, b) => a.at - b.at) }, dirty: true }
  if (kind === 'chat') {
    const a = mine as ChatRec, b = theirs as ChatRec, deleted = a.deleted || b.deleted
    return { data: { ...b, deleted, at: Math.max(a.at, b.at), messages: deleted ? [] : [...new Map([...b.messages, ...a.messages].map(m => [m.id, m])).values()].sort((x, y) => x.at - y.at) }, dirty: true }
  }
  if (kind === 'notes') {
    const a = mine as NotesRec, b = theirs as NotesRec, removed = [...new Set([...a.removed, ...b.removed])], off = a.off
    return { data: { ...b, off, mode: a.mode ?? b.mode, removed, notes: off ? [] : [...new Map([...b.notes, ...a.notes].map(n => [n.id, n])).values()].filter(n => !removed.includes(n.id)).sort((x, y) => x.at - y.at) }, dirty: true }
  }
  if (kind === 'inbox') {
    const a = mine as InboxRec, b = theirs as InboxRec, [older, newer] = a.at >= b.at ? [b, a] : [a, b], noted = (a.noteAt ?? 0) >= (b.noteAt ?? 0) ? a : b, removedAt = Math.max(a.removedAt ?? 0, b.removedAt ?? 0)
    return { data: { ...older, ...newer, title: newer.title || older.title, ...(noted.noteAt ? { note: noted.note, noteAt: noted.noteAt } : {}), ...(removedAt ? { removedAt } : {}) }, dirty: true }
  }
  if (kind === 'crop') return { data: { ...theirs, figures: joinCrops(theirs.figures, mine.figures) }, dirty: true }
  if (kind === 'time') return { data: mine.seconds >= theirs.seconds ? mine : theirs, dirty: mine.seconds > theirs.seconds }
  if (kind === 'log') {
    // Only one device writes this record, so the two differ only if an answer of the server got lost on the way.
    const a = mine as LogRec, b = theirs as LogRec, list = new Map<string, LogEntry>()
    for (const n of [...b.list, ...a.list]) { const k = `${n.t}|${n.k}|${n.e}`, old = list.get(k); list.set(k, old && (old.v ?? 0) > (n.v ?? 0) ? old : n) }
    return { data: { ...b, ...a, list: [...list.values()].sort((x, y) => x.t - y.t) }, dirty: true }
  }
  if (kind === 'file' && mine.variantOf && theirs.variantOf) {
    // Both devices may have added a variant. None of them gets lost.
    const markers = [...theirs.markers, ...mine.markers.filter((m: Marker) => !theirs.markers.some((x: Marker) => x.id === m.id))].map((m: Marker, i) => ({ ...m, label: `${i + 1}` }))
    return { data: { ...(was ? mergeFields(mine, theirs, was) : { ...theirs, ...mine }), markers, deleted: mine.deleted || theirs.deleted }, dirty: true }
  }
  if (kind === 'course' || kind === 'file') return { data: { ...(was ? mergeFields(mine, theirs, was) : { ...theirs, ...mine }), deleted: mine.deleted || theirs.deleted }, dirty: true }
  return { data: mine, dirty: true }
}
