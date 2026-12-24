import getStroke, { type StrokeOptions } from 'perfect-freehand'
import type { InkRec, Nib, Stroke } from '../lib/types'
import * as db from '../lib/db'
import { syncSoon } from '../lib/sync'
import { paintPicture } from './pictures'

export const newId = () => { const b = crypto.getRandomValues(new Uint8Array(9)); return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_') }

interface Shape { path: Path2D; x0: number; y0: number; x1: number; y1: number }
const shapes = new WeakMap<Stroke, Shape>()

/** These are drawn as a line of even width and not as a filled outline. */
const isLine = (s: Stroke) => s.t === 'pen' && (s.n === 'line' || s.n === 'dash')
const LOOKS: Partial<Record<Nib, (w: number) => StrokeOptions>> = {
  ball: w => ({ size: w * 0.85, thinning: 0.12 }),
  fountain: w => ({ size: w * 1.35, thinning: 0.8 }),
  brush: w => ({ size: w * 1.7, thinning: 0.85, start: { cap: true, taper: w * 1.5 }, end: { cap: true, taper: w * 4 } }),
  pencil: w => ({ size: w, thinning: 0.3 }),
}
/** A broad nib, held at 45 degrees: thin along its edge, wide across it. */
function slant(pts: [number, number, number][]): [number, number, number][] {
  return pts.map(([x, y, q], i) => {
    const a = pts[Math.max(0, i - 2)], b = pts[Math.min(pts.length - 1, i + 2)], dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy)
    return [x, y, 0.12 + 0.65 * (l ? Math.abs(dx + dy) / l / Math.SQRT2 : 0.5) + 0.23 * q]
  })
}
/** The grain of the pencil, one tile per colour. */
const grains = new Map<string, HTMLCanvasElement>()
function grain(ctx: CanvasRenderingContext2D, colour: string): CanvasPattern | string {
  let tile = grains.get(colour)
  if (!tile) {
    tile = document.createElement('canvas'); tile.width = tile.height = 128
    const g = tile.getContext('2d')!
    g.fillStyle = colour
    // Always the same grain, so that a stroke does not change when it is drawn again.
    let seed = 7
    for (let y = 0; y < 128; y++) for (let x = 0; x < 128; x++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; g.globalAlpha = 0.42 + 0.58 * ((seed >> 12) % 100) / 100; g.fillRect(x, y, 1, 1) }
    if (grains.size > 24) grains.clear()
    grains.set(colour, tile)
  }
  const p = ctx.createPattern(tile, 'repeat')
  if (p && typeof DOMMatrix !== 'undefined') p.setTransform(new DOMMatrix([0.6, 0, 0, 0.6, 0, 0]))
  return p ?? colour
}

/** Outline of a stroke in page units. */
export function outline(s: Stroke, simulate = false): Path2D {
  const pts: [number, number, number][] = []
  for (let i = 0; i < s.p.length; i += 3) pts.push([s.p[i] / 10, s.p[i + 1] / 10, s.p[i + 2] / 100])
  const path = new Path2D()
  if (s.t === 'image') { const [[x0, y0], [x1, y1]] = pts; path.moveTo(x0, y0); path.lineTo(x1, y0); path.lineTo(x1, y1); path.lineTo(x0, y1); path.closePath(); return path }
  if (isLine(s)) {
    if (pts.length === 1) path.arc(pts[0][0], pts[0][1], s.w / 4, 0, 7)
    else pts.forEach(([x, y], i) => { if (i) path.lineTo(x, y); else path.moveTo(x, y) })
    return path
  }
  if (s.t === 'marker') {
    if (pts.length === 1) { path.arc(pts[0][0], pts[0][1], s.w / 2, 0, 7); return path }
  }
  const look = s.t === 'marker' ? { size: s.w, thinning: 0 } : (s.n && LOOKS[s.n]?.(s.w)) || { size: s.w, thinning: 0.55 }
  const poly = getStroke(s.n === 'fountain' ? slant(pts) : pts, { smoothing: 0.5, streamline: 0.32, simulatePressure: simulate, last: true, start: { cap: true }, end: { cap: true }, ...look })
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
  if (s.t === 'image') return paintPicture(ctx, s)
  const colour = s.late && s.t === 'pen' ? LATE : s.c
  ctx.fillStyle = s.t === 'pen' && s.n === 'pencil' ? grain(ctx, colour) : colour
  if (isLine(s)) { ctx.strokeStyle = colour; layInk(ctx, s, path); return }
  if (s.t === 'marker') { ctx.globalAlpha = 0.38; ctx.globalCompositeOperation = 'multiply' }
  ctx.fill(path)
  if (s.t === 'marker') { ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over' }
}

/** Fills a stroke with whatever colour is set, or draws it if it is an even line. */
export function layInk(ctx: CanvasRenderingContext2D, s: Stroke, path = shapeOf(s).path) {
  if (!isLine(s)) return ctx.fill(path)
  ctx.lineWidth = s.w * 0.85; ctx.lineCap = 'round'; ctx.lineJoin = 'round'
  ctx.setLineDash(s.n === 'dash' ? [s.w * 3, s.w * 2.6] : [])
  ctx.stroke(path); ctx.setLineDash([])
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
  // Pictures are removed with the lasso, so that nobody rubs one away while correcting the writing on it.
  if (s.t === 'image') return null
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

/*
 * Saving. A stroke waits here until the database has confirmed it, and stays with the account it was written in.
 * Saving it twice does no harm: strokes are found by their id, and an erased id never comes back.
 */
interface Pending { account: string; key: string; courseId: string; add: Map<string, Stroke>; del: Set<string>;
  /** What is being written right now. */
  out: Set<Stroke | string>
  /** When the first change came that is not being written yet. 0: there is none. */
  since: number;
  /** Why the last try failed, and how many failed in a row. */
  problem?: unknown; tries: number }
const pending = new Map<string, Pending>()
const jobs = new Set<{ account: string; done: Promise<boolean> }>()
let timer = 0
let due = 0
let written = 0

const PAUSE = 250
/** Also while someone writes without a pause, nothing waits longer than this. */
const LONGEST = 1500
/** A database that takes longer than this counts as broken. */
const ANSWER = 10_000

function entry(account: string, key: string, courseId: string): Pending {
  const id = account + '\n' + key
  let p = pending.get(id)
  if (!p) pending.set(id, (p = { account, key, courseId, add: new Map(), del: new Set(), out: new Set(), since: 0, tries: 0 }))
  p.since ||= performance.now()
  return p
}
export function change(key: string, courseId: string, add: Stroke[], del: Stroke[]) {
  const p = entry(db.account(), key, courseId)
  for (const s of del) { p.add.delete(s.id); p.del.add(s.id) }
  for (const s of add) p.add.set(s.id, s)
  plan(Math.max(0, Math.min(PAUSE, p.since + LONGEST - performance.now())))
  if (leaving) keep()
  tell()
}
/** Sets the next save. A new try after a failure (`again`) never pushes back one that comes sooner. */
function plan(ms: number, again = false) {
  const at = performance.now() + ms
  if (again && timer && due <= at) return
  clearTimeout(timer); due = at
  timer = window.setTimeout(() => void flush(), ms)
}

/** Writes what is waiting on one page. It leaves the queue only after the database confirmed it. */
function write(p: Pending) {
  const add = [...p.add].filter(([, s]) => !p.out.has(s)), del = [...p.del].filter(id => !p.out.has(id))
  if (!add.length && !del.length) return
  p.since = 0
  for (const [, s] of add) p.out.add(s)
  for (const id of del) p.out.add(id)
  const job = { account: p.account, done: save(p, add, del) }
  jobs.add(job)
  void job.done.then(() => { jobs.delete(job); tell() })
}
async function save(p: Pending, add: [string, Stroke][], del: string[]): Promise<boolean> {
  let slow = 0
  try {
    await Promise.race([
      db.updateIn(p.account, 'ink', p.key, old => {
        const gone = new Set([...(old?.removed ?? []), ...del]), ids = new Set(add.map(([id]) => id))
        const strokes = (old?.strokes ?? []).filter(s => !gone.has(s.id) && !ids.has(s.id))
        return { ...old, id: p.key, courseId: p.courseId, strokes: [...strokes, ...add.filter(([id]) => !gone.has(id)).map(([, s]) => s)], removed: [...gone] } satisfies InkRec
      }),
      new Promise((_, no) => { slow = window.setTimeout(() => { db.forget(p.account); no(new DOMException('No answer', 'TimeoutError')) }, ANSWER) }),
    ])
    for (const [id, s] of add) if (p.add.get(id) === s) p.add.delete(id)
    for (const id of del) p.del.delete(id)
    if (!p.add.size && !p.del.size) pending.delete(p.account + '\n' + p.key)
    written++; p.tries = 0; p.problem = undefined
    if (journal || !pending.size) keep()
    if (p.account === db.account()) syncSoon()
    return true
  } catch (e) {
    p.since ||= performance.now()
    p.problem = e
    plan(Math.min(15_000, 1000 * 2 ** Math.min(9, p.tries++)), true)
    return false
  } finally {
    clearTimeout(slow)
    for (const [, s] of add) p.out.delete(s)
    for (const id of del) p.out.delete(id)
    if (p.problem) keep()
  }
}
/** Saves now. true: everything written in this account until now is in the database. If not, it stays in the queue and is tried again. */
export async function flush(): Promise<boolean> {
  clearTimeout(timer); timer = 0
  const account = db.account()
  for (const p of [...pending.values()]) write(p)
  tell()
  return (await Promise.all([...jobs].filter(j => j.account === account).map(j => j.done))).every(Boolean)
}
/** Waits until everything is saved, however often it takes. For steps that copy or close what was written. */
export async function settled() { while (!(await flush())) await new Promise(r => setTimeout(r, 1500)) }

/** Saved strokes of a page, plus those still waiting to be written. */
export async function load(key: string): Promise<Stroke[]> {
  for (;;) {
    const before = written, id = db.account() + '\n' + key
    const rec = await db.get('ink', key)
    // Something was saved while reading: it is no longer in the queue, but not in this copy either.
    if (written !== before) continue
    const p = pending.get(id)
    return [...(rec?.strokes ?? []).filter(s => !p?.del.has(s.id) && !p?.add.has(s.id)), ...(p ? p.add.values() : [])]
  }
}

// What the person sees -------------------------------------------------------

export interface Saving { state: 'saved' | 'saving' | 'failed'; note: string }
let shown: Saving = { state: 'saved', note: '' }
const subs = new Set<() => void>()
export const saving = () => shown
export const onSaving = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
function tell() {
  const bad = [...pending.values()].find(p => p.problem), state = !pending.size ? 'saved' : bad ? 'failed' : 'saving', note = bad ? db.why(bad.problem) : ''
  if (state === shown.state && note === shown.note) return
  if (typeof document !== 'undefined') (state === 'saved' ? removeEventListener : addEventListener)('beforeunload', ask)
  shown = { state, note }
  subs.forEach(f => f())
}

// The spare copy -------------------------------------------------------------

/*
 * The browser gives a page that closes no time to finish a write. So what is not confirmed yet is also put into
 * localStorage when the page is left or the database fails, and goes from there into the database at the next start.
 */
const SPARE = 'akademiq-unsaved:'
/** localStorage holds about 5 MB for the whole app. */
const ROOM = 1_500_000
const own = SPARE + newId()
let journal = false
let leaving = false

/** Copies the unsaved strokes, or removes the copy when there are none. true: every one of them is in it. */
function keep(): boolean {
  let room = ROOM, all = true
  const fits = (x: unknown) => { const n = JSON.stringify(x).length + 1; if (n > room) { all = false; return false } room -= n; return true }
  const pages = [...pending.values()].map(p => ({ account: p.account, key: p.key, courseId: p.courseId, del: [...p.del].filter(fits), add: [...p.add].map(([id, s]) => ({ ...s, id })).filter(fits) })).filter(p => p.add.length || p.del.length)
  try {
    if (pages.length) { localStorage.setItem(own, JSON.stringify({ v: 1, pages })); journal = true } else if (journal) { localStorage.removeItem(own); journal = false }
    return all
  } catch { return !pending.size }
}
/** Only if there is more than the spare copy can hold does the browser ask before it closes the page. */
const ask = (e: Event) => { if (pending.size && !keep()) e.preventDefault() }
/** Puts what an earlier start could not save back into the queue. */
export function restore() {
  let keys: string[] = []
  try { keys = Object.keys(localStorage).filter(k => k.startsWith(SPARE) && k !== own) } catch { return }
  const read: [string, string][] = []
  for (const k of keys) try {
    const text = localStorage.getItem(k)!, { v, pages } = JSON.parse(text)
    if (v !== 1) continue
    const good = (s: Stroke) => typeof s?.id === 'string' && Array.isArray(s.p) && s.p.length >= 3
    for (const x of pages) if (typeof x.account === 'string' && x.account && typeof x.key === 'string') {
      const p = entry(x.account, x.key, x.courseId)
      for (const id of x.del) { p.add.delete(id); p.del.add(id) }
      for (const s of x.add) if (good(s) && !p.del.has(s.id)) p.add.set(s.id, s)
    }
    read.push([k, text])
  } catch { /* not ours, or cut off: it stays where it is */ }
  if (!read.length) return
  // Another window can still be using its copy, so only what was read is replaced by the copy of this window.
  if (keep()) for (const [k, text] of read) if (localStorage.getItem(k) === text) localStorage.removeItem(k)
  plan(0); tell()
}
if (typeof document !== 'undefined') {
  const leave = () => { leaving = true; if (pending.size) keep(); void flush() }, back = () => { leaving = false; if (pending.size) void flush() }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') leave(); else back() })
  addEventListener('pagehide', leave)
  addEventListener('pageshow', back)
  restore()
}
