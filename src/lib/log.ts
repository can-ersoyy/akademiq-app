import * as db from './db'
import { dayOf, device } from './clock'
import type { LogEntry, LogRec } from './types'

/*
 * Remembers small facts about studying that cannot be found out later: a solution was opened, how long a
 * problem took, help was asked for. The study coach reads them. Each device writes only its own record of a day.
 */
const WAIT = 5000
/** Seconds on the same problem grow one entry instead of adding one every time. */
const SAME = 30 * 60_000
/** Looking at a solution twice in a row is one event. */
const AGAIN = 10 * 60_000

interface Note { account: string; courseId: string; entry: LogEntry }
let waiting: Note[] = []
let timer: ReturnType<typeof setTimeout> | undefined

/** Adds one event to a list, and joins it with the one before where that says the same. */
export function addTo(list: LogEntry[], n: LogEntry): LogEntry[] {
  const at = n.e === 'help' ? -1 : list.findLastIndex(x => x.k === n.k && x.e === n.e), old = list[at]
  if (old && n.e === 'see' && Math.abs(n.t - old.t) < AGAIN) return list
  if (old && n.e === 'sec' && Math.abs(n.t - old.t) < SAME) return list.map((x, i) => (i === at ? { ...x, v: (x.v ?? 0) + (n.v ?? 0) } : x))
  return [...list, n]
}

/**
 * Notes an event of a problem: `see` its solution was opened, `sec` this many seconds were spent on it, `help` aka was asked.
 * Cheap enough to be called at any time. It returns at once and never throws.
 */
export function note(courseId: string, key: string, e: 'see' | 'sec' | 'help', v?: number): void {
  try {
    if (!courseId || !key || !db.account() || (e === 'sec' && !(Number.isFinite(v) && v! > 0))) return
    waiting.push({ account: db.account(), courseId, entry: { t: Date.now(), k: key, e, ...(v !== undefined && Number.isFinite(v) ? { v: Math.round(v) } : {}) } })
    timer ??= setTimeout(() => void saveLog(), WAIT)
  } catch { /* a note is never worth an error on the screen */ }
}

/** Writes what is waiting. What could not be saved stays in line for the next time. */
export async function saveLog(): Promise<void> {
  clearTimeout(timer); timer = undefined
  // Notes of an account that was closed meanwhile are dropped: they must not end up in another one.
  const now = waiting.filter(n => n.account === db.account()), groups = new Map<string, Note[]>()
  waiting = []
  for (const n of now) { const id = `${dayOf(n.entry.t)}:${n.courseId}:${device()}`; groups.set(id, [...(groups.get(id) ?? []), n]) }
  for (const [id, notes] of groups) {
    const { account, courseId } = notes[0]
    if (db.account() !== account) return
    try { await db.update('log', id, old => ({ ...old, id, courseId, day: id.slice(0, 10), list: notes.reduce((l, n) => addTo(l, n.entry), old?.list ?? []) }) satisfies LogRec) } catch (e) {
      console.warn('akademiq log', e)
      waiting = [...notes, ...waiting].slice(-500)
    }
  }
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void saveLog() })
  addEventListener('pagehide', () => void saveLog())
}
