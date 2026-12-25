import { box as boxOfStroke } from '../pen/shapes'
import type { Stroke } from './types'

/*
 * Finds the written lines of a page from its strokes, from top to bottom. The AI sees their numbers beside the writing
 * and answers with a number, so a mark always lands on real ink and never on a place that the AI guessed.
 */
export interface InkLine { /** Counting from 1, from the top. */ line: number; /** In 1000ths of the page picture: top, left, bottom, right. */ box: [number, number, number, number]; /** A picture or a drawing, not a line of writing. */ block?: boolean }
interface Region { w: number; h: number; y0?: number; y1?: number }
interface Ink { x0: number; y0: number; x1: number; y1: number }

const high = (b: Ink) => b.y1 - b.y0, wide = (b: Ink) => b.x1 - b.x0, mid = (b: Ink) => (b.y0 + b.y1) / 2
const around = (l: Ink[]): Ink => ({ x0: Math.min(...l.map(b => b.x0)), y0: Math.min(...l.map(b => b.y0)), x1: Math.max(...l.map(b => b.x1)), y1: Math.max(...l.map(b => b.y1)) })
const touch = (a: Ink, b: Ink) => a.x0 <= b.x1 && b.x0 <= a.x1 && a.y0 <= b.y1 && b.y0 <= a.y1
const share = (l: number[], q: number) => [...l].sort((a, b) => a - b)[Math.floor((l.length - 1) * q)]
/** How far a stroke is above or below a line. 0: beside it. */
const off = (b: Ink, l: Ink) => Math.max(0, b.y0 - l.y1, l.y0 - b.y1)

/** The strokes of each line of writing. `least`: writing is not smaller than this. */
function rows(ink: Ink[], least: number): { ink: Ink[]; block?: boolean }[] {
  if (!ink.length) return []
  const big = share(ink.map(high), 0.75), letters = ink.filter(b => high(b) > 0.35 * big), H = Math.max(least, letters.length ? share(letters.map(high), 0.5) : 0)

  // Axes, sketches and frames: something tall that is wide too, alone or together with the long lines that cross it.
  let blocks: Ink[][] = []
  for (const b of ink) if (high(b) > 3 * H) {
    const with_ = [b, ...ink.filter(o => o !== b && wide(o) > 3 * H && high(o) < 0.35 * H && o.x0 <= b.x1 && b.x0 <= o.x1 && o.y0 <= b.y1 && b.y0 <= o.y1)]
    if (wide(around(with_)) > 3 * H) blocks.push(with_)
  }
  for (let again = true; again;) {
    again = false
    for (let i = 0; i < blocks.length && !again; i++) for (let j = i + 1; j < blocks.length; j++) if (touch(around(blocks[i]), around(blocks[j]))) { blocks[i] = [...new Set([...blocks[i], ...blocks[j]])]; blocks.splice(j, 1); again = true; break }
  }
  // The names of the axes stand just outside.
  const frames = blocks.map(around), framed = (b: Ink) => frames.findIndex(f => mid(b) >= f.y0 - 0.8 * H && mid(b) <= f.y1 + 0.8 * H && (b.x0 + b.x1) / 2 >= f.x0 - 2 * H && (b.x0 + b.x1) / 2 <= f.x1 + 2 * H)
  blocks = blocks.map(() => [])
  const free = ink.filter(b => { const at = framed(b); if (at >= 0) blocks[at].push(b); return at < 0 })

  const tall = free.filter(b => high(b) > 3 * H), small = free.filter(b => high(b) <= 0.35 * H), body = free.filter(b => !tall.includes(b) && !small.includes(b))
  // Without a single letter there are only flat lines, or only tall ones: those are the lines then.
  const seed = body.length ? body : small.length ? small : tall
  // How much is written at each height. Its peaks are the lines, and the valleys between them part them. So long tails and
  // exponents that reach into the next line join nothing together, and the order of writing does not matter.
  const step = H / 8, from = Math.min(...seed.map(mid)) - H, n = Math.ceil((Math.max(...seed.map(mid)) + H - from) / step) + 1, sum = new Float64Array(n), s = 0.32 * H
  for (const b of seed) {
    const weight = Math.min(4, Math.max(0.5, wide(b) / H)), c = (mid(b) - from) / step
    for (let i = Math.max(0, Math.floor(c - 10)); i <= Math.min(n - 1, c + 10); i++) sum[i] += weight * Math.exp(-(((i - c) * step) ** 2) / (2 * s * s))
  }
  const peaks: number[] = []
  for (let i = 1; i < n - 1; i++) if (sum[i] > sum[i - 1] && sum[i] >= sum[i + 1]) peaks.push(i)
  const low = (a: number, b: number) => { let at = a; for (let i = a; i <= b; i++) if (sum[i] < sum[at]) at = i; return at }
  for (let i = 1; i < peaks.length;) {
    const a = peaks[i - 1], b = peaks[i]
    if ((b - a) * step < 0.85 * H || sum[low(a, b)] > 0.75 * Math.min(sum[a], sum[b])) { peaks.splice(sum[a] >= sum[b] ? i : i - 1, 1); i = Math.max(1, i - 1) } else i++
  }
  const cuts = peaks.slice(1).map((p, i) => from + low(peaks[i], p) * step)
  let lines: Ink[][] = peaks.map(() => [])
  for (const b of seed) lines[cuts.filter(c => mid(b) > c).length].push(b)
  lines = lines.filter(l => l.length)

  // A bar with something close above and close below it is a fraction, and a fraction is one line.
  for (const bar of small) if (wide(bar) > 0.8 * H) {
    const near = (up: boolean) => lines.findIndex(l => l.some(b => { const x = (b.x0 + b.x1) / 2, gap = up ? bar.y0 - b.y1 : b.y0 - bar.y1; return x > bar.x0 && x < bar.x1 && wide(b) < wide(bar) * 1.15 && gap > -0.4 * H && gap < 0.95 * Math.max(H, high(b)) && (up ? mid(b) < mid(bar) : mid(b) > mid(bar)) }))
    // An underlined result has the next line below it as well, but that one goes on beyond the stroke.
    const a = near(true), b = near(false), beyond = b >= 0 && lines[b].filter(o => off(o, bar) < 1.6 * H && o.x0 < bar.x1 + 1.5 * H && o.x1 > bar.x0 - 1.5 * H && (o.x0 > bar.x1 || o.x1 < bar.x0) && mid(o) > mid(bar) + 0.4 * H).length
    if (a >= 0 && b > a && !beyond) lines.splice(a, b - a + 1, [...lines.slice(a, b + 1).flat(), bar])
  }
  // Dots, minus signs and bars go to the line they are at. A stroke far from everything belongs to none.
  if (seed !== small) {
    const at = lines.map(around)
    for (const b of small) {
      let best = -1, far = 1.2 * H
      at.forEach((l, i) => { const d = off(b, l) + (off(b, l) ? 0 : Math.abs(mid(b) - mid(l)) * 0.01); if (d < far) { far = d; best = i } })
      if (best >= 0 && !lines[best].includes(b)) lines[best].push(b)
    }
  }
  // A tall bracket belongs to its line. One along several lines belongs to none, or it would stretch the box of one.
  if (seed !== tall) {
    const at = lines.map(around)
    for (const b of tall) { const over = at.flatMap((l, i) => (mid(l) >= b.y0 && mid(l) <= b.y1 ? [i] : [])); if (over.length === 1) lines[over[0]].push(b); else if (!over.length) lines.push([b]) }
  }
  return [...lines.map(ink => ({ ink })), ...blocks.filter(b => b.length).map(ink => ({ ink, block: true }))]
}

/** The written lines of a page, or of the part of it from y0 to y1, with the exact box around the ink of each. */
export function strokeLines(strokes: Stroke[], page: Region): InkLine[] {
  const ink = (t: Stroke['t']) => strokes.filter(s => s.t === t && s.p.length > 2).map((s): Ink => { const [x0, y0, x1, y1] = boxOfStroke(s); return { x0, y0, x1, y1 } })
  // A highlighter lies over lines that are there anyway. It only counts if nothing else is on the page.
  const pen = ink('pen'), pictures = ink('image'), found = [...rows(pen.length || pictures.length ? pen : ink('marker'), page.w * 0.12), ...pictures.map(b => ({ ink: [b], block: true }))]
  const top = (page.y0 ?? 0) * page.h * 10, tall = ((page.y1 ?? 1) - (page.y0 ?? 0)) * page.h * 10
  const part = (v: number, of: number) => Math.round(Math.min(1000, Math.max(0, (v / of) * 1000)) * 10) / 10
  return found.map(f => { const at = around(f.ink), block = 'block' in f && f.block; return { at, block, key: block ? at.y0 : mid(at) } })
    .sort((a, b) => a.key - b.key || a.at.x0 - b.at.x0)
    .map(({ at, block }, i) => ({ line: i + 1, box: [part(at.y0 - top, tall), part(at.x0, page.w * 10), part(at.y1 - top, tall), part(at.x1, page.w * 10)], ...(block ? { block: true } : {}) }))
}

/** Where the middle of each badge goes, so that none covers another: as near to its line as there is room. */
export function badgeSpots(at: number[], size: number, height: number): number[] {
  const step = Math.min(size, height / Math.max(1, at.length)), out: number[] = []
  at.forEach((y, i) => out.push(Math.max(y, step / 2, i ? out[i - 1] + step : 0)))
  for (let i = out.length - 1, most = height - step / 2; i >= 0; i--, most -= step) out[i] = Math.min(out[i], most)
  return out
}
