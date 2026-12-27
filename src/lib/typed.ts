import * as db from './db'
import { syncSoon } from './sync'

/*
 * Answers written with the keyboard. There is one record for each problem, with its key as the id. Those of an exam have
 * the id `e:<try>:<problem>`, and `te:...` is the copy of what was there when the time was up, as for the ink.
 */
export const examTyped = (attempt: string, marker: string) => `e:${attempt}:${marker}`

interface Code { code: string; codeLang: string; codeOut?: string }
interface Waiting { account: string; id: string; courseId: string; /** Only what changed here. The rest of the record stays. */ text?: string; code?: Code; /** Counts the changes. */ n: number; tries: number; job?: Promise<void>; timer?: number }
/** What the database has not confirmed yet. It is written at once, and what is typed meanwhile follows right after. */
const waiting = new Map<string, Waiting>()
const keyOf = (account: string, id: string) => `${account}\n${id}`

function save(id: string, courseId: string, change: { text?: string; code?: Code }) {
  const account = db.account(), k = keyOf(account, id), w = waiting.get(k)
  if (w) Object.assign(w, change, { n: w.n + 1 })
  else waiting.set(k, { account, id, courseId, ...change, n: 0, tries: 0 })
  void write(k)
}
export const saveTyped = (id: string, courseId: string, text: string) => save(id, courseId, { text })
/** Without `codeOut`, the output that is saved stays. */
export const saveCode = (id: string, courseId: string, code: string, codeLang: string, codeOut?: string) => save(id, courseId, { code: { code, codeLang, ...(codeOut === undefined ? {} : { codeOut }) } })
function write(k: string): Promise<void> {
  const w = waiting.get(k)
  if (!w) return Promise.resolve()
  if (w.job) return w.job
  clearTimeout(w.timer)
  return (w.job = (async () => {
    try {
      for (let n = -1; n !== w.n;) {
        n = w.n
        const { text, code } = w
        await db.updateIn(w.account, 'typed', w.id, old => ({ ...old, ...code, id: w.id, courseId: w.courseId, text: text ?? old?.text ?? '', at: Math.max(Date.now(), (old?.at ?? 0) + 1) }))
      }
      waiting.delete(k); db.fault(k, null)
      if (w.account === db.account()) syncSoon()
    } catch (e) {
      db.fault(k, `Your answer is not saved yet. ${db.why(e)}`)
      w.timer = setTimeout(() => void write(k), Math.min(15_000, 1000 * 2 ** Math.min(9, w.tries++))) as unknown as number
    } finally { w.job = undefined }
  })())
}
/** True while something typed is not in the database yet. */
export const unsaved = (id: string) => waiting.has(keyOf(db.account(), id))
/** Tries to save everything now. true: it worked. */
export async function flushTyped(): Promise<boolean> { const mine = [...waiting].filter(([, w]) => w.account === db.account()).map(([k]) => k); await Promise.all(mine.map(write)); return !mine.some(k => waiting.has(k)) }
/** Waits until everything is saved, for steps that copy or close what was written. */
export async function settledTyped() { while (!(await flushTyped())) await new Promise(r => setTimeout(r, 1500)) }

/** The answer as it stands now, also if it is not saved yet. Empty if there is none. */
export async function typedText(id: string): Promise<string> {
  const now = waiting.get(keyOf(db.account(), id))
  return (now?.text ?? (await db.get('typed', id))?.text ?? '').trim()
}
/** The code as it stands now, like `typedText`. All empty if no code was written. */
export async function codeAnswer(id: string): Promise<{ code: string; lang: string; out: string }> {
  const now = waiting.get(keyOf(db.account(), id))?.code, rec = await db.get('typed', id)
  const code = now?.code ?? rec?.code ?? ''
  return code.trim() ? { code, lang: now?.codeLang ?? rec?.codeLang ?? 'Python', out: now?.codeOut ?? rec?.codeOut ?? '' } : { code: '', lang: '', out: '' }
}
