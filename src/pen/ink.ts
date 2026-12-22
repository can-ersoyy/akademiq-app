import getStroke from 'perfect-freehand'
import type { InkRec, Stroke } from '../lib/types'
import * as db from '../lib/db'
import { syncSoon } from '../lib/sync'

export const newId = () => { const b = crypto.getRandomValues(new Uint8Array(9)); return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_') }

interface Shape { path: Path2D; x0: number; y0: number; x1: number; y1: number }
const shapes = new WeakMap<Stroke, Shape>()

/** Outline of a stroke in page units. */
export function outline(s: Stroke, simulate = false): Path2D {
  const pts: [number, number, number][] = []
  for (let i = 0; i < s.p.length; i += 3) pts.push([s.p[i] / 10, s.p[i + 1] / 10, s.p[i + 2] / 100])
  const path = new Path2D()
  if (s.t === 'marker') {
    if (pts.length === 1) { path.arc(pts[0][0], pts[0][1], s.w / 2, 0, 7); return path }
  }
  const poly = getStroke(pts, { size: s.w, thinning: s.t === 'marker' ? 0 : 0.55, smoothing: 0.5, streamline: 0.32, simulatePressure: simulate, last: true, start: { cap: true }, end: { cap: true } })
  if (!poly.length) { path.arc(pts[0][0], pts[0][1], s.w / 3, 0, 7); return path }
  path.moveTo(poly[0][0], poly[0][1])
  for (let i = 1; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length]
    path.quadraticCurveTo(a[0], a[1], (a[0] + b[0]) / 2, (a[1] + b[1]) / 2)
  }
  path.closePath()
  return path
}
export function shapeOf(s: Stroke): Shape {
  let c = shapes.get(s)
  if (!c) {
    let x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9
    for (let i = 0; i < s.p.length; i += 3) { const x = s.p[i] / 10, y = s.p[i + 1] / 10; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
    c = { path: outline(s), x0: x0 - s.w, y0: y0 - s.w, x1: x1 + s.w, y1: y1 + s.w }
    shapes.set(s, c)
  }
  return c
}
/** Colour of everything written after the time of an exam was up. */
export const LATE = '#c2570c'
export function paintStroke(ctx: CanvasRenderingContext2D, s: Stroke, path = shapeOf(s).path) {
  ctx.fillStyle = s.late && s.t === 'pen' ? LATE : s.c
  if (s.t === 'marker') { ctx.globalAlpha = 0.38; ctx.globalCompositeOperation = 'multiply' }
  ctx.fill(path)
  if (s.t === 'marker') { ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over' }
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy
  const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0
  return Math.hypot(px - ax - t * dx, py - ay - t * dy)
}
function segsCross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number) {
  const o = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => Math.sign((qx - px) * (ry - py) - (qy - py) * (rx - px))
  return o(ax, ay, bx, by, cx, cy) !== o(ax, ay, bx, by, dx, dy) && o(cx, cy, dx, dy, ax, ay) !== o(cx, cy, dx, dy, bx, by)
}

/**
 * What an eraser of radius r leaves of a stroke when it moves from a to b, in page units.
 * null: it missed. Otherwise the remaining pieces, none if everything went.
 */
export function eraseFrom(s: Stroke, ax: number, ay: number, bx: number, by: number, r: number, whole: boolean): Stroke[] | null {
  const c = shapeOf(s)
  if (Math.max(ax, bx) + r < c.x0 || Math.min(ax, bx) - r > c.x1 || Math.max(ay, by) + r < c.y0 || Math.min(ay, by) - r > c.y1) return null
  const reach = r + s.w * 0.3
  const n = s.p.length / 3
  const X = (i: number) => s.p[i * 3] / 10, Y = (i: number) => s.p[i * 3 + 1] / 10
  const hit: boolean[] = []
  let any = false
  for (let i = 0; i < n; i++) { hit[i] = segDist(X(i), Y(i), ax, ay, bx, by) < reach; any ||= hit[i] }
  const cut: boolean[] = []
  for (let i = 0; i < n - 1; i++) {
    cut[i] = !hit[i] && !hit[i + 1] && (segsCross(ax, ay, bx, by, X(i), Y(i), X(i + 1), Y(i + 1)) || segDist(ax, ay, X(i), Y(i), X(i + 1), Y(i + 1)) < reach || segDist(bx, by, X(i), Y(i), X(i + 1), Y(i + 1)) < reach)
    any ||= cut[i]
  }
  if (!any) return null
  if (whole) return []
  const out: Stroke[] = []
  let run: number[] = []
  const end = () => { if (run.length >= 6) out.push({ ...s, id: newId(), p: run }); run = [] }
  for (let i = 0; i < n; i++) {
    if (hit[i]) { end(); continue }
    run.push(s.p[i * 3], s.p[i * 3 + 1], s.p[i * 3 + 2])
    if (cut[i]) end()
  }
  end()
  return out
}

/** Fills wide gaps between points, so that the eraser can cut a fast stroke anywhere. */
export function densify(p: number[], step = 60): number[] {
  const out: number[] = p.slice(0, 3)
  for (let i = 3; i < p.length; i += 3) {
    const [x0, y0, q0] = [p[i - 3], p[i - 2], p[i - 1]], [x1, y1, q1] = [p[i], p[i + 1], p[i + 2]]
    const n = Math.ceil(Math.hypot(x1 - x0, y1 - y0) / step)
    for (let k = 1; k <= n; k++) out.push(Math.round(x0 + ((x1 - x0) * k) / n), Math.round(y0 + ((y1 - y0) * k) / n), Math.round(q0 + ((q1 - q0) * k) / n))
  }
  return out
}

interface Pending { courseId: string; add: Map<string, Stroke>; del: Set<string> }
const pending = new Map<string, Pending>()
let timer = 0

export function change(key: string, courseId: string, add: Stroke[], del: Stroke[]) {
  let p = pending.get(key)
  if (!p) pending.set(key, (p = { courseId, add: new Map(), del: new Set() }))
  for (const s of del) { p.add.delete(s.id); p.del.add(s.id) }
  for (const s of add) p.add.set(s.id, s)
  clearTimeout(timer)
  timer = window.setTimeout(() => void flush(), 250)
}
export async function flush() {
  clearTimeout(timer)
  const work = [...pending]
  pending.clear()
  await Promise.all(work.map(([id, p]) => db.update('ink', id, old => {
    const gone = new Set([...(old?.removed ?? []), ...p.del])
    const strokes = (old?.strokes ?? []).filter(s => !gone.has(s.id) && !p.add.has(s.id))
    return { id, courseId: p.courseId, strokes: [...strokes, ...p.add.values()], removed: [...gone] } satisfies InkRec
  })))
  if (work.length) syncSoon()
}
/** Saved strokes of a page, plus those still waiting to be written. */
export async function load(key: string): Promise<Stroke[]> {
  const rec = await db.get('ink', key)
  const p = pending.get(key)
  return [...(rec?.strokes ?? []).filter(s => !p?.del.has(s.id) && !p?.add.has(s.id)), ...(p ? p.add.values() : [])]
}
if (typeof document !== 'undefined') {
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') void flush() })
  addEventListener('pagehide', () => void flush())
}
