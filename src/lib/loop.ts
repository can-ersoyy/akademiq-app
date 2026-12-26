/*
 * Small models sometimes get stuck and write the same thing until their room is used up. This finds that by counting,
 * without any AI, and while the answer is still being written. Both workers use it too, so nothing here may need a page.
 */

/** The model repeated itself, and the person did not want another try. */
export class LoopError extends Error { constructor() { super('loop') } }
/** The person chose the cloud after the AI on this device got stuck. Whoever asked passes the task on, see `orCloud`. */
export class UseCloud extends Error { constructor() { super('usecloud') } }

/** Does a task, and hands it to the cloud if the person chose that on the way. */
export async function orCloud<T, B extends 'cloud' | 'device'>(by: B, run: (by: 'cloud' | 'device') => Promise<T>): Promise<T> {
  try { return await run(by) } catch (e) { if (by === 'device' && e instanceof UseCloud) return run('cloud'); throw e }
}

const LETTER = /\p{L}/u, LONGEST = 600
/** The end is one piece, over and over. Rules, tables and matrices of zeros have no letters, so they may go on for longer. */
function cycles(t: string): boolean {
  const n = t.length
  for (let p = 1; p <= Math.min(LONGEST, n / 3); p++) {
    let run = 0
    while (run + p < n && t[n - 1 - run] === t[n - 1 - run - p]) run++
    const span = run + p, times = span / p
    if (times < 3 || span < 120) continue
    if (!LETTER.test(t.slice(n - p))) { if (span >= 300 && times >= 8) return true } else if (times >= (p < 20 ? 6 : p < 60 ? 4 : 3)) return true
  }
  return false
}
/** Hardly any of the last lines are new. Numbers in front of them do not make them new. */
function sameLines(t: string): boolean {
  const lines = t.split('\n').map(l => l.trim().replace(/^\W*\d+\s*[.):]\s*/, '')).filter(Boolean).slice(-24).filter(l => l.length >= 20 && LETTER.test(l))
  return lines.length >= 8 && new Set(lines).size <= lines.length / 3
}
/** The same phrases return with small changes in between. Numbers count as words, because the steps of a calculation only differ in them. */
function samePhrases(t: string): boolean {
  const words = (t.replace(/"\w+"\s*:/g, ' ').replace(/\\[a-zA-Z]+\*?(?:\{[a-z]+\*?\})?/g, ' ').toLowerCase().match(/[\p{L}\p{N}]{2,}|\p{N}/gu) ?? []).slice(-120), N = 6
  if (words.length < 80) return false
  const seen = new Set<string>()
  for (let i = 0; i + N <= words.length; i++) seen.add(words.slice(i, i + N).join(' '))
  return seen.size / (words.length - N + 1) < 0.35
}
/** Whether a text ends in a loop. */
export function looping(text: string): boolean {
  if (text.length < 120) return false
  const t = text.slice(-3000)
  return cycles(t) || sameLines(t) || samePhrases(t)
}
/** Whether a text got into a loop anywhere, also if it found its way out again. */
export function loopIn(text: string): boolean {
  for (let end = 200; end < text.length; end += 200) if (looping(text.slice(0, end))) return true
  return looping(text)
}
/** Listens to an answer piece by piece. Says true as soon as it loops. */
export function loopWatch(): (piece: string) => boolean {
  let text = '', next = 120
  return piece => { text += piece; if (text.length < next) return false; next = text.length + 40; return looping(text) }
}
