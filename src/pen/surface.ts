import type { RenderTask } from 'pdfjs-dist'
import type { CheckMark, Nib, Stroke } from '../lib/types'
import { fault, onChange, why } from '../lib/db'
import { pdfOf } from '../lib/pdf'
import { change, densify, eraseFrom, layInk, load, newId, outline, paintStroke, shapeOf } from './ink'
import { FAR, isResting, PALM, tooWide, TRAVEL, underHand } from './palm'
import { PressWatch } from './press'
import { onTools, tools } from './tools'
import { box, boxOf, lassoed, moved, recognise, scaled, shapePoints, straighten } from './shapes'
import { penMarks, plainNote, type Area, type PenMark } from '../lib/marks'
import { badgeSpots, type InkLine } from '../lib/lines'
import { onPicture, picturesReady } from './pictures'

export interface PageSpec {
  /** Ink record this page writes to. */
  key: string
  w: number
  h: number
  /** Visible part, as fractions of the height. */
  y0?: number
  y1?: number
  pdf?: { sha: string; page: number }
  gap?: number
}
interface Page extends PageSpec { top: number; s: number; vh: number; cut: number; strokes: Stroke[]; low?: HTMLCanvasElement; lowBusy?: boolean }
interface Op { page: string; add: Stroke[]; del: Stroke[];
  /** Goes on where the one before ended, because the pen crossed the edge of a page: both are undone together. */
  joined?: boolean }
interface Sharp { canvas: HTMLCanvasElement; page: Page; x: number; y: number; w: number; h: number }

/** Every page is laid out this wide; the view maps these units to screen pixels. */
const WIDE = 1000
const GAP = 14
/** Until this long after the first finger, a second one (or the pen) means that the first did not want to write. */
const SLIP = 700
/** How long the pen has to be gone before two touches count as fingers and not as a resting palm. */
const REST = 450
/** How long the pen has to be held still to get a clean shape, and how far it may tremble. */
const HOLD = 550, STILL = 5
/** Lines this long, in tenths of a page unit, become straight by themselves. Shorter ones can be letters. */
const LONG = 700
const widest = (e: PointerEvent) => Math.max(e.width || 0, e.height || 0)

export class Surface {
  private base = document.createElement('canvas')
  private live = document.createElement('canvas')
  private bctx: CanvasRenderingContext2D
  private lctx: CanvasRenderingContext2D
  private pages: Page[] = []
  private total = 0
  private view = { x: 0, y: 0, k: 1 }
  private size = { w: 0, h: 0 }
  private dpr = 1
  private sharp: Sharp[] = []
  private tasks: RenderTask[] = []
  private undoStack: Op[] = []
  private redoStack: Op[] = []
  private frame = 0
  private settle = 0
  private glide = 0
  private seq = 0
  private retry = 0
  private fitted = false
  private dead = false
  private off: (() => void)[] = []

  /** Only for looking at: a pen moves the page instead of writing. */
  locked = false
  /** Marks new strokes as written after the time was up. */
  late = false

  private penDown = false
  private penAt = 0
  private sawPen = false
  private touches = new Map<number, { x: number; y: number; t: number; vx: number; vy: number; doubt: boolean; /** Where and when it landed, and whether it has set off. */ sx: number; sy: number; born: number; moving: boolean }>()
  /** Where the pen was last, on the screen. */
  private penXY: { x: number; y: number } | null = null
  /** Fingers that came down together and did not move: a tap. */
  private tap = { at: 0, n: 0, still: false }
  private hold = 0
  private pinch: { d: number; cx: number; cy: number } | null = null
  /** `x` and `y`: where the pen was last, on the screen. `away`: it is outside of every page right now. */
  private stroke: { id: number; type: string; page: Page; s: Stroke; mouse: boolean; watch: PressWatch | null; x: number; y: number; from: number; away: boolean; joined: boolean;
    /** Where a shape was begun. */ start?: { x: number; y: number }; /** It became a clean shape and waits for the pen to be lifted. */ done?: boolean; /** Where the pen came to rest. */ rest: { x: number; y: number } } | null = null
  private eraser: { id: number; type: string; page: Page; x: number; y: number; op: Op; fresh: Set<Stroke>; sx: number; sy: number; from: number } | null = null
  private drag: { id: number; type: string; x: number; y: number } | null = null
  /** The lasso: the loop being drawn, the strokes it caught, and the moving of them. */
  private lasso: { id: number; type: string; page: Page; ring: [number, number][] } | null = null
  private sel: { page: Page; strokes: Stroke[] } | null = null
  private dragSel: { id: number; type: string; page: Page; origin: Stroke[]; from: { x: number; y: number }; dx: number; dy: number; /** Pulled at its corner: how much larger it gets, and the box it had. */ grow?: { f: number; box: [number, number, number, number] } } | null = null
  /** The marks of the newest check, drawn on the paper itself. Each mark names its page and crop, and is placed when drawn. */
  private overlay: { key: string; band?: [number, number]; mark: CheckMark }[] = []
  /** Where the notes of a page found room. They stay there while the student goes on writing. */
  private notes = new WeakMap<Page, PenMark[]>()

  constructor(private host: HTMLElement, private courseId: string, private cb: { history?: (undo: boolean, redo: boolean) => void; wrote?: (pageKey: string) => void; focus?: () => void; zoom?: (percent: number) => void; selection?: (n: number) => void } = {}) {
    host.classList.add('surface')
    for (const c of [this.base, this.live]) { c.className = 'surface-layer'; host.append(c) }
    this.bctx = this.base.getContext('2d')!
    // Never "desynchronized" here: Chrome on Android may then show this see-through layer as solid black.
    this.lctx = this.live.getContext('2d')!
    // The graphics memory can be taken away, for example in the background. Draw everything again after that.
    for (const c of [this.base, this.live]) {
      const again = () => { this.sharp = []; for (const p of this.pages) p.low = undefined; this.clearLive(); this.changed(true) }
      c.addEventListener('contextrestored', again); this.off.push(() => c.removeEventListener('contextrestored', again))
    }
    const shown = () => { if (document.visibilityState === 'visible') this.changed() }
    document.addEventListener('visibilitychange', shown); this.off.push(() => document.removeEventListener('visibilitychange', shown))
    // The page is about to close or goes into the background: what is half written counts as written.
    const leave = (e: Event) => { if (e.type === 'pagehide' || document.visibilityState === 'hidden') { this.finishStroke(); this.finishErase() } }
    for (const [on, n] of [[document, 'visibilitychange'], [window, 'pagehide']] as const) { on.addEventListener(n, leave); this.off.push(() => on.removeEventListener(n, leave)) }
    const on = (n: string, f: (e: any) => void, o?: AddEventListenerOptions) => { host.addEventListener(n, f, o); this.off.push(() => host.removeEventListener(n, f, o)) }
    on('pointerdown', this.down); on('pointermove', this.move); on('pointerup', this.up); on('pointercancel', this.cancel); on('lostpointercapture', this.lost)
    on('pointerleave', () => { if (!this.stroke && !this.eraser && !this.sel && !this.lasso) this.clearLive() })
    on('wheel', this.wheel, { passive: false })
    on('contextmenu', e => e.preventDefault())
    // Some Android versions scroll or select on touchstart despite touch-action.
    on('touchstart', e => e.preventDefault(), { passive: false })
    const ro = new ResizeObserver(() => this.resize())
    ro.observe(host)
    this.off.push(() => ro.disconnect(), onPicture(() => this.redraw()), onTools(() => { if (tools().tool !== 'lasso' && (this.sel || this.lasso || this.dragSel)) { this.lasso = null; this.dragSel = null; this.sel = null; this.tellSel(); this.clearLive() } this.redraw() }), onChange((kind, id) => { if (kind === 'ink') void this.reload(id) }))
    this.resize()
  }

  destroy() {
    this.dead = true
    clearTimeout(this.hold)
    this.finishStroke(); this.finishErase()
    clearTimeout(this.retry); fault(this, null)
    this.off.forEach(f => f())
    this.tasks.forEach(t => t.cancel())
    cancelAnimationFrame(this.frame); cancelAnimationFrame(this.glide); clearTimeout(this.settle)
    this.base.remove(); this.live.remove()
  }

  setPages(specs: PageSpec[], keepView = false) {
    const old = new Map(this.pages.map(p => [`${p.key}|${p.y0}|${p.y1}`, p]))
    let top = 0
    this.pages = specs.map(p => {
      const s = WIDE / p.w, y0 = p.y0 ?? 0, y1 = p.y1 ?? 1
      const was = old.get(`${p.key}|${p.y0}|${p.y1}`)
      const page: Page = { ...p, s, cut: y0 * p.h, vh: (y1 - y0) * p.h * s, top, strokes: was?.strokes ?? [], low: was?.low }
      top += page.vh + (p.gap ?? GAP)
      return page
    })
    this.total = Math.max(0, top - GAP)
    // A pen that is down stays with its page, also when the pages around it change.
    const same = (p: Page) => this.pages.find(x => x.key === p.key && x.y0 === p.y0 && x.y1 === p.y1)
    if (this.stroke) { const p = same(this.stroke.page); if (p) this.stroke.page = p; else this.finishStroke() }
    if (this.eraser) { const p = same(this.eraser.page); if (p) this.eraser.page = p; else this.finishErase() }
    this.sharp = []
    // A selection also stays with its page: writing on the last page adds a new one behind it.
    this.lasso = null; this.dragSel = null; if (this.sel) { const p = keepView && same(this.sel.page); if (p) this.sel.page = p; else { this.sel = null; this.tellSel() } }
    if (!this.stroke && !this.eraser) this.clearLive()
    if (!keepView) { this.undoStack = []; this.redoStack = []; this.report(); this.fitted = false; this.fit() }
    for (const k of new Set(this.pages.map(p => p.key))) void this.reload(k)
    this.changed()
  }

  fit() {
    if (!this.size.w || !this.pages.length) return
    this.fitted = true
    this.view = { k: Math.max(0.1, (this.size.w - 24) / WIDE), x: 12, y: 12 }
    this.clamp(); this.changed()
  }
  zoomBy(f: number) { this.zoomAt(this.size.w / 2, this.size.h / 2, f); this.changed() }
  showPage(i: number) { const p = this.pages[i]; if (p) { this.view.y = 12 - p.top * this.view.k; this.clamp(); this.changed() } }

  undo() { this.step(this.undoStack, this.redoStack, true) }
  redo() { this.step(this.redoStack, this.undoStack, false) }
  private step(from: Op[], to: Op[], back: boolean): void {
    const op = from.pop()
    if (!op) return
    // What the lasso holds may be gone or replaced now. Moving it would bring it back a second time.
    if (this.sel || this.lasso || this.dragSel) { this.lasso = null; this.dragSel = null; this.sel = null; this.tellSel(); this.clearLive() }
    if (back ? op.joined : from.at(-1)?.joined) { this.turn(op, to, back); return this.step(from, to, back) }
    this.turn(op, to, back)
    this.report(); this.redraw()
  }
  private turn(op: Op, to: Op[], back: boolean) {
    const [add, del] = back ? [op.del, op.add] : [op.add, op.del]
    // Removal is final when devices sync, so a stroke that returns gets a new id.
    const gone = del.map(s => ({ ...s }))
    for (const s of add) s.id = newId()
    this.apply(op.page, add, gone)
    to.push(op)
  }
  private apply(key: string, add: Stroke[], del: Stroke[]) {
    const ids = new Set(del.map(s => s.id))
    for (const p of this.pages) if (p.key === key) p.strokes = [...p.strokes.filter(s => !ids.has(s.id)), ...add]
    change(key, this.courseId, add, del)
    this.cb.wrote?.(key)
  }
  private commit(op: Op, applied = false) {
    if (!op.add.length && !op.del.length) return
    if (applied) { change(op.page, this.courseId, op.add, op.del); this.cb.wrote?.(op.page) } else this.apply(op.page, op.add, op.del)
    this.undoStack.push(op)
    if (this.undoStack.length > 200) this.undoStack.shift()
    this.redoStack = []
    this.report()
  }
  private report() { this.cb.history?.(this.undoStack.length > 0, this.redoStack.length > 0) }

  private async reload(key: string) {
    const mine = this.pages.filter(p => p.key === key)
    if (!mine.length) return
    let strokes: Stroke[]
    try { strokes = await load(key) } catch (e) {
      // Without this, old writing would be missing on the page and nobody would know why.
      if (this.dead) return
      fault(this, why(e)); clearTimeout(this.retry)
      this.retry = window.setTimeout(() => { for (const k of new Set(this.pages.map(p => p.key))) void this.reload(k) }, 2000)
      return
    }
    if (this.dead) return
    fault(this, null)
    if (this.eraser?.page.key === key) return
    for (const p of this.pages) if (p.key === key) {
      const have = new Map(p.strokes.map(s => [s.id, s]))
      p.strokes = strokes.map(s => have.get(s.id) ?? s)
    }
    this.redraw()
  }

  // View -----------------------------------------------------------------

  private resize() {
    const w = this.host.clientWidth, h = this.host.clientHeight
    if (!w || !h) return
    const first = !this.size.w
    const ratio = first ? 1 : w / this.size.w
    this.dpr = Math.min(window.devicePixelRatio || 1, 2.5)
    this.size = { w, h }
    for (const c of [this.base, this.live]) { c.width = Math.round(w * this.dpr); c.height = Math.round(h * this.dpr) }
    if (!this.fitted) this.fit()
    else { this.view.k *= ratio; this.view.x *= ratio; this.view.y *= ratio; this.clamp() }
    this.changed(true)
  }
  private clamp() {
    const v = this.view, { w, h } = this.size
    const cw = WIDE * v.k, ch = this.total * v.k
    v.x = cw < w ? (w - cw) / 2 : Math.min(40, Math.max(w - cw - 40, v.x))
    v.y = ch < h - 24 ? 12 : Math.min(12, Math.max(h - ch - h * 0.35, v.y))
  }
  private zoomAt(x: number, y: number, f: number) {
    const v = this.view, fit = this.size.w / WIDE
    const k = Math.min(fit * 8, Math.max(fit * 0.35, v.k * f))
    v.x = x - ((x - v.x) * k) / v.k; v.y = y - ((y - v.y) * k) / v.k; v.k = k
    this.clamp()
  }
  /** The view moved: draw now with what is there, and sharpen once it rests. */
  private changed(now = false) {
    if (now) this.draw(); else this.redraw()
    this.cb.zoom?.(Math.round((this.view.k * WIDE * 100) / Math.max(1, this.size.w - 24)))
    clearTimeout(this.settle)
    this.settle = window.setTimeout(() => void this.sharpen(), 110)
  }
  private redraw() { if (!this.frame && !this.dead) this.frame = requestAnimationFrame(() => { this.frame = 0; this.draw() }) }
  private visible() {
    const v = this.view
    return this.pages.filter(p => v.y + (p.top + p.vh) * v.k > 0 && v.y + p.top * v.k < this.size.h)
  }

  private draw() {
    const c = this.bctx, v = this.view, d = this.dpr
    c.setTransform(1, 0, 0, 1, 0, 0)
    c.clearRect(0, 0, this.base.width, this.base.height)
    for (const p of this.visible()) {
      const k = v.k * p.s * d
      c.save()
      c.setTransform(v.k * d, 0, 0, v.k * d, v.x * d, (v.y + p.top * v.k) * d)
      c.beginPath(); c.rect(0, 0, WIDE, p.vh); c.fillStyle = '#fff'; c.fill(); c.clip()
      if (p.pdf) {
        c.imageSmoothingQuality = 'high'
        if (p.low) c.drawImage(p.low, 0, 0, WIDE, p.vh); else void this.lowRes(p)
        for (const s of this.sharp) if (s.page === p) c.drawImage(s.canvas, s.x, s.y, s.w, s.h)
      } else this.paper(c, p)
      c.setTransform(k, 0, 0, k, v.x * d, (v.y + (p.top - p.cut * p.s) * v.k) * d)
      const y0 = -(v.y + (p.top - p.cut * p.s) * v.k) / (v.k * p.s), y1 = y0 + this.size.h / (v.k * p.s)
      const x0 = -v.x / (v.k * p.s), x1 = x0 + this.size.w / (v.k * p.s)
      // Pictures lie under the writing, whenever they were added.
      for (const under of [true, false]) for (const s of p.strokes) { if ((s.t === 'image') !== under) continue; const b = shapeOf(s); if (b.y1 > y0 && b.y0 < y1 && b.x1 > x0 && b.x0 < x1) paintStroke(c, s, b.path) }
      this.drawNotes(c, p)
      c.restore()
    }
    // The highlight of the selection is on the other layer and has to move with the view.
    if (this.sel && !this.dragSel && !this.lasso && !this.stroke && !this.eraser) { this.clearLive(); this.drawSel() }
  }
  /** The marks of the check, over the writing: a stroke at the line, and the note in the hand of a tutor. */
  private drawNotes(c: CanvasRenderingContext2D, p: Page) {
    const top = p.y0 ?? 0, end = p.y1 ?? 1, u = p.w / 1000, font = (size: number) => `600 ${size}px Hand, cursive`
    let notes = this.notes.get(p)
    if (!notes) {
      const mine = this.overlay.filter(o => o.key === p.key && (!o.band || (Math.abs(o.band[0] - top) < 1e-6 && Math.abs(o.band[1] - end) < 1e-6))).map(o => o.mark)
      if (!mine.length) return
      const h = (end - top) * p.h, ink = p.strokes.filter(s => s.t !== 'marker').map((s): Area => { const b = box(s); return [b[0] / 10, b[1] / 10 - top * p.h, b[2] / 10, b[3] / 10 - top * p.h] }).filter(b => b[3] > 0 && b[1] < h)
      c.save()
      notes = penMarks(mine, { w: p.w, h }, ink, (t, size) => { c.font = font(size); return c.measureText(t).width })
      c.restore()
      // Before the writing is loaded there is nothing to keep clear of.
      if (p.strokes.length) this.notes.set(p, notes)
    }
    c.save(); c.translate(0, top * p.h); c.lineCap = 'round'; c.lineJoin = 'round'; c.textBaseline = 'middle'
    const line = (l: [number, number][], width: number) => {
      c.lineWidth = width; c.beginPath(); c.moveTo(...l[0])
      for (let i = 1; i < l.length - 1; i++) c.quadraticCurveTo(...l[i], (l[i][0] + l[i + 1][0]) / 2, (l[i][1] + l[i + 1][1]) / 2)
      c.lineTo(...l[l.length - 1]); c.stroke()
    }
    for (const m of notes) {
      c.strokeStyle = c.fillStyle = m.kind === 'good' ? '#23803f' : '#d0301f'
      m.lines.forEach((l, i) => line(l, (i ? 1.6 : 3.2) * u))
    }
    // All text comes after all strokes, with a border of paper around it, so it can be read over ruled lines too.
    for (const { note: n, kind } of notes) if (n) {
      c.font = font(n.size); c.fillStyle = kind === 'good' ? '#23803f' : '#d0301f'
      const row = (i: number) => n.box[1] + 2 * u + (i + 0.5) * n.lead
      c.strokeStyle = '#fff'; for (const l of n.sign) line(l, 9 * u)
      c.lineWidth = 7 * u; n.rows.forEach((t, i) => c.strokeText(t, n.x, row(i)))
      n.rows.forEach((t, i) => c.fillText(t, n.x, row(i)))
      c.strokeStyle = c.fillStyle; for (const l of n.sign) line(l, 3.2 * u)
    }
    c.restore()
  }
  private paper(c: CanvasRenderingContext2D, p: Page) {
    const kind = tools().paper
    if (kind === 'blank') return
    const step = (kind === 'lines' ? 45 : 25) * p.s
    if (kind === 'dots') {
      // Round ends on dashes without length are dots, so a whole row is one line.
      c.strokeStyle = '#a9bcd3'; c.lineWidth = Math.max(2, 1.4 / this.view.k); c.lineCap = 'round'; c.setLineDash([0, step]); c.beginPath()
      for (let y = step; y < p.vh; y += step) { c.moveTo(step, y); c.lineTo(WIDE - 1, y) }
      c.stroke(); c.setLineDash([]); c.lineCap = 'butt'
      return
    }
    c.strokeStyle = '#cfdcec'
    c.lineWidth = Math.max(0.8, 0.8 / this.view.k)
    c.beginPath()
    for (let y = step; y < p.vh; y += step) { c.moveTo(0, y); c.lineTo(WIDE, y) }
    if (kind === 'grid') for (let x = step; x < WIDE; x += step) { c.moveTo(x, 0); c.lineTo(x, p.vh) }
    c.stroke()
  }

  private async lowRes(p: Page) {
    if (p.lowBusy || !p.pdf) return
    p.lowBusy = true
    try {
      const page = await (await pdfOf(p.pdf.sha)).getPage(p.pdf.page)
      const scale = 900 / p.w
      const cv = document.createElement('canvas')
      cv.width = 900; cv.height = Math.max(1, Math.round((p.vh / p.s) * scale))
      await page.render({ canvas: cv, viewport: page.getViewport({ scale, offsetY: -p.cut * scale }) }).promise
      p.low = cv
      const far = this.pages.filter(x => x.low && !this.visible().includes(x))
      if (far.length > 14) far.slice(0, far.length - 14).forEach(x => { x.low = undefined })
      if (!this.dead) this.redraw()
    } catch (e) { if (!this.dead) this.host.dispatchEvent(new CustomEvent('surface-error', { detail: e })) } finally { p.lowBusy = false }
  }
  private async sharpen() {
    const seq = ++this.seq
    this.tasks.forEach(t => t.cancel()); this.tasks = []
    const v = { ...this.view }, d = this.dpr, next: Sharp[] = []
    for (const p of this.visible()) {
      if (!p.pdf) continue
      const x = Math.max(0, -v.x / v.k), y = Math.max(0, -v.y / v.k - p.top)
      const w = Math.min(WIDE, (this.size.w - v.x) / v.k) - x, h = Math.min(p.vh, (this.size.h - v.y) / v.k - p.top) - y
      if (w <= 0 || h <= 0) continue
      try {
        const page = await (await pdfOf(p.pdf.sha)).getPage(p.pdf.page)
        if (seq !== this.seq || this.dead) return
        const px = v.k * d, scale = p.s * px
        const cv = document.createElement('canvas')
        cv.width = Math.ceil(w * px); cv.height = Math.ceil(h * px)
        const task = page.render({ canvas: cv, viewport: page.getViewport({ scale, offsetX: -x * px, offsetY: -(p.cut * scale) - y * px }) })
        this.tasks.push(task)
        await task.promise
        if (seq !== this.seq) return
        next.push({ canvas: cv, page: p, x, y, w: cv.width / px, h: cv.height / px })
      } catch { return }
    }
    if (seq === this.seq && !this.dead) { this.sharp = next; this.redraw() }
  }

  // Input ----------------------------------------------------------------

  private at(e: PointerEvent) { const r = this.host.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
  private pageAt(x: number, y: number): Page | null {
    const wx = (x - this.view.x) / this.view.k, wy = (y - this.view.y) / this.view.k
    if (wx < 0 || wx > WIDE) return null
    return this.pages.find(p => wy >= p.top && wy <= p.top + p.vh) ?? null
  }
  /** The page that is closest to a place beside the pages. */
  private pageNear(y: number): Page | null {
    const wy = (y - this.view.y) / this.view.k, far = (p: Page) => Math.max(p.top - wy, wy - p.top - p.vh, 0)
    return this.pages.reduce<Page | null>((a, p) => (a && far(a) <= far(p) ? a : p), null)
  }
  private toPage(p: Page, x: number, y: number, free = false) {
    const f = this.view.k * p.s
    if (free) return { x: (x - this.view.x) / f, y: (y - this.view.y - p.top * this.view.k) / f + p.cut }
    return { x: Math.min(p.w, Math.max(0, (x - this.view.x) / f)), y: Math.min(p.cut + p.vh / p.s, Math.max(p.cut, (y - this.view.y - p.top * this.view.k) / f + p.cut)) }
  }

  private down = (e: PointerEvent) => {
    this.cb.focus?.()
    cancelAnimationFrame(this.glide)
    const { x, y } = this.at(e), now = performance.now(), touch = e.pointerType === 'touch'
    if (this.locked && !touch) { this.capture(e); this.drag = { id: e.pointerId, type: e.pointerType, x, y }; return }
    if (e.pointerType === 'pen') this.penXY = { x, y }
    // Writing with a finger: a second finger means moving the page, not a line. A large contact is a palm and changes nothing.
    const held = [this.stroke, this.eraser, this.drag].find(h => h?.type === 'touch')
    if (touch && held && held.id !== e.pointerId) { if (widest(e) <= PALM) this.twoFingers(e, x, y, now); return }
    if (touch && (this.locked || !tools().finger || this.sawPen || this.touches.size)) return this.touchDown(e, x, y, now)
    // The side of the hand came first, before any finger or pen: it does not write.
    if (touch && widest(e) > PALM) return
    if (e.pointerType === 'pen') { this.sawPen = true; this.penAt = now; this.touches.clear(); this.pinch = null; this.tap.n = 0; if (held) this.takeBack(now, true) }
    // A new contact while one is still open: the end of the old one never arrived. What it wrote stays.
    this.finishStroke(); this.finishErase()
    if (e.pointerType === 'mouse' && (e.button === 1 || e.button === 2)) { this.capture(e); this.drag = { id: e.pointerId, type: e.pointerType, x, y }; return }
    const on = this.pageAt(x, y), page = on ?? (e.pointerType === 'pen' ? this.pageNear(y) : null)
    this.capture(e)
    if (!page) { if (e.pointerType !== 'pen') this.drag = { id: e.pointerId, type: e.pointerType, x, y }; return }
    this.penDown = e.pointerType === 'pen'
    // The S Pen side button, or the other end of a pen, erases.
    const button = e.pointerType === 'pen' && (e.buttons & 0b100010) !== 0
    if (tools().tool === 'eraser' || button) return this.startErase(e, page, x, y)
    if (tools().tool === 'lasso' && !button) {
      this.capture(e)
      if (this.sel && this.sel.page.key === page.key && this.onCorner(x, y)) return void (this.dragSel = { id: e.pointerId, type: e.pointerType, page: this.sel.page, origin: [...this.sel.strokes], from: { x: 0, y: 0 }, dx: 0, dy: 0, grow: { f: 1, box: boxOf(this.sel.strokes)! } })
      if (this.sel && this.sel.page.key === page.key && this.onSel(page, x, y)) return void (this.dragSel = { id: e.pointerId, type: e.pointerType, page: this.sel.page, origin: [...this.sel.strokes], from: this.toPage(this.sel.page, x, y, true), dx: 0, dy: 0 })
      if (this.sel) { this.sel = null; this.tellSel(); this.clearLive() }
      const q = this.toPage(page, x, y, true)
      this.lasso = { id: e.pointerId, type: e.pointerType, page, ring: [[Math.round(q.x * 10), Math.round(q.y * 10)]] }
      return
    }
    this.stroke = { id: e.pointerId, type: e.pointerType, page, s: this.fresh(page), mouse: e.pointerType !== 'pen', watch: this.press(e.pointerType), x, y, from: now, away: !on, joined: false, rest: { x, y } }
    if (tools().tool === 'shape' || (tools().tool === 'marker' && tools().markerStraight)) { this.stroke.start = this.toPage(page, x, y); this.stroke.watch = null; this.stroke.away = false }
    this.sample(e)
    this.drawLive()
  }
  private fresh(page: Page): Stroke {
    const t = tools(), marker = t.tool === 'marker', n: Nib | undefined = marker ? undefined : t.tool === 'shape' ? (t.nib === 'dash' ? 'dash' : 'line') : t.nib === 'ink' ? undefined : t.nib
    return { id: newId(), t: marker ? 'marker' : 'pen', c: marker ? t.markerColor : t.color, w: ((marker ? t.markerWidth : t.width) * 1.25) / page.s, p: [], ...(n ? { n } : {}), ...(this.late ? { late: true } : {}), at: Date.now() }
  }
  private press(type: string) { return type === 'pen' && tools().pressErase ? new PressWatch(tools().pressLevel) : null }
  /** A second finger came down while the first one wrote, erased or moved the page: from now on both move and zoom it. */
  private twoFingers(e: PointerEvent, x: number, y: number, now: number) {
    const er = this.eraser, first = this.stroke ?? (er && { id: er.id, x: er.sx, y: er.sy }) ?? this.drag!
    this.takeBack(now)
    this.touches.set(first.id, { x: first.x, y: first.y, t: now, vx: 0, vy: 0, doubt: false, sx: first.x, sy: first.y, born: now, moving: true })
    this.tap = { at: now, n: 1, still: true }
    this.touchDown(e, x, y, now)
  }
  /** Two contacts never land at the same moment. What a finger did in between was not meant and goes away, longer work stays. */
  private takeBack(now: number, pen = false) {
    const st = this.stroke, er = this.eraser
    // A hand that lay there before the pen came leaves a blot, however long it lay.
    const blot = () => { const b = st!.s.p.length ? boxOf([st!.s])! : [0, 0, 0, 0]; return pen && (Math.hypot(b[2] - b[0], b[3] - b[1]) / 10) * this.view.k * st!.page.s < 14 }
    if (st && (now - st.from < SLIP || blot())) { this.stroke = null; this.clearLive() } else this.finishStroke()
    if (er && now - er.from < SLIP) {
      this.eraser = null
      for (const p of this.pages) if (p.key === er.page.key) p.strokes = [...p.strokes.filter(s => !er.fresh.has(s)), ...er.op.del]
      this.clearLive(); this.redraw(); void this.reload(er.page.key)
    } else this.finishErase()
    this.drag = null
  }
  private capture(e: PointerEvent) { try { this.host.setPointerCapture(e.pointerId) } catch { /* pointer already gone */ } }

  private move = (e: PointerEvent) => {
    const { x, y } = this.at(e)
    if (e.pointerType === 'pen') {
      this.sawPen = true; this.penAt = performance.now(); this.penXY = { x, y }
      for (const t of this.touches.values()) if (this.touches.size > 1 || !t.moving) t.doubt = true
      // It only floats above the screen: the message that it was lifted got lost.
      if (e.buttons === 0 && e.pressure === 0) this.lost(e)
    }
    if (this.touches.has(e.pointerId)) return this.touchMove(e, x, y)
    if (this.drag?.id === e.pointerId) { this.view.x += x - this.drag.x; this.view.y += y - this.drag.y; Object.assign(this.drag, { x, y }); this.clamp(); return this.changed() }
    const events = e.getCoalescedEvents?.() ?? []
    if (!events.length) events.push(e)
    if (this.lasso?.id === e.pointerId) { for (const c of events) this.lassoTo(c); return this.drawLasso() }
    if (this.dragSel?.id === e.pointerId) { for (const c of events) { const q = this.at(c), r = this.toPage(this.dragSel.page, q.x, q.y, true), g = this.dragSel.grow; if (g) { const [x0, y0, x1, y1] = g.box, w = x1 - x0, h = y1 - y0; g.f = Math.max(0.1, Math.min(this.room(this.dragSel.page, g.box), ((r.x * 10 - 50 - x0) * w + (r.y * 10 - 50 - y0) * h) / Math.max(1, w * w + h * h))); continue } this.dragSel.dx = Math.round((r.x - this.dragSel.from.x) * 10); this.dragSel.dy = Math.round((r.y - this.dragSel.from.y) * 10) } return this.drawMoved() }
    if (this.stroke?.id === e.pointerId) {
      for (const c of events) {
        if (this.eraser) { const q = this.at(c); this.eraseTo(q.x, q.y) } else if (this.stroke) this.sample(c)
      }
      return this.eraser ? this.cursor(x, y) : this.drawLive()
    }
    if (this.eraser?.id === e.pointerId) { for (const c of events) { const q = this.at(c); this.eraseTo(q.x, q.y) } return this.cursor(x, y) }
    if (!this.stroke && !this.eraser && e.pointerType !== 'touch' && tools().tool === 'eraser') this.cursor(x, y)
  }

  private sample(e: PointerEvent) {
    const { x, y } = this.at(e), was = this.stroke!, on = this.pageAt(x, y)
    if (was.done) return
    if (was.start) {
      const q = this.toPage(was.page, x, y), a = was.start, n = (v: number) => Math.round(v * 10)
      was.x = x; was.y = y
      was.s.p = was.s.t === 'marker' ? [n(a.x), n(a.y), 50, n(q.x), n(q.y), 50] : shapePoints(tools().shape, n(a.x), n(a.y), n(q.x), n(q.y))
      return
    }
    if (tools().holdShape && (!this.hold || Math.hypot(x - was.rest.x, y - was.rest.y) > STILL)) { was.rest = { x, y }; clearTimeout(this.hold); this.hold = window.setTimeout(() => this.held(was.id), HOLD) }
    const pressure = was.mouse ? 0.5 : e.pressure
    // Hard presses stay visually calm: ink width follows the range below the eraser level.
    const shown = Math.round(100 * (was.watch ? Math.min(1, pressure / Math.max(0.3, tools().pressLevel)) : pressure))
    if (on !== was.page || was.away) this.cross(on, x, y, shown)
    const st = this.stroke!
    st.x = x; st.y = y
    if (st.away) return
    const q = this.toPage(st.page, x, y)
    this.point(st.s, q, shown)
    const p = st.s.p
    if (st.watch?.feed(pressure, e.timeStamp, p.length / 3 - 1)) {
      const keep = st.watch.keep(e.timeStamp)
      const cut = p.slice(keep * 3)
      if (keep) { st.s.p = densify(p.slice(0, keep * 3)); this.commit({ page: st.page.key, add: [st.s], del: [], joined: st.joined || undefined }) }
      navigator.vibrate?.(12)
      this.stroke = null
      this.clearLive()
      this.startErase(e, st.page, x, y)
      // The press itself also erases, from where it began.
      if (cut.length >= 3 && this.eraser) { this.eraser.x = cut[0] / 10; this.eraser.y = cut[1] / 10; this.eraseTo(x, y) }
      this.redraw()
    }
  }

  /** The pen rests at the end of a stroke: if a shape can be seen in it, it becomes that shape. */
  private held(id: number) {
    this.hold = 0
    const st = this.stroke
    if (!st || st.id !== id || st.away || st.done) return
    const clean = recognise(st.s)
    if (!clean) return
    st.s = clean; st.done = true
    navigator.vibrate?.(12)
    this.drawLive()
  }
  private point(s: Stroke, q: { x: number; y: number }, pressure: number) {
    const p = s.p, n = p.length, nx = Math.round(q.x * 10), ny = Math.round(q.y * 10)
    if (!n || nx !== p[n - 3] || ny !== p[n - 2]) p.push(nx, ny, pressure)
  }
  /** The pen left its page or came onto one. The line ends at the edge, and what follows is a new one on the page it reaches. */
  private cross(to: Page | null, x: number, y: number, pressure: number) {
    const st = this.stroke!
    if (!st.away) {
      this.point(st.s, this.edge(st.page, st, { x, y }), pressure)
      this.commit({ page: st.page.key, add: [{ ...st.s, p: densify(st.s.p) }], del: [], joined: st.joined || undefined })
      this.draw()
      st.away = st.joined = true
    }
    if (!to) return
    st.s = { ...st.s, id: newId(), w: (st.s.w * st.page.s) / to.s, p: [], at: Date.now() }
    st.page = to; st.watch = this.press(st.type); st.away = false
    if (st.x !== x || st.y !== y) this.point(st.s, this.edge(to, { x, y }, st), pressure)
  }
  /** Where the way from a place on the page to one beside it meets the edge. */
  private edge(p: Page, a: { x: number; y: number }, b: { x: number; y: number }) {
    const v = this.view, x0 = v.x, x1 = v.x + WIDE * v.k, y0 = v.y + p.top * v.k, y1 = y0 + p.vh * v.k
    let t = 1
    for (const [from, to, lo, hi] of [[a.x, b.x, x0, x1], [a.y, b.y, y0, y1]]) { if (to < lo) t = Math.min(t, (lo - from) / (to - from)); if (to > hi) t = Math.min(t, (hi - from) / (to - from)) }
    return this.toPage(p, a.x + (b.x - a.x) * t, a.y + (b.y - a.y) * t)
  }

  private up = (e: PointerEvent) => {
    if (e.pointerType === 'pen') { this.penDown = false; this.penAt = performance.now() }
    if (this.touches.has(e.pointerId)) return this.touchUp(e)
    if (this.drag?.id === e.pointerId) this.drag = null
    if (this.lasso?.id === e.pointerId) return this.endLasso()
    if (this.dragSel?.id === e.pointerId) return this.endMove()
    if (this.stroke?.id === e.pointerId) this.finishStroke()
    if (this.eraser?.id === e.pointerId) this.finishErase()
  }
  private cancel = (e: PointerEvent) => {
    if (e.pointerType === 'touch' && this.stroke?.id === e.pointerId) { this.stroke = null; this.clearLive() }
    if (this.lasso?.id === e.pointerId) { this.lasso = null; this.clearLive() }
    if (this.dragSel?.id === e.pointerId) { this.dragSel = null; this.clearLive(); this.drawSel() }
    if (this.touches.delete(e.pointerId)) this.pinch = null
    else this.up(e)
  }

  /** The pen is gone without a message. Whatever it did until now counts. */
  private lost = (e: PointerEvent) => {
    if (e.pointerType === 'pen') this.penDown = false
    if (this.touches.delete(e.pointerId)) this.pinch = null
    if (this.drag?.id === e.pointerId) this.drag = null
    if (this.lasso?.id === e.pointerId) return this.endLasso()
    if (this.dragSel?.id === e.pointerId) return this.endMove()
    if (this.stroke?.id === e.pointerId) this.finishStroke()
    if (this.eraser?.id === e.pointerId) this.finishErase()
  }

  private finishStroke() {
    const st = this.stroke
    if (!st) return
    this.stroke = null; clearTimeout(this.hold); this.hold = 0
    if (!st.s.p.length) return this.clearLive()
    st.s.p = densify(st.s.p)
    // A line that was meant straight becomes one, with enough points that the eraser can still cut pieces out of it.
    const line = !st.start && !st.done && tools().autoLine ? straighten(st.s, LONG) : null
    if (line) st.s = { ...line, p: densify(line.p) }
    const op = { page: st.page.key, add: [st.s], del: [], joined: st.joined || undefined }
    this.commit(op)
    if (st.s.t === 'marker') this.draw()
    else {
      const c = this.bctx, p = st.page, v = this.view, k = v.k * p.s * this.dpr
      c.save()
      c.setTransform(k, 0, 0, k, v.x * this.dpr, (v.y + (p.top - p.cut * p.s) * v.k) * this.dpr)
      paintStroke(c, st.s)
      c.restore()
    }
    this.clearLive()
  }
  private drawLive() {
    const st = this.stroke
    if (!st) return
    this.clearLive()
    if (!st.s.p.length) return
    const c = this.lctx, p = st.page, v = this.view, k = v.k * p.s * this.dpr
    c.save()
    c.beginPath(); c.rect(v.x * this.dpr, (v.y + p.top * v.k) * this.dpr, WIDE * v.k * this.dpr, p.vh * v.k * this.dpr); c.clip()
    c.setTransform(k, 0, 0, k, v.x * this.dpr, (v.y + (p.top - p.cut * p.s) * v.k) * this.dpr)
    paintStroke(c, st.s, outline(st.s))
    c.restore()
  }
  private clearLive() { this.lctx.setTransform(1, 0, 0, 1, 0, 0); this.lctx.clearRect(0, 0, this.live.width, this.live.height) }
  private cursor(x: number, y: number) {
    this.clearLive()
    const c = this.lctx, d = this.dpr
    c.beginPath(); c.arc(x * d, y * d, tools().eraserSize * d, 0, 7)
    c.fillStyle = 'rgba(255,255,255,.55)'; c.fill(); c.strokeStyle = '#1b2438'; c.lineWidth = 1.2 * d; c.stroke()
  }

  private startErase(e: PointerEvent, page: Page, x: number, y: number) {
    const q = this.toPage(page, x, y, true)
    this.eraser = { id: e.pointerId, type: e.pointerType, sx: x, sy: y, from: performance.now(), page, x: q.x, y: q.y, op: { page: page.key, add: [], del: [] }, fresh: new Set() }
    this.eraseTo(x, y); this.cursor(x, y)
  }
  private eraseTo(x: number, y: number) {
    const er = this.eraser!
    const q = this.toPage(er.page, x, y, true), r = tools().eraserSize / (this.view.k * er.page.s)
    let hit = false
    const next: Stroke[] = []
    for (const s of er.page.strokes) {
      if (tools().eraseMarker && s.t !== 'marker') { next.push(s); continue }
      const left = eraseFrom(s, er.x, er.y, q.x, q.y, r, tools().eraseWhole)
      if (!left) { next.push(s); continue }
      hit = true
      if (er.fresh.delete(s)) er.op.add = er.op.add.filter(a => a !== s); else er.op.del.push(s)
      for (const f of left) { er.fresh.add(f); er.op.add.push(f); next.push(f) }
    }
    er.x = q.x; er.y = q.y; er.sx = x; er.sy = y
    if (hit) { for (const p of this.pages) if (p.key === er.page.key) p.strokes = next; this.redraw() }
  }
  private finishErase() { const er = this.eraser; if (!er) return; this.eraser = null; this.commit(er.op, true); this.clearLive(); this.redraw() }

  // The lasso -------------------------------------------------------------

  private tellSel() { this.cb.selection?.(this.sel?.strokes.length ?? 0) }
  /** Whether a place is in the box around the selection, with a little room to catch it. */
  private onSel(page: Page, x: number, y: number): boolean {
    const sel = this.sel!, q = this.toPage(page, x, y, true), [x0, y0, x1, y1] = boxOf(sel.strokes)!
    return q.x * 10 >= x0 - 30 && q.x * 10 <= x1 + 30 && q.y * 10 >= y0 - 30 && q.y * 10 <= y1 + 30
  }
  /** The square at the lower right corner of the selection. */
  private onCorner(x: number, y: number): boolean {
    const { page, strokes } = this.sel!, [, , x1, y1] = boxOf(strokes)!, k = this.view.k * page.s
    return Math.hypot(this.view.x + (x1 / 10 + 5) * k - x, this.view.y + page.top * this.view.k + (y1 / 10 + 5 - page.cut) * k - y) < 24
  }
  /** How much larger something can get from its upper left corner without leaving the page. */
  private room(p: Page, b: [number, number, number, number]) { return Math.min((p.w * 10 - b[0]) / Math.max(1, b[2] - b[0]), ((p.cut + p.vh / p.s) * 10 - b[1]) / Math.max(1, b[3] - b[1])) }
  private lassoTo(e: PointerEvent) {
    const l = this.lasso!, { x, y } = this.at(e)
    if (this.pageAt(x, y) !== l.page) return
    const q = this.toPage(l.page, x, y, true), last = l.ring[l.ring.length - 1], t = [Math.round(q.x * 10), Math.round(q.y * 10)] as [number, number]
    if (Math.hypot(t[0] - last[0], t[1] - last[1]) > 8) l.ring.push(t)
  }
  private endLasso() {
    const l = this.lasso
    this.lasso = null; this.sel = null
    const tap = l && l.ring.length < 3 ? l.page.strokes.filter(s => { const b = boxOf([s])!, [x, y] = l.ring[0]; return s.t === 'image' && x >= b[0] && x <= b[2] && y >= b[1] && y <= b[3] }).at(-1) : undefined
    if (tap) this.sel = { page: l!.page, strokes: [tap] }
    else if (l && l.ring.length >= 3) {
      const got = l.page.strokes.filter(s => lassoed(s, l.ring))
      if (got.length) this.sel = { page: l.page, strokes: got }
    }
    this.clearLive(); this.tellSel(); this.drawSel()
  }
  private layer(page: Page) {
    const c = this.lctx, v = this.view, k = v.k * page.s * this.dpr, d = this.dpr
    c.save()
    c.beginPath(); c.rect(v.x * d, (v.y + page.top * v.k) * d, WIDE * v.k * d, page.vh * v.k * d); c.clip()
    c.setTransform(k, 0, 0, k, v.x * d, (v.y + (page.top - page.cut * page.s) * v.k) * d)
    return c
  }
  private drawLasso() {
    const l = this.lasso
    if (!l) return
    const c = this.layer(l.page)
    c.beginPath()
    l.ring.forEach(([x, y], i) => { const px = x / 10, py = y / 10; if (i) c.lineTo(px, py); else c.moveTo(px, py) })
    c.strokeStyle = '#3b7cff'; c.lineWidth = 1.4 / (this.view.k * l.page.s); c.stroke()
    c.restore()
  }
  private drawSel() {
    const sel = this.sel
    if (!sel) return
    const c = this.layer(sel.page), k = this.view.k * sel.page.s * this.dpr
    c.fillStyle = 'rgba(59,124,255,.16)'
    c.strokeStyle = 'rgba(59,124,255,.3)'
    for (const s of sel.strokes) layInk(c, s)
    const [x0, y0, x1, y1] = boxOf(sel.strokes)!.map(n => n / 10)
    c.strokeStyle = '#3b7cff'; c.lineWidth = 1.4 / k; c.setLineDash([8 / k, 6 / k])
    c.strokeRect(x0 - 5, y0 - 5, x1 - x0 + 10, y1 - y0 + 10)
    const a = 7 * this.dpr / k
    c.setLineDash([]); c.fillStyle = '#fff'; c.fillRect(x1 + 5 - a, y1 + 5 - a, 2 * a, 2 * a); c.strokeRect(x1 + 5 - a, y1 + 5 - a, 2 * a, 2 * a)
    c.restore()
  }
  private placed(d: NonNullable<Surface['dragSel']>, s: Stroke) { return d.grow ? scaled(s, d.grow.f, d.grow.box[0], d.grow.box[1]) : moved(s, d.dx, d.dy) }
  private drawMoved() {
    const d = this.dragSel
    if (!d) return
    this.clearLive()
    const c = this.layer(d.page)
    for (const s of d.origin) paintStroke(c, this.placed(d, s))
    c.restore()
  }
  private endMove() {
    const d = this.dragSel
    this.dragSel = null
    if (!d || (d.grow ? Math.abs(d.grow.f - 1) < 0.01 : !d.dx && !d.dy)) { this.clearLive(); this.drawSel(); return }
    // A moved stroke gets a new id: the old one counts as erased, and the record keeps one stroke per id.
    const next = d.origin.map(s => ({ ...this.placed(d, s), id: newId(), at: Date.now() }))
    const ids = new Set(d.origin.map(s => s.id))
    for (const p of this.pages) if (p.key === d.page.key) p.strokes = [...p.strokes.filter(s => !ids.has(s.id)), ...next]
    this.commit({ page: d.page.key, add: next, del: [...d.origin] }, true)
    this.sel = { page: d.page, strokes: next }
    this.clearLive(); this.redraw(); this.tellSel()
  }
  /** What the lasso caught: a copy stands beside it and stays selected. */
  copySelection() {
    const sel = this.sel
    if (!sel) return
    const copies = sel.strokes.map(s => ({ ...moved(s, 150, 150), id: newId(), at: Date.now() }))
    this.commit({ page: sel.page.key, add: copies, del: [] })
    this.sel = { page: sel.page, strokes: copies }
    this.clearLive(); this.redraw(); this.tellSel(); this.drawSel()
  }
  /** Changes what the lasso caught. It stays selected. */
  private replaceSelection(f: (s: Stroke) => Stroke) {
    const sel = this.sel
    if (!sel) return
    const next = sel.strokes.map(s => ({ ...f(s), id: newId() }))
    this.commit({ page: sel.page.key, add: next, del: [...sel.strokes] })
    this.sel = { page: sel.page, strokes: next }
    this.clearLive(); this.redraw(); this.tellSel(); this.drawSel()
  }
  /** Highlighter keeps its own colours. */
  recolourSelection(c: string) { this.replaceSelection(s => (s.t === 'pen' ? { ...s, c } : s)) }
  resizeSelection(f: number) {
    const b = this.sel && boxOf(this.sel.strokes)
    if (!b) return
    // From the upper left corner, and never beyond the page.
    const k = Math.min(f, this.room(this.sel!.page, b))
    if (f > 1 && k < 1.01) return
    this.replaceSelection(s => scaled(s, k, b[0], b[1]))
  }
  /** Puts a picture in the middle of what can be seen, and selects it, so that it can be moved and resized at once. */
  addPicture(img: string, w: number, h: number): boolean {
    const cx = this.size.w / 2, cy = this.size.h / 2, page = this.pageAt(cx, cy) ?? this.pageNear(cy)
    if (!page || this.locked) return false
    this.finishStroke(); this.finishErase()
    const high = page.vh / page.s, k = Math.min((page.w * 0.6) / w, (high * 0.6) / h, 1.2), pw = w * k, ph = h * k, q = this.toPage(page, cx, cy)
    const x = Math.min(page.w - pw - 10, Math.max(10, q.x - pw / 2)), y = Math.min(page.cut + high - ph - 10, Math.max(page.cut + 10, q.y - ph / 2)), n = (v: number) => Math.round(v * 10)
    const s: Stroke = { id: newId(), t: 'image', img, c: '', w: 0, p: [n(x), n(y), 50, n(x + pw), n(y + ph), 50], ...(this.late ? { late: true } : {}), at: Date.now() }
    this.commit({ page: page.key, add: [s], del: [] })
    this.sel = { page, strokes: [s] }
    this.clearLive(); this.redraw(); this.tellSel()
    return true
  }
  deleteSelection() {
    const sel = this.sel
    if (!sel) return
    this.commit({ page: sel.page.key, add: [], del: [...sel.strokes] })
    this.sel = null
    this.clearLive(); this.redraw(); this.tellSel()
  }
  /** Takes everything off all pages. Undo brings it back. */
  clear() {
    if (this.locked) return
    this.finishStroke(); this.finishErase(); this.sel = null; this.lasso = null; this.dragSel = null
    for (const p of this.pages) this.commit({ page: p.key, add: [], del: [...p.strokes] })
    this.clearLive(); this.redraw(); this.tellSel()
  }
  dropSelection() { this.sel = null; this.clearLive(); this.tellSel() }

  /** The marks of the newest check, drawn on the paper itself. Each mark names the page it belongs to. */
  setOverlay(items: { key: string; band?: [number, number]; mark: CheckMark }[] | null) {
    const next = items ?? [], was = this.overlay
    // Writing on gives a new list with the same marks: the notes must not jump then.
    if (next.length === was.length && next.every((o, i) => o.mark === was[i].mark && o.key === was[i].key && o.band?.[0] === was[i].band?.[0] && o.band?.[1] === was[i].band?.[1])) return
    this.overlay = next; this.notes = new WeakMap()
    this.redraw()
    // A canvas does not wait for a font. The width of the notes depends on it, so they are placed again once it is there.
    if (next.length) void document.fonts?.load('600 36px Hand', next.map(o => plainNote(o.mark.note)).join(' ')).then(() => { if (!this.dead && this.overlay === next) { this.notes = new WeakMap(); this.redraw() } }, () => {})
  }

  private touchDown(e: PointerEvent, x: number, y: number, now: number) {
    // Palm rejection: nothing while the pen writes, and no large contacts once a pen is in use.
    if (this.penDown || this.stroke || this.eraser || this.lasso || this.dragSel) return
    const pen = this.penXY, t = tools()
    if (this.sawPen && tooWide(widest(e), t.strictPalm)) return
    const under = this.sawPen && underHand({ dx: pen && x - pen.x, dy: pen && y - pen.y, ago: now - this.penAt }, t.strictPalm, t.hand)
    // A hand that has been lying there is no second finger.
    if (this.sawPen) for (const [id, o] of this.touches) if (!o.moving && isResting(now - o.born, 0)) this.touches.delete(id)
    this.tap = this.touches.size ? { ...this.tap, n: this.tap.n + 1 } : { at: now, n: 1, still: true }
    this.capture(e)
    this.touches.set(e.pointerId, { x, y, t: now, vx: 0, vy: 0, doubt: under || (this.sawPen && now - this.penAt < REST), sx: x, sy: y, born: now, moving: !this.sawPen })
    if (this.touches.size === 2) this.pinch = this.span()
  }
  private span() {
    const [a, b] = [...this.touches.values()]
    return { d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }
  }
  private touchMove(e: PointerEvent, x: number, y: number) {
    const t = this.touches.get(e.pointerId)!, now = performance.now(), gone = Math.hypot(x - t.sx, y - t.sy)
    if (gone > TRAVEL) this.tap.still = false
    if (this.sawPen) {
      // It landed on a small spot and spread out, or lay still before it moved: the hand, not a finger.
      if (tooWide(widest(e), tools().strictPalm) || (!t.moving && this.touches.size === 1 && isResting(now - t.born, 0))) { this.touches.delete(e.pointerId); this.pinch = this.touches.size === 2 ? this.span() : null; return }
      if (!t.moving && this.touches.size === 1) { Object.assign(t, { x, y, t: now }); if (gone >= TRAVEL) t.moving = true; return }
    }
    const dx = x - t.x, dy = y - t.y, dt = Math.max(1, now - t.t)
    Object.assign(t, { x, y, t: now, vx: 0.7 * (dx / dt) + 0.3 * t.vx, vy: 0.7 * (dy / dt) + 0.3 * t.vy })
    if (this.touches.size === 2 && this.pinch) {
      const s = this.span(), all = [...this.touches.values()]
      // A palm often touches in two places. It stays a palm until the pen is gone for a moment.
      if (all.some(t => t.doubt)) { if (now - this.penAt >= REST && all.some(t => Math.hypot(t.x - t.sx, t.y - t.sy) > FAR)) for (const t of all) t.doubt = false; this.pinch = s; return }
      for (const t of all) t.moving = true
      this.view.x += s.cx - this.pinch.cx; this.view.y += s.cy - this.pinch.cy
      this.zoomAt(s.cx, s.cy, s.d / this.pinch.d)
      this.pinch = s
      this.changed()
    } else if (this.touches.size === 1 && !t.doubt && !(this.sawPen && tools().strictPalm)) { this.view.x += dx; this.view.y += dy; this.clamp(); this.changed() }
  }
  private touchUp(e: PointerEvent) {
    const t = this.touches.get(e.pointerId)!, one = this.touches.size === 1
    this.touches.delete(e.pointerId)
    this.pinch = null
    if (one && tools().tapUndo && this.tap.still && !t.doubt && performance.now() - this.tap.at < 300 && this.tap.n > 1) { if (this.tap.n === 2) this.undo(); else if (this.tap.n === 3) this.redo(); return }
    if (!one || t.doubt || !t.moving || (this.sawPen && tools().strictPalm) || performance.now() - t.t > 60 || Math.hypot(t.vx, t.vy) < 0.25) return
    let { vx, vy } = t, last = performance.now()
    const go = (now: number) => {
      const dt = Math.min(40, now - last); last = now
      this.view.x += vx * dt; this.view.y += vy * dt
      const f = Math.pow(0.995, dt); vx *= f; vy *= f
      this.clamp(); this.changed(true)
      if (Math.hypot(vx, vy) > 0.03 && !this.dead) this.glide = requestAnimationFrame(go)
    }
    this.glide = requestAnimationFrame(go)
  }
  private wheel = (e: WheelEvent) => {
    e.preventDefault()
    const r = this.host.getBoundingClientRect(), unit = e.deltaMode === 1 ? 24 : 1
    if (e.ctrlKey || e.metaKey) this.zoomAt(e.clientX - r.left, e.clientY - r.top, Math.exp(-e.deltaY * unit * 0.008))
    else { this.view.x -= (e.shiftKey ? e.deltaY : e.deltaX) * unit; this.view.y -= (e.shiftKey ? 0 : e.deltaY) * unit; this.clamp() }
    this.changed()
  }
}

/** Draws one page region with its ink into a JPEG, for the AI. With `lines`, a strip at the left has the number of each written line. */
export async function snapshot(p: PageSpec, strokes: Stroke[], width = 1200, lines: InkLine[] = []): Promise<string> {
  await picturesReady(strokes)
  const y0 = p.y0 ?? 0, y1 = p.y1 ?? 1, scale = width / p.w, strip = lines.length ? 76 : 0
  const page = document.createElement('canvas')
  page.width = width; page.height = Math.max(1, Math.round((y1 - y0) * p.h * scale))
  const c = page.getContext('2d')!
  c.fillStyle = '#fff'; c.fillRect(0, 0, page.width, page.height)
  if (p.pdf) {
    const pdf = await (await pdfOf(p.pdf.sha)).getPage(p.pdf.page)
    await pdf.render({ canvas: page, viewport: pdf.getViewport({ scale, offsetY: -y0 * p.h * scale }) }).promise
  }
  c.setTransform(scale, 0, 0, scale, 0, -y0 * p.h * scale)
  for (const under of [true, false]) for (const s of strokes) if ((s.t === 'image') === under) paintStroke(c, s)
  return (strip ? stamped(page, lines, strip) : page).toDataURL('image/jpeg', 0.82).split(',')[1]
}
/** The numbers stand beside the page and not on it, so they never cover writing that begins at the edge. */
function stamped(page: HTMLCanvasElement, lines: InkLine[], strip: number) {
  const cv = document.createElement('canvas'), c = cv.getContext('2d')!, H = page.height
  cv.width = page.width + strip; cv.height = H
  c.fillStyle = '#e8ecfb'; c.fillRect(0, 0, strip, H); c.drawImage(page, strip, 0)
  const px = (v: number) => (v / 1000) * H, step = Math.min(38, H / lines.length)
  const spots = badgeSpots(lines.map(l => (l.block ? px(l.box[0]) + step / 2 : px((l.box[0] + l.box[2]) / 2))), step, H), r = Math.min(17, step / 2)
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineCap = 'round'
  lines.forEach((l, i) => {
    const a = px(l.box[0]), b = Math.max(a + 6, px(l.box[2]))
    c.strokeStyle = c.fillStyle = '#1a319f'
    c.lineWidth = 4; c.beginPath(); c.moveTo(strip - 8, a + 2); c.lineTo(strip - 8, b - 2); c.stroke()
    // A badge that had to give way still shows which bar is its own.
    c.lineWidth = 2; c.beginPath(); c.moveTo(28 + r, spots[i]); c.lineTo(strip - 8, Math.min(b, Math.max(a, spots[i]))); c.stroke()
    c.beginPath(); c.arc(28, spots[i], Math.max(6, r), 0, 7); c.fill()
    c.fillStyle = '#fff'; c.font = `700 ${Math.max(9, r * 1.35)}px system-ui, sans-serif`; c.fillText(String(l.line), 28, spots[i] + 1)
  })
  return cv
}
