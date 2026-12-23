import type { Marker, PageBand, Slice } from './types'

export interface TextLine {
  page: number
  /** Fractions of the page size, from the top left. */
  x: number
  top: number
  bottom: number
  text: string
  /** Font of the first real word, to tell headings from running text. */
  font: string
  size: number
  /** Font and position of what the line begins with, such as a bold number in the margin. */
  lead?: { font: string; x: number }
}
export interface DocText { pages: number; lines: TextLine[]; bodyFont: string; bodySize: number; landscape: boolean }

const WORD = 'Aufgabe|Problem|Exercise|Question|Frage|Task|Übungsaufgabe|Uebungsaufgabe|Übung|Assignment|Teil'
const HEAD = new RegExp(`^(?:\\d{1,2}\\s+)?(${WORD})\\s*((?:[A-ZÄÖÜ]{1,4}[.\\s]?)?\\d+(?:\\.\\d+)*[a-z]?)(?=$|[\\s:.,\\-–(\\[*)]|[A-ZÄÖÜ][a-zäöü])\\s*(.*)$`)
const NUMBERED = /^(\d{1,2})(?:[.)]|\s{1,})\s*([A-ZÄÖÜ].*)$/
const SCRATCH = /^(Additional space for solutions|Zusätzlicher Platz|Reserveblatt|Reserveblätter|Scratch paper|Schmierblatt|Schmierpapier|Notizblatt|Laplace-Tabelle)/i
const POINTS = [
  /[([]\s*(?:maximum|max\.?|total|maximal)\s*(?:marks?|points?|punkte)?\s*:?\s*(\d+(?:[.,]\d+)?)\s*(?:marks?|points?|punkte)?\s*[\])]/i,
  /=\s*(\d+(?:[.,]\d+)?)\s*(?:points?|credits?|marks?|pts?\.?|punkte?|pkt\.?)?\s*[\])]/i,
  /[([]\s*(?:ca\.\s*)?(\d+(?:[.,]\d+)?)\s*(?:points?|credits?|marks?|pts?\.?|punkte?n?|pkt\.?|P\.?|BE)\s*[\])]/i,
  /\b(\d+(?:[.,]\d+)?)\s*(?:Punkte|points|credits|marks)\s*$/i,
]

export function readPoints(s: string): { points: number | null; rest: string } {
  for (const re of POINTS) {
    const m = re.exec(s)
    if (!m) continue
    let start = m.index
    // "[(1+4)=5 points]": drop the whole bracket, not only its end.
    if (s[m.index] === '=') { const b = s.lastIndexOf('[', m.index); start = b >= 0 ? b : s.indexOf('(') >= 0 ? s.indexOf('(') : m.index }
    return { points: parseFloat(m[1].replace(',', '.')), rest: (s.slice(0, start) + s.slice(m.index + m[0].length)).trim() }
  }
  return { points: null, rest: s }
}

const squash = (s: string) => s.replace(/\d+/g, '#').replace(/\s+/g, ' ').trim()

/** Finds lines that repeat at the top or bottom of most pages, and returns what lies between them. */
export function findBands(doc: DocText): PageBand[] {
  const seen = new Map<string, Set<number>>()
  const edge = (l: TextLine) => l.top < 0.13 || l.bottom > 0.88
  for (const l of doc.lines) if (edge(l) && l.text.length > 2) {
    const k = squash(l.text)
    if (!seen.has(k)) seen.set(k, new Set())
    seen.get(k)!.add(l.page)
  }
  const need = Math.max(2, doc.pages * 0.4)
  const bands: PageBand[] = Array.from({ length: doc.pages }, () => ({ top: 0, bottom: 1 }))
  for (const l of doc.lines) {
    if (!edge(l) || (seen.get(squash(l.text))?.size ?? 0) < need || HEAD.test(l.text)) continue
    const b = bands[l.page - 1]
    if (l.top < 0.13) b.top = Math.max(b.top, l.bottom + 0.004)
    else b.bottom = Math.min(b.bottom, l.top - 0.004)
  }
  return bands
}

export const slug = (s: string) => s.toLowerCase().replace(/ü/g, 'ue').replace(/ö/g, 'oe').replace(/ä/g, 'ae').replace(/[^a-z0-9.]+/g, '-').replace(/^-|-$/g, '')

interface Cand { label: string; rest: string; line: TextLine; i: number; styled: boolean; n: number[]; version: string }

function numbers(label: string): number[] { return (label.match(/\d+/g) ?? []).map(Number) }
function cmp(a: number[], b: number[]): number {
  for (let i = 0; i < Math.max(a.length, b.length); i++) { const d = (a[i] ?? 0) - (b[i] ?? 0); if (d) return d }
  return 0
}

/**
 * Headings count up. The longest run that does so is the real list; what is left over are
 * score tables, references in the text and headings repeated on the next page.
 */
function longestRun(cands: Cand[], lines: TextLine[]): Cand[] {
  const worth = cands.map(c => 1 + (readPoints(`${c.rest} ${lines[c.i + 1]?.text ?? ''}`).points !== null ? 0.6 : 0))
  const best = [...worth]
  const prev = cands.map(() => -1)
  for (let i = 0; i < cands.length; i++) for (let j = 0; j < i; j++) {
    const d = cmp(cands[i].n, cands[j].n)
    const ok = d > 0 || (d === 0 && cands[i].version !== '' && cands[i].version > cands[j].version)
    if (ok && best[j] + worth[i] > best[i] + 1e-9) { best[i] = best[j] + worth[i]; prev[i] = j }
  }
  let at = best.length ? best.indexOf(Math.max(...best)) : -1
  const out: Cand[] = []
  while (at >= 0) { out.unshift(cands[at]); at = prev[at] }
  return out
}

const LEAD: [string, RegExp][] = [['(1)', /^\((\d{1,2})\)\s*(.*)$/], ['Q1', /^(?:Q|Nr\.?|No\.?|#)\s?(\d{1,3})\b[.):]?\s*(.*)$/i], ['1.', /^(\d{1,3})\.(?!\d)\s*(.*)$/], ['1)', /^(\d{1,3})\)\s*(.*)$/], ['1', /^(\d{1,3})\s+(\D.*)$/]]
/**
 * Numbers without a word like "Problem", in any common style. They only count if they rise from 1 in
 * one column, and if points, bold type or their place in the margin show that they are no ordinary list.
 */
function byNumber(lines: TextLine[], doc: DocText): { label: string; rest: string; line: TextLine }[] {
  const at = (l: TextLine) => l.lead?.x ?? l.x
  const wide = lines.filter(l => l.text.length > 40).map(at).sort((a, b) => a - b), margin = wide[Math.floor(wide.length / 4)] ?? 0
  let best: { score: number; run: { label: string; rest: string; line: TextLine }[] } = { score: 0, run: [] }
  for (const [, re] of LEAD) {
    const all = lines.flatMap(line => { const m = re.exec(line.text); return m ? [{ label: String(Number(m[1])), rest: m[2], line }] : [] })
    for (const first of all.filter(c => c.label === '1')) {
      const run = [first]
      for (const c of all.slice(all.indexOf(first) + 1)) if (Number(c.label) === run.length + 1 && Math.abs(at(c.line) - at(first.line)) < 0.025) run.push(c)
      if (run.length < 2) continue
      const share = (f: (c: (typeof run)[number]) => boolean) => run.filter(f).length / run.length
      const points = share(c => { const next = lines[lines.indexOf(c.line) + 1]; return readPoints(c.line.text).points !== null || (!!next && next.page === c.line.page && readPoints(next.text).points !== null) })
      const bold = share(c => (c.line.lead?.font ?? c.line.font) !== doc.bodyFont || c.line.size > doc.bodySize * 1.08)
      const outside = at(first.line) < margin - 0.015 && run.length > 2
      if (points < 0.6 && bold < 0.8 && !outside) continue
      const score = run.length * (1 + points + bold + (outside ? 1 : 0))
      if (score > best.score) best = { score, run }
    }
  }
  return best.run
}

/** Splits a sheet or exam into its problems by the headings it prints. Works on text alone, without AI. */
export function splitProblems(doc: DocText, bands: PageBand[]): Marker[] {
  const lines = doc.lines
  const inBand = (l: TextLine) => l.top >= bands[l.page - 1].top - 0.002 && l.bottom <= bands[l.page - 1].bottom + 0.002

  let cands: Cand[] = []
  lines.forEach((l, i) => {
    const m = HEAD.exec(l.text)
    if (!m || !inBand(l) || l.x > 0.45) return
    // A score table prints several headings in one row.
    if ((l.text.match(new RegExp(`(?:${WORD})\\s+\\d`, 'g')) ?? []).length > 1) return
    const styled = l.font !== doc.bodyFont || l.size > doc.bodySize * 1.08
    const v = /\((?:Version|Variante|Gruppe|Group)\s+(\w+)\)/i.exec(m[3])
    cands.push({ label: m[2].replace(/\s/g, ''), rest: m[3], line: l, i, styled, n: numbers(m[2]), version: v?.[1] ?? '' })
  })
  if (cands.some(c => c.styled)) cands = cands.filter(c => c.styled)
  else cands = cands.filter(c => /^[:.(\[]/.test(lines[c.i].text.replace(/^.*?\d[a-z]?\s*/, '')) || !c.rest || /^[A-ZÄÖÜ(\[:]/.test(c.rest))

  if (cands.length < 1) {
    // No "Problem 3" headings: try bold "1. Title" headings that count up from 1.
    let next = 1
    lines.forEach((l, i) => {
      const m = NUMBERED.exec(l.text)
      if (!m || !inBand(l) || l.x > 0.3) return
      if (l.font === doc.bodyFont && l.size <= doc.bodySize * 1.08) return
      if (Number(m[1]) !== next) return
      next++
      cands.push({ label: m[1], rest: m[2], line: l, i, styled: true, n: [Number(m[1])], version: '' })
    })
    if (cands.length < 2) cands = byNumber(lines.filter(inBand), doc).map(c => ({ ...c, i: lines.indexOf(c.line), styled: true, n: [Number(c.label)], version: '' }))
  }

  const kept = longestRun(cands, lines)

  const markers: Marker[] = kept.map(c => {
    let head = c.rest.replace(/^[\s:.\-–]+/, '')
    const following = lines[c.i + 1]
    let { points, rest } = readPoints(head)
    if (points === null && following && following.page === c.line.page) {
      const joined = readPoints(`${head} ${following.text}`)
      const unfinished = /[[(][^\])]*$/.test(head)
      const own = readPoints(following.text)
      if (unfinished && joined.points !== null) { points = joined.points; rest = head.replace(/[[(][^\])]*$/, '') }
      else if (own.points !== null && !own.rest.replace(/[\d\s]/g, '')) points = own.points
    }
    head = rest.replace(/\(?(?:Version|Variante|Gruppe|Group)\s+\w+\)?/i, '').replace(/\s+\d(\s+\d)*$/, '').replace(/\s+/g, ' ').trim()
    // A code such as "26M.1A.SL.TZ1.5" says nothing about the problem.
    if (/^[\dA-Z.\s/_-]*$/.test(head) && /\d/.test(head) && following) head = ''
    if (points === 0) points = null
    const sentence = !/[a-zäöü]/i.test(head) || head.length > 70 || /[.?!,]$|\$|=|^(Let|You|We|Consider|Assume|Given|Prove|Show|Derive|Load|See|Explain|What|Suppose|Compute|Recall|Es|Gegeben|Betrachte)/.test(head)
    // The next line with real words: raised exponents often stand on a line of their own.
    if (!head && following) head = (lines.slice(c.i + 1, c.i + 6).find(l => (l.text.match(/\p{L}{2,}/gu) ?? []).length > 2) ?? following).text.replace(/^\(?[a-z]\)\s+/, '')
    const title = sentence ? snippet(head) : head
    const label = c.version ? `${c.label} ${c.version}` : c.label
    return { id: slug(label), label, title, points, page: c.line.page, y: Math.max(bands[c.line.page - 1].top, c.line.top - 0.008) }
  })

  // A heading that opens its page starts at the top, so the problem before it gets no empty strip.
  for (const m of markers) {
    const top = bands[m.page - 1].top
    if (m.y - top < 0.12 && !lines.some(l => l.page === m.page && l.top >= top - 0.002 && l.bottom < m.y + 0.004)) m.y = top
  }

  if (markers.length) {
    let i = 0
    for (const l of lines) {
      if (!SCRATCH.test(l.text) || l.page < markers[0].page) continue
      if (l.page === markers[0].page && l.top < markers[0].y) continue
      markers.push({ id: `skip-${++i}`, label: '', title: '', points: null, page: l.page, y: Math.max(bands[l.page - 1].top, l.top - 0.01), skip: true })
    }
    markers.sort((a, b) => a.page - b.page || a.y - b.y)
  }
  return markers
}

function snippet(s: string): string {
  const words = s.replace(/\s+/g, ' ').split(' ')
  let out = ''
  for (const w of words) { if ((out + ' ' + w).length > 56) return out + '…'; out = out ? `${out} ${w}` : w }
  return out
}

/** Page regions of one problem: from its heading to the next one. */
export function slicesOf(markers: Marker[], index: number, bands: PageBand[]): Slice[] {
  const a = markers[index]
  // Problems of an earlier version stand at the end and take no room.
  const b = markers[index + 1]?.was ? undefined : markers[index + 1]
  const lastPage = b ? b.page : bands.length
  const out: Slice[] = []
  for (let p = a.page; p <= lastPage; p++) {
    const band = bands[p - 1]
    const y0 = p === a.page ? a.y : band.top
    const y1 = b && p === b.page ? b.y : band.bottom
    if (y1 - y0 > 0.012) out.push({ page: p, y0, y1 })
  }
  return out.length ? out : [{ page: a.page, y0: a.y, y1: bands[a.page - 1].bottom }]
}

export function introOf(doc: DocText, markers: Marker[], bands: PageBand[]): string {
  if (!markers.length) return ''
  const m = markers[0]
  return doc.lines.filter(l => (l.page < m.page || (l.page === m.page && l.bottom < m.y + 0.004)) && l.top >= bands[l.page - 1].top)
    .map(l => l.text).join('\n').slice(0, 4000)
}

/** The problem in a solution file that answers this one. */
export function matchMarker(own: Pick<Marker, 'id' | 'label'>, sheet: Marker[], solution: Marker[]): number {
  const label = own.label, k = slug(label), mine = sheet.filter(m => !m.skip && !m.was)
  // The number of a problem from an earlier version says nothing about this solution.
  if (sheet.find(m => m.id === own.id)?.was) return -1
  const real = solution.map((m, i) => ({ m, i })).filter(x => !x.m.skip && !x.m.was)
  // Two parts of an exam can both have a problem 1: then the first belongs to the first.
  const twins = mine.filter(m => slug(m.label) === k), same = real.filter(x => slug(x.m.label) === k)
  if (k && same.length) return twins.length > 1 ? same[twins.findIndex(m => m.id === own.id)]?.i ?? -1 : same[0].i
  const digits = (s: string) => numbers(s).join('.')
  // A solution that another problem matches exactly is not up for grabs.
  const taken = new Set(mine.map(m => slug(m.label))), byNumber = digits(label) ? real.filter(x => digits(x.m.label) === digits(label) && !taken.has(slug(x.m.label))) : []
  if (byNumber.length === 1 && mine.filter(m => digits(m.label) === digits(label) && !real.some(x => slug(x.m.label) === slug(m.label))).length === 1) return byNumber[0].i
  if (mine.length === real.length) { const at = mine.findIndex(m => m.id === own.id); if (at >= 0) return real[at].i }
  return -1
}
