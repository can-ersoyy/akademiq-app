/** Reads what an AI answered to a check. The server uses it, and the app itself for Ollama. */
/*
 * Reads JSON whose LaTeX was escaped badly. Works inside string values only, one escape at a time.
 * \b, \f and \r before a letter are never meant as control characters. \n and \t can be, so there the
 * whole command name decides, and for names that also read as a line break plus a word, the $ signs do.
 */
const N = new Set('nabla neg not notin nonumber newline nolimits nearrow nwarrow nexists nleq ngeq nless ngtr nmid nparallel nsubseteq nsupseteq nrightarrow nleftarrow nRightarrow nLeftarrow nLeftrightarrow ncong nsim nprec nsucc nvdash nvDash notag natural'.split(' '))
const IN_MATHS = new Set(['ne', 'neq', 'ni', 'nu'])
const T = /^(?:to|top|tau|tan|tanh|tag|text[a-z]*|tfrac|tbinom|theta|thickapprox|thicksim|therefore|tilde|times|tiny|triangle[a-z]*|twoheadrightarrow|tt)$/
const ENV = /\\begin\{(?:[a-zA-Z]*matrix|cases|aligned|align|alignat|array|gather|gathered|split|smallmatrix)\*?\}/g, END = /\\end\{(?:[a-zA-Z]*matrix|cases|aligned|align|alignat|array|gather|gathered|split|smallmatrix)\*?\}/g

export function mend(body: string): string {
  // Some lone backslash that JSON cannot have meant: then "\\" can be a line break of a matrix too.
  const poor = /(?<!\\)(?:\\\\)*\\(?:[^"\\/bfnrtu\n]|[bf][a-zA-Z]|u(?![0-9a-fA-F]{4}))/.test(body)
  let out = '', inside = false, maths = false, start = 0
  for (let i = 0; i < body.length; i++) {
    const c = body[i]
    if (!inside) { if (c === '"') { inside = true; maths = false; start = out.length + 1 } out += c; continue }
    if (c === '"') { inside = false; out += c; continue }
    if (c === '$') { maths = !maths; if (body[i + 1] === '$') { out += c; i++ } out += '$'; continue }
    // Real line breaks and tabs are not allowed in a JSON string.
    if (c < ' ') { out += c === '\n' ? '\\n' : c === '\t' ? '\\t' : c === '\r' ? '' : ' '; continue }
    if (c !== '\\') { out += c; continue }
    const d = body[i + 1] ?? '', word = /^[a-zA-Z]+/.exec(body.slice(i + 1, i + 40))?.[0] ?? ''
    if (d === '\\') {
      const before = out.slice(start), rows = (before.match(ENV)?.length ?? 0) > (before.match(END)?.length ?? 0)
      out += poor && rows && body[i + 2] !== '\\' && !/[a-zA-Z,;!{}|%&_#$:]/.test(body[i + 2] ?? '') ? '\\\\\\\\' : '\\\\'
      i++; continue
    }
    const keep = d === '"' || d === '/' || (d === 'u' && /^u[0-9a-fA-F]{4}/.test(body.slice(i + 1, i + 6)))
      || (d === 'n' && !N.has(word) && !(maths && IN_MATHS.has(word))) || (d === 't' && !T.test(word)) || (d === 'r' && !word.slice(1)) || ((d === 'b' || d === 'f') && word.length < 2)
    if (d === "'") { out += "'"; i++; continue }
    if (keep) { out += c + d; i++ } else if (d === '$') { out += '\\\\$'; i++ } else out += '\\\\'
  }
  return out
}
/** From the first "{" that opens an object to the bracket that closes it. Text around it does not matter. */
function cutOut(text: string): string {
  for (let from = text.search(/\{\s*"/); from >= 0;) {
    let depth = 0, inside = false
    for (let i = from; i < text.length; i++) {
      const c = text[i]
      if (inside) { if (c === '\\') i++; else if (c === '"') inside = false } else if (c === '"') inside = true; else if (c === '{') depth++; else if (c === '}' && !--depth) return text.slice(from, i + 1)
    }
    const next = text.slice(from + 1).search(/\{\s*"/); from = next < 0 ? -1 : from + 1 + next
  }
  throw new SyntaxError('no JSON in the answer')
}
export function readJson(text: string): Record<string, unknown> {
  const fixed = mend(cutOut(text))
  try { return JSON.parse(fixed) as Record<string, unknown> } catch { return JSON.parse(fixed.replace(/("(?:[^"\\]|\\.)*")|,(?=\s*[}\]])/g, (_, s) => s ?? '')) as Record<string, unknown> }
}

const LINES = /\blines 1 to (\d+)/
/** The label of a written page. The AI reads the number of its lines there, and so does `clean`. */
export const workLabel = (lines: number) => `STUDENT'S WORK (check this)${lines ? `, lines 1 to ${lines}` : ''}`
const shorten = (s: string, most: number) => (s.length <= most ? s : s.slice(0, most - 1).replace(/\s+\S*$/, '') + '…')

export function clean(text: string, max = 5, labels: string[] = []) {
  const raw = readJson(text)
  const str = (v: unknown) => (typeof v === 'string' ? v : '').slice(0, 3000)
  const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
  const score = typeof raw.score === 'number' || typeof raw.score === 'string' ? Number(raw.score) : NaN
  if (!Number.isFinite(score)) throw new Error('no score in the answer')
  // The places of the feedback: the number of a written line, as it is stamped beside the writing. The label of an image says
  // how many it has ("lines 1 to 7"), so a line that does not exist is dropped, and so is every mark without a number.
  // The image is the number in its label over all images. Some models count the pages of the work alone: accepted if it can mean nothing else.
  const work = labels.flatMap((l, i) => (/WORK/.test(l) ? [i] : [])), seen = new Set<string>()
  const marks = arr(raw.marks).flatMap(m => {
    const o = (m ?? {}) as { image?: unknown; line?: unknown; note?: unknown; kind?: unknown }
    const n = Math.round(Number(o.image)), line = Number(o.line), note = shorten(str(o.note).replace(/\s+/g, ' ').trim(), 90)
    const image = work.includes(n - 1) ? work.indexOf(n - 1) : n >= 1 && n <= work.length ? n - 1 : -1
    if (image < 0 || !note || !Number.isInteger(line) || line < 1 || line > Number(LINES.exec(labels[work[image]])?.[1] ?? 0)) return []
    const kind: 'good' | 'wrong' = o.kind === 'good' ? 'good' : 'wrong', same = `${image}/${line}/${kind}/${note}`
    if (seen.has(same)) return []
    seen.add(same)
    return [{ image, line, note, kind }]
  }).slice(0, 8)
  return {
    score: Math.round(Math.min(max, Math.max(0, score)) * 2) / 2, summary: str(raw.summary),
    good: arr(raw.good).map(str).filter(Boolean).slice(0, 6),
    wrong: arr(raw.wrong).map(w => { const o = (w ?? {}) as { what?: unknown; fix?: unknown }; return { what: str(o.what), fix: str(o.fix) } }).filter(w => w.what).slice(0, 12),
    marks,
  }
}
