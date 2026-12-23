import type { Stroke } from '../lib/types'

/*
 * Two helps for a tidy page: a stroke that was meant as a straight line becomes one, with the angle
 * snapped to horizontal, vertical or diagonal when it is close. And the lasso: what a loop surrounds.
 * All of it is plain arithmetic on the points, so it is easy to test.
 */

/** A stroke was meant as a straight line if it is long enough and every point lies near the way from its first to its last. */
export function straighten(s: Stroke): Stroke | null {
  const p = s.p, n = p.length / 3
  if (n < 3) return null
  const x0 = p[0], y0 = p[1], x1 = p[p.length - 3], y1 = p[p.length - 2], dx = x1 - x0, dy = y1 - y0
  const len = Math.hypot(dx, dy)
  if (len < 80) return null
  let worst = 0
  for (let i = 3; i < p.length - 3; i += 3) {
    const t = ((p[i] - x0) * dx + (p[i + 1] - y0) * dy) / (len * len), a = x0 + t * dx - p[i], b = y0 + t * dy - p[i + 1]
    worst = Math.max(worst, Math.hypot(a, b))
  }
  if (worst > 0.07 * len) return null
  // Horizontal, vertical or diagonal, if the hand was close to one: axes and straight lines come out clean.
  const angle = Math.atan2(dy, dx), step = Math.PI / 4, near = Math.round(angle / step) * step
  let bx = x0, by = y0, ex = x1, ey = y1
  if (Math.abs(angle - near) < 0.18) { const c = (x0 + x1) / 2, d = (y0 + y1) / 2; bx = c - Math.cos(near) * (len / 2); by = d - Math.sin(near) * (len / 2); ex = c + Math.cos(near) * (len / 2); ey = d + Math.sin(near) * (len / 2) }
  const press = p[p.length - 1]
  return { ...s, p: [Math.round(bx), Math.round(by), press, Math.round(ex), Math.round(ey), press] }
}

/** Whether a point lies in a polygon, no matter which way it is wound. */
export function inside(px: number, py: number, ring: [number, number][]): boolean {
  let odd = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j]
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) odd = !odd
  }
  return odd
}

/** A stroke belongs to the lasso when most of its points lie inside the loop. */
export function lassoed(s: Stroke, ring: [number, number][]): boolean {
  if (ring.length < 3) return false
  let hold = 0, all = 0
  for (let i = 0; i < s.p.length; i += 3) { all++; if (inside(s.p[i], s.p[i + 1], ring)) hold++ }
  return all > 0 && hold * 3 >= all * 2
}

/** Every point of a stroke moved, in tenths of a page unit. */
export function moved(s: Stroke, dx: number, dy: number): Stroke {
  const p = new Array(s.p.length)
  for (let i = 0; i < s.p.length; i += 3) { p[i] = s.p[i] + dx; p[i + 1] = s.p[i + 1] + dy; p[i + 2] = s.p[i + 2] }
  return { ...s, p }
}

/** The box that a stroke fills, in tenths of a page unit. */
export function box(s: Stroke): [number, number, number, number] {
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9
  for (let i = 0; i < s.p.length; i += 3) { const x = s.p[i], y = s.p[i + 1]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
  return [x0, y0, x1, y1]
}

/** The box around many strokes, or null when there are none. */
export function boxOf(strokes: Stroke[]): [number, number, number, number] | null {
  if (!strokes.length) return null
  let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9
  for (const s of strokes) { const [a, b, c, d] = box(s); x0 = Math.min(x0, a); y0 = Math.min(y0, b); x1 = Math.max(x1, c); y1 = Math.max(y1, d) }
  return [x0, y0, x1, y1]
}
