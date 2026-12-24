import { mend } from '../src/lib/answers'

/*
 * Reads JSON as language models write it. Two things go wrong even where a schema is enforced: a long answer stops in
 * the middle, and formulas come with one backslash instead of two, so that "\frac" would turn into a form feed and "rac".
 */
/** One backslash before what is probably a command of LaTeX, although JSON would take it for a control character. */
const DOUBT = /(?<!\\)(?:\\\\)*\\(?:[bfrt][a-zA-Z]|n(?:abla|eq?\b|eg\b|ot|u\b|i\b|mid|exists))/

/** Returns what could be read, and if it was complete. undefined: this is not JSON. */
export function readLoose(text: string): { value: unknown; whole: boolean } | undefined {
  const first = text.search(/[[{]/)
  if (first < 0 || text.slice(0, first).replace(/```(?:json)?|\s/gi, '').length > 200) return undefined
  const raw = text.slice(first).replace(/\s*```\s*$/, '')
  // Nearly every answer is fine as it is, and this costs next to nothing.
  if (!DOUBT.test(raw)) try { return { value: JSON.parse(raw), whole: true } } catch { /* goes on below */ }
  return partial(mend(raw))
}

/** Reads as far as it goes. The last text can be half. */
function partial(s: string): { value: unknown; whole: boolean } | undefined {
  const STOP = Symbol()
  let i = 0, whole = true
  const end = (): never => { whole = false; throw STOP }, space = () => { while (i < s.length && /\s/.test(s[i])) i++ }
  const string = (): string => {
    const from = i++
    while (i < s.length && s[i] !== '"') i += s[i] === '\\' ? 2 : 1
    if (i < s.length) return JSON.parse(s.slice(from, ++i)) as string
    whole = false
    // An escape that was cut in two is left out.
    for (let to = s.length; to > s.length - 7; to--) try { return JSON.parse(s.slice(from, to) + '"') as string } catch { /* one less */ }
    return ''
  }
  /** Items of a list or an object, until its bracket closes or the text ends. */
  const items = (close: string, one: () => void) => {
    for (i++; ;) {
      space()
      if (i >= s.length) { whole = false; return }
      if (s[i] === ',') { i++; continue }
      if (s[i] === close) { i++; return }
      try { one() } catch (e) { if (e === STOP) return; throw e }
      if (!whole) return
    }
  }
  const value = (): unknown => {
    space()
    if (i >= s.length) return end()
    if (s[i] === '"') return string()
    if (s[i] === '[') { const a: unknown[] = []; items(']', () => { a.push(value()) }); return a }
    if (s[i] === '{') {
      const o: Record<string, unknown> = {}
      items('}', () => { if (s[i] !== '"') throw new Error('key'); const k = string(); space(); if (i >= s.length) end(); if (s[i] !== ':') throw new Error('colon'); i++; o[k] = value() })
      return o
    }
    const m = /^(?:-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?|true|false|null)/.exec(s.slice(i, i + 40))
    if (!m) { if (s.length - i < 6) return end(); throw new Error('value') }
    i += m[0].length
    return JSON.parse(m[0])
  }
  try { return { value: value(), whole } } catch { return undefined }
}
