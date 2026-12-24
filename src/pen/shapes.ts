import type { Stroke } from '../lib/types'
import type { ShapeKind } from './tools'

/*
 * Two helps for a tidy page: a stroke that was meant as a straight line becomes one, with the angle
 * snapped to horizontal, vertical or diagonal when it is close. And the lasso: what a loop surrounds.
 * All of it is plain arithmetic on the points, so it is easy to test.
 */

/** A stroke was meant as a straight line if it is long enough and every point lies near the way from its first to its last. */
export function straighten(s: Stroke, least = 80): Stroke | null {
  const p = s.p, n = p.length / 3
  if (n < 3) return null
  const x0 = p[0], y0 = p[1], x1 = p[p.length - 3], y1 = p[p.length - 2], dx = x1 - x0, dy = y1 - y0
  const len = Math.hypot(dx, dy)
  if (len < least) return null
  let worst = 0
  for (let i = 3; i < p.length - 3; i += 3) {
    const t = ((p[i] - x0) * dx + (p[i + 1] - y0) * dy) / (len * len), a = x0 + t * dx - p[i], b = y0 + t * dy - p[i + 1]
    worst = Math.max(worst, Math.hypot(a, b))
  }
  if (worst > 0.07 * len) return null
  // Joined-up writing also runs along a line, but the way of the pen is much longer. Steps of a few units, so that trembling does not count.
  let way = 0, at = 0
  for (let i = 3; i < p.length; i += 3) { const d = Math.hypot(p[i] - p[at], p[i + 1] - p[at + 1]); if (d >= 40 || i === p.length - 3) { way += d; at = i } }
  if (way > 1.06 * len) return null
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
  if (s.t === 'image') return inside((s.p[0] + s.p[3]) / 2, (s.p[1] + s.p[4]) / 2, ring)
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

/** Every point of a stroke scaled around a place, and its width with it. */
export function scaled(s: Stroke, f: number, cx: number, cy: number): Stroke {
  return { ...s, w: s.w * f, p: s.p.map((v, i) => (i % 3 === 2 ? v : Math.round(i % 3 ? cy + (v - cy) * f : cx + (v - cx) * f))) }
}

type XY = [number, number]
const flat = (pts: XY[]) => pts.flatMap(([x, y]) => [Math.round(x), Math.round(y), 50])
const ring = (cx: number, cy: number, rx: number, ry: number): XY[] => Array.from({ length: 65 }, (_, i) => [cx + rx * Math.cos((i * Math.PI) / 32), cy + ry * Math.sin((i * Math.PI) / 32)])
/** The two sides of an arrow head at `b`, drawn without lifting the pen. */
function head(a: XY, b: XY, size: number): XY[] {
  const t = Math.atan2(b[1] - a[1], b[0] - a[0]), side = (d: number): XY => [b[0] - size * Math.cos(t + d), b[1] - size * Math.sin(t + d)]
  return [b, side(0.45), b, side(-0.45), b]
}
/** The points of a shape that is pulled from one corner to the other. Empty if it is too small to be meant. */
export function shapePoints(kind: ShapeKind, x0: number, y0: number, x1: number, y1: number): number[] {
  const w = x1 - x0, h = y1 - y0, len = Math.hypot(w, h), tip = Math.min(140, Math.max(50, len * 0.18))
  if (len < 40) return []
  if (kind === 'line' || kind === 'arrow') {
    // Close to level, upright or diagonal means exactly that.
    const angle = Math.atan2(h, w), near = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4), t = Math.abs(angle - near) < 0.07 ? near : angle
    const a: XY = [x0, y0], b: XY = [x0 + len * Math.cos(t), y0 + len * Math.sin(t)]
    return flat(kind === 'line' ? [a, b] : [a, ...head(a, b, tip)])
  }
  if (kind === 'box') return flat([[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]])
  if (kind === 'ellipse') { const rx = Math.abs(w) / 2, ry = Math.abs(h) / 2, r = Math.max(rx, ry), round = Math.abs(rx - ry) < 0.08 * r; return flat(ring((x0 + x1) / 2, (y0 + y1) / 2, round ? r : rx, round ? r : ry)) }
  const [l, r, t, b] = [Math.min(x0, x1), Math.max(x0, x1), Math.min(y0, y1), Math.max(y0, y1)], o: XY = [l, b]
  return flat([...head(o, [l, t], tip), o, ...head(o, [r, b], tip)])
}

/** Corners of a closed loop: the points that a much simpler outline cannot do without. */
function corners(pts: XY[], eps: number): XY[] {
  const far = (a: XY, b: XY, list: XY[]): XY[] => {
    let worst = 0, at = -1
    const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy)
    list.forEach(([x, y], i) => { const d = l ? Math.abs((x - a[0]) * dy - (y - a[1]) * dx) / l : Math.hypot(x - a[0], y - a[1]); if (d > worst) { worst = d; at = i } })
    return worst > eps ? [...far(a, list[at], list.slice(0, at)), list[at], ...far(list[at], b, list.slice(at + 1))] : []
  }
  let half = 0, best = 0
  pts.forEach((p, i) => { const d = Math.hypot(p[0] - pts[0][0], p[1] - pts[0][1]); if (d > best) { best = d; half = i } })
  const all = [pts[0], ...far(pts[0], pts[half], pts.slice(1, half)), pts[half], ...far(pts[half], pts[0], pts.slice(half + 1))]
  // Where the pen began is often in the middle of a side.
  return all.filter((p, i) => {
    const a = all[(i + all.length - 1) % all.length], b = all[(i + 1) % all.length]
    let turn = Math.abs(Math.atan2(b[1] - p[1], b[0] - p[0]) - Math.atan2(p[1] - a[1], p[0] - a[0]))
    if (turn > Math.PI) turn = 2 * Math.PI - turn
    return turn > 0.5 && Math.hypot(p[0] - a[0], p[1] - a[1]) > eps
  })
}

/** What a stroke was meant to be when the pen is held still at its end: a line, circle, ellipse, rectangle, triangle or other shape with four corners. */
export function recognise(s: Stroke): Stroke | null {
  const pts: XY[] = []
  for (let i = 0; i < s.p.length; i += 3) pts.push([s.p[i], s.p[i + 1]])
  if (pts.length < 3) return null
  const [x0, y0, x1, y1] = box(s), diag = Math.hypot(x1 - x0, y1 - y0), a = pts[0], b = pts[pts.length - 1]
  if (Math.hypot(a[0] - b[0], a[1] - b[1]) > 0.25 * diag || s.t === 'marker') return straighten(s, 200)
  // Small loops are letters.
  if (diag < 500) return null
  const shape = (list: XY[]): Stroke => ({ ...s, n: s.n === 'dash' ? 'dash' : 'line', p: flat(list) })
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2, rx = Math.max(1, (x1 - x0) / 2), ry = Math.max(1, (y1 - y0) / 2)
  const off = pts.reduce((n, [x, y]) => n + Math.abs(Math.hypot((x - cx) / rx, (y - cy) / ry) - 1), 0) / pts.length
  const oval = () => { const r = (rx + ry) / 2, round = Math.abs(rx - ry) < 0.15 * Math.max(rx, ry); return shape(ring(cx, cy, round ? r : rx, round ? r : ry)) }
  if (off < 0.09) return oval()
  const c = corners(pts, 0.08 * diag)
  if (c.length === 4) {
    const level = c.every((p, i) => { const q = c[(i + 1) % 4], t = Math.abs(Math.atan2(q[1] - p[1], q[0] - p[0])) % (Math.PI / 2); return Math.min(t, Math.PI / 2 - t) < 0.26 })
    return shape(level ? [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]] : [...c, c[0]])
  }
  if (c.length === 3) return shape([...c, c[0]])
  return off < 0.16 ? oval() : null
}
