import type { CheckMark } from './types'

/*
 * What the check drew on the writing, as one red-pen line each: a circle around a line or a result, an
 * underline beneath one, a box around a block. The path is in the 0 to 1000 space of the page picture,
 * with a small wobble so it looks drawn by hand, not printed.
 */

const W = (n: number, seed: number) => n + Math.sin(seed * 12.9898) * 7
/** The line of one mark, in the picture space of the page. */
export function markPath(m: CheckMark): string {
  const [y0, x0, y1, x1] = m.box, w = x1 - x0, h = y1 - y0, s = m.image * 31 + Math.round(x0) + Math.round(y0)
  if (m.shape === 'underline') {
    const y = y1 - Math.min(24, h * 0.3)
    return `M${W(x0, s).toFixed(1)} ${W(y, s + 1).toFixed(1)} Q${(x0 + w * .3).toFixed(1)} ${(y + Math.max(6, h * .08)).toFixed(1)} ${(x0 + w * .55).toFixed(1)} ${(y - Math.max(4, h * .05)).toFixed(1)} T${W(x1, s + 2).toFixed(1)} ${W(y + Math.max(3, h * .04), s + 3).toFixed(1)}`
  }
  if (m.shape === 'circle') {
    const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = w / 2 + 14, ry = h / 2 + 14, at = (a: number) => [cx + Math.cos(a) * rx, cy + Math.sin(a) * ry] as const
    // A circle that does not quite close, the way a pen leaves it.
    const parts: string[] = []
    for (let i = 0; i <= 8; i++) {
      const a = -0.6 + (i / 8) * (2 * Math.PI - 0.9), [x, y] = at(a), [px, py] = at(a - (2 * Math.PI) / 8)
      parts.push(`${i ? 'Q' : 'M'}${((px + x) / 2 + Math.sin(i * 3 + s) * 9).toFixed(1)} ${((py + y) / 2 + Math.cos(i * 2 + s) * 9).toFixed(1)} ${x.toFixed(1)} ${y.toFixed(1)}`)
    }
    return parts.join(' ')
  }
  // A box with corners that miss each other a little.
  const c = 18
  return `M${W(x0 + c, s).toFixed(1)} ${W(y0, s + 1).toFixed(1)} L${W(x1 - c, s + 2).toFixed(1)} ${W(y0, s + 3).toFixed(1)} L${W(x1, s + 4).toFixed(1)} ${W(y0 + c, s + 5).toFixed(1)} L${W(x1, s + 6).toFixed(1)} ${W(y1 - c, s + 7).toFixed(1)} L${W(x1 - c, s + 8).toFixed(1)} ${W(y1, s + 9).toFixed(1)} L${W(x0 + c, s + 10).toFixed(1)} ${W(y1, s + 11).toFixed(1)} L${W(x0, s + 12).toFixed(1)} ${W(y1 - c, s + 13).toFixed(1)} L${W(x0, s + 14).toFixed(1)} ${W(y0 + c, s + 15).toFixed(1)} Z`
}
