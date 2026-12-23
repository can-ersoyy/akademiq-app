import type { ChatRec, HintRec, LogEntry, LogRec, NotesRec, InkRec, Kind } from './types'

/** Two devices wrote on the same page: keep every stroke that neither of them erased. */
export function mergeInk(a: InkRec, b: InkRec): InkRec {
  const removed = new Set([...a.removed, ...b.removed])
  const strokes = new Map<string, InkRec['strokes'][number]>()
  for (const s of [...b.strokes, ...a.strokes]) if (!removed.has(s.id)) strokes.set(s.id, s)
  return { ...b, strokes: [...strokes.values()], removed: [...removed] }
}

export function merge(kind: Kind, mine: any, theirs: any): { data: any; dirty: boolean } {
  if (kind === 'ink') return { data: mergeInk(mine, theirs), dirty: true }
  if (kind === 'attempt') return { data: { ...(mine.at >= theirs.at ? mine : theirs), deleted: mine.deleted || theirs.deleted }, dirty: true }
  if (kind === 'progress') return { data: mine.at >= theirs.at ? mine : theirs, dirty: mine.at >= theirs.at }
  if (kind === 'hint') return { data: { ...theirs, list: [...new Map([...(theirs as HintRec).list, ...(mine as HintRec).list].map(h => [h.id, h])).values()].sort((a, b) => a.at - b.at) }, dirty: true }
  if (kind === 'chat') {
    const a = mine as ChatRec, b = theirs as ChatRec, deleted = a.deleted || b.deleted
    return { data: { ...b, deleted, at: Math.max(a.at, b.at), messages: deleted ? [] : [...new Map([...b.messages, ...a.messages].map(m => [m.id, m])).values()].sort((x, y) => x.at - y.at) }, dirty: true }
  }
  if (kind === 'notes') {
    const a = mine as NotesRec, b = theirs as NotesRec, removed = [...new Set([...a.removed, ...b.removed])], off = a.off
    return { data: { ...b, off, mode: a.mode ?? b.mode, removed, notes: off ? [] : [...new Map([...b.notes, ...a.notes].map(n => [n.id, n])).values()].filter(n => !removed.includes(n.id)).sort((x, y) => x.at - y.at) }, dirty: true }
  }
  if (kind === 'time') return { data: mine.seconds >= theirs.seconds ? mine : theirs, dirty: mine.seconds > theirs.seconds }
  if (kind === 'log') {
    // Only one device writes this record, so the two differ only if an answer of the server got lost on the way.
    const a = mine as LogRec, b = theirs as LogRec, list = new Map<string, LogEntry>()
    for (const n of [...b.list, ...a.list]) { const k = `${n.t}|${n.k}|${n.e}`, old = list.get(k); list.set(k, old && (old.v ?? 0) > (n.v ?? 0) ? old : n) }
    return { data: { ...b, ...a, list: [...list.values()].sort((x, y) => x.t - y.t) }, dirty: true }
  }
  if (kind === 'course' || kind === 'file') return { data: { ...theirs, ...mine, deleted: mine.deleted || theirs.deleted }, dirty: true }
  return { data: mine, dirty: true }
}
