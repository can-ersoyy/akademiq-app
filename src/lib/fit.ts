/*
 * Everything a model reads and writes has to fit into its window. What is too long is cut here on purpose, at the end
 * of a line or sentence, because the libraries would refuse it or stop in the middle of the answer.
 */
export const WIDE = 4096, NARROW = 2048
/** Room for the marks that the chat form of a model puts around the texts. */
const MARKS = 64, CUT = '\n[…]\n', TAIL = 400

/** Takes out the middle: a text begins with what matters most, and often ends with the question. */
export function shorten(text: string, most: number, tail = TAIL): string {
  if (text.length <= most) return text
  const end = Math.min(tail, Math.floor(most / 3)), room = Math.max(0, most - end - CUT.length)
  const cut = (s: string) => { const at = Math.max(s.lastIndexOf('\n'), s.lastIndexOf('. ') + 1); return s.slice(0, at > s.length * 0.7 ? at : Math.max(s.lastIndexOf(' '), 0) || s.length).trimEnd() }
  const last = end ? text.slice(-end) : '', from = last.search(/\s/)
  return cut(text.slice(0, room)) + CUT + last.slice(from < 0 ? 0 : from).trimStart()
}

export interface Fitted { system: string; user: string; /** What is left for the answer, in tokens. */ max: number; cut: boolean }
/**
 * Fits a question into the window. The answer keeps the room it asked for, but never more than 60 % if the question needs
 * the rest. `whole`: the text may not lose anything, so it is refused instead of cut.
 */
export async function fitPrompt(ask: { system: string; user: string; max: number; whole?: boolean }, window: number, count: (text: string) => number | Promise<number>): Promise<Fitted> {
  const room = window - MARKS, most = room - Math.min(ask.max, Math.floor(room * 0.6))
  const s = await count(ask.system), u = await count(ask.user)
  if (s + u <= most) return { system: ask.system, user: ask.user, max: ask.max, cut: false }
  if (ask.whole) throw new Error('toolong')
  const trim = async (text: string, tokens: number, tail?: number): Promise<[string, number]> => {
    let t = text, n = await count(t)
    for (let size = t.length; n > tokens && size > 1; n = await count(t)) { size = Math.floor(Math.min(size - 1, size * (tokens / n) * 0.97)); t = shorten(text, size, tail) }
    return [t, n]
  }
  // The rules in the system text come first, so the question gives way before they do, down to a quarter of the room.
  const [user, uses] = await trim(ask.user, Math.max(most - s, Math.floor(most / 4)))
  const [system, rules] = await trim(ask.system, most - uses, 0)
  return { system, user, max: Math.min(ask.max, room - uses - rules), cut: true }
}
