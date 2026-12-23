import type { CheckMark } from './types'

/*
 * What the check drew on the writing, as one red-pen line each: a circle around a line or a result, an
 * underline beneath one, a box around a block. The points are in the 0 to 1000 space of the page picture,
 * with a small wobble so it looks drawn by hand, not printed. The study page draws them straight onto the paper.
 */

const seedOf = (m: CheckMark) => m.image * 31 + Math.round(m.box[1]) + Math.round(m.box[0])
/** The line of one mark, point by point, in the picture space of the page. */
export function markLine(m: CheckMark): [number, number][] {
  const [y0, x0, y1, x1] = m.box, w = x1 - x0, h = y1 - y0, s = seedOf(m), W = (n: number, k: number) => n + Math.sin((s + k) * 12.9898) * 7
  if (m.shape === 'underline') {
    const y = y1 - Math.min(24, h * 0.3)
    return [[W(x0, s), W(y, s + 1)], [x0 + w * .3, y + Math.max(6, h * .08)], [x0 + w * .55, y - Math.max(4, h * .05)], [W(x1, s + 2), W(y + Math.max(3, h * .04), s + 3)]]
  }
  if (m.shape === 'circle') {
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = w / 2 + 14, ry = h / 2 + 14, out: [number, number][] = []
    // A circle that does not quite close, the way a pen leaves it.
    for (let i = 0; i <= 8; i++) { const a = -0.6 + (i / 8) * (2 * Math.PI - 0.9); out.push([W(cx + Math.cos(a) * rx, s + i * 3), W(cy + Math.sin(a) * ry, s + i * 3 + 1)]) }
    return out
  }
  // A box with corners that miss each other a little, and back to where it began.
  const c = 18
  return [[W(x0 + c, s + 1), W(y0, s)], [W(x1 - c, s + 2), W(y0, s + 3)], [W(x1, s + 4), W(y0 + c, s + 5)], [W(x1, s + 6), W(y1 - c, s + 7)], [W(x1 - c, s + 8), W(y1, s + 9)], [W(x0 + c, s + 10), W(y1, s + 11)], [W(x0, s + 12), W(y1 - c, s + 13)], [W(x0, s + 14), W(y0 + c, s + 15)], [W(x0 + c, s + 16), W(y0, s + 17)]]
}
/** The same line as a path for SVG. */
export function markPath(m: CheckMark): string {
  const L = markLine(m)
  let out = `M${L[0][0].toFixed(1)} ${L[0][1].toFixed(1)}`
  for (let i = 1; i < L.length; i++) out += ` Q${((L[i - 1][0] + L[i][0]) / 2).toFixed(1)} ${((L[i - 1][1] + L[i][1]) / 2).toFixed(1)} ${L[i][0].toFixed(1)} ${L[i][1].toFixed(1)}`
  return m.shape === 'box' ? out + ' Z' : out
}
