import type { RenderTask } from 'pdfjs-dist'
import type { Stroke } from '../lib/types'
import { onChange } from '../lib/db'
import { pdfOf } from '../lib/pdf'
import { change, densify, eraseFrom, load, newId, outline, paintStroke, shapeOf } from './ink'
import { PressWatch } from './press'
import { onTools, tools } from './tools'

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
interface Op { page: string; add: Stroke[]; del: Stroke[] }
interface Sharp { canvas: HTMLCanvasElement; page: Page; x: number; y: number; w: number; h: number }

/** Every page is laid out this wide; the view maps these units to screen pixels. */
const WIDE = 1000
const GAP = 14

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
  private touches = new Map<number, { x: number; y: number; t: number; vx: number; vy: number; doubt: boolean }>()
  private pinch: { d: number; cx: number; cy: number } | null = null
  private stroke: { id: number; page: Page; s: Stroke; mouse: boolean; watch: PressWatch | null } | null = null
  private eraser: { id: number; page: Page; x: number; y: number; op: Op; fresh: Set<Stroke> } | null = null
  private drag: { id: number; x: number; y: number } | null = null

  constructor(private host: HTMLElement, private courseId: string, private cb: { history?: (undo: boolean, redo: boolean) => void; wrote?: (pageKey: string) => void; focus?: () => void; zoom?: (percent: number) => void } = {}) {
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
    const on = (n: string, f: (e: any) => void, o?: AddEventListenerOptions) => { host.addEventListener(n, f, o); this.off.push(() => host.removeEventListener(n, f, o)) }
    on('pointerdown', this.down); on('pointermove', this.move); on('pointerup', this.up); on('pointercancel', this.cancel)
    on('pointerleave', () => { if (!this.stroke && !this.eraser) this.clearLive() })
    on('wheel', this.wheel, { passive: false })
    on('contextmenu', e => e.preventDefault())
    // Some Android versions scroll or select on touchstart despite touch-action.
    on('touchstart', e => e.preventDefault(), { passive: false })
    const ro = new ResizeObserver(() => this.resize())
    ro.observe(host)
    this.off.push(() => ro.disconnect(), onTools(() => this.redraw()), onChange((kind, id) => { if (kind === 'ink') void this.reload(id) }))
    this.resize()
  }

  destroy() {
    this.dead = true
    this.finishStroke()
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
    this.sharp = []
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
  private step(from: Op[], to: Op[], back: boolean) {
    const op = from.pop()
    if (!op) return
    const [add, del] = back ? [op.del, op.add] : [op.add, op.del]
    // Removal is final when devices sync, so a stroke that returns gets a new id.
    const gone = del.map(s => ({ ...s }))
    for (const s of add) s.id = newId()
    this.apply(op.page, add, gone)
    to.push(op)
    this.report(); this.redraw()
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
    const strokes = await load(key)
    if (this.dead || this.eraser?.page.key === key) return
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
      for (const s of p.strokes) { const b = shapeOf(s); if (b.y1 > y0 && b.y0 < y1 && b.x1 > x0 && b.x0 < x1) paintStroke(c, s, b.path) }
      c.restore()
    }
  }
  private paper(c: CanvasRenderingContext2D, p: Page) {
    const kind = tools().paper
    if (kind === 'blank') return
    const step = kind === 'grid' ? 25 : 45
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
  private toPage(p: Page, x: number, y: number) {
    const f = this.view.k * p.s
    return { x: Math.min(p.w, Math.max(0, (x - this.view.x) / f)), y: Math.min(p.cut + p.vh / p.s, Math.max(p.cut, (y - this.view.y - p.top * this.view.k) / f + p.cut)) }
  }

  private down = (e: PointerEvent) => {
    this.cb.focus?.()
    cancelAnimationFrame(this.glide)
    const { x, y } = this.at(e), now = performance.now()
    if (this.locked && e.pointerType !== 'touch') { this.capture(e); this.drag = { id: e.pointerId, x, y }; return }
    if (e.pointerType === 'touch' && !(!this.locked && tools().finger && !this.sawPen)) return this.touchDown(e, x, y, now)
    if (e.pointerType === 'pen') { this.sawPen = true; this.penAt = now; this.touches.clear(); this.pinch = null }
    if (this.stroke || this.eraser) return
    if (e.pointerType === 'mouse' && (e.button === 1 || e.button === 2)) { this.capture(e); this.drag = { id: e.pointerId, x, y }; return }
    const page = this.pageAt(x, y)
    if (!page) { if (e.pointerType !== 'pen') { this.capture(e); this.drag = { id: e.pointerId, x, y } } return }
    this.capture(e)
    this.penDown = e.pointerType === 'pen'
    const t = tools()
    // The S Pen side button, or the other end of a pen, erases.
    const button = e.pointerType === 'pen' && (e.buttons & 0b100010) !== 0
    if (t.tool === 'eraser' || button) return this.startErase(e.pointerId, page, x, y)
    const s: Stroke = { id: newId(), t: t.tool, c: t.tool === 'marker' ? t.markerColor : t.color, w: ((t.tool === 'marker' ? t.markerWidth : t.width) * 1.25) / page.s, p: [] }
    if (this.late) s.late = true
    const watch = e.pointerType === 'pen' && t.pressErase ? new PressWatch(t.pressLevel) : null
    this.stroke = { id: e.pointerId, page, s, mouse: e.pointerType !== 'pen', watch }
    this.sample(e)
    this.drawLive()
  }
  private capture(e: PointerEvent) { try { this.host.setPointerCapture(e.pointerId) } catch { /* pointer already gone */ } }

  private move = (e: PointerEvent) => {
    const { x, y } = this.at(e)
    if (e.pointerType === 'pen') { this.sawPen = true; this.penAt = performance.now() }
    if (this.touches.has(e.pointerId)) return this.touchMove(e, x, y)
    if (this.drag?.id === e.pointerId) { this.view.x += x - this.drag.x; this.view.y += y - this.drag.y; this.drag = { ...this.drag, x, y }; this.clamp(); return this.changed() }
    const events = e.getCoalescedEvents?.() ?? []
    if (!events.length) events.push(e)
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
    const st = this.stroke!
    const { x, y } = this.at(e)
    const q = this.toPage(st.page, x, y)
    const pressure = st.mouse ? 0.5 : e.pressure
    // Hard presses stay visually calm: ink width follows the range below the eraser level.
    const shown = st.watch ? Math.min(1, pressure / Math.max(0.3, tools().pressLevel)) : pressure
    const p = st.s.p, n = p.length
    const nx = Math.round(q.x * 10), ny = Math.round(q.y * 10)
    if (!n || nx !== p[n - 3] || ny !== p[n - 2]) p.push(nx, ny, Math.round(shown * 100))
    if (st.watch?.feed(pressure, e.timeStamp, p.length / 3 - 1)) {
      const keep = st.watch.keep(e.timeStamp)
      const cut = p.slice(keep * 3)
      if (keep) { st.s.p = densify(p.slice(0, keep * 3)); this.commit({ page: st.page.key, add: [st.s], del: [] }) }
      navigator.vibrate?.(12)
      this.stroke = null
      this.clearLive()
      this.startErase(e.pointerId, st.page, x, y)
      // The press itself also erases, from where it began.
      if (cut.length >= 3 && this.eraser) { this.eraser.x = cut[0] / 10; this.eraser.y = cut[1] / 10; this.eraseTo(x, y) }
      this.redraw()
    }
  }

  private up = (e: PointerEvent) => {
    if (e.pointerType === 'pen') { this.penDown = false; this.penAt = performance.now() }
    if (this.touches.has(e.pointerId)) return this.touchUp(e)
    if (this.drag?.id === e.pointerId) this.drag = null
    if (this.stroke?.id === e.pointerId) this.finishStroke()
    if (this.eraser?.id === e.pointerId) this.finishErase()
  }
  private cancel = (e: PointerEvent) => {
    if (e.pointerType === 'touch' && this.stroke?.id === e.pointerId) { this.stroke = null; this.clearLive() }
    if (this.touches.delete(e.pointerId)) this.pinch = null
    else this.up(e)
  }

  private finishStroke() {
    const st = this.stroke
    if (!st) return
    this.stroke = null
    st.s.p = densify(st.s.p)
    const op = { page: st.page.key, add: [st.s], del: [] }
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

  private startErase(id: number, page: Page, x: number, y: number) {
    const q = this.toPage(page, x, y)
    this.eraser = { id, page, x: q.x, y: q.y, op: { page: page.key, add: [], del: [] }, fresh: new Set() }
    this.eraseTo(x, y); this.cursor(x, y)
  }
  private eraseTo(x: number, y: number) {
    const er = this.eraser!
    const q = this.toPage(er.page, x, y), r = tools().eraserSize / (this.view.k * er.page.s)
    let hit = false
    const next: Stroke[] = []
    for (const s of er.page.strokes) {
      const left = eraseFrom(s, er.x, er.y, q.x, q.y, r, tools().eraseWhole)
      if (!left) { next.push(s); continue }
      hit = true
      if (er.fresh.delete(s)) er.op.add = er.op.add.filter(a => a !== s); else er.op.del.push(s)
      for (const f of left) { er.fresh.add(f); er.op.add.push(f); next.push(f) }
    }
    er.x = q.x; er.y = q.y
    if (hit) { for (const p of this.pages) if (p.key === er.page.key) p.strokes = next; this.redraw() }
  }
  private finishErase() { const er = this.eraser!; this.eraser = null; this.commit(er.op, true); this.clearLive(); this.redraw() }

  private touchDown(e: PointerEvent, x: number, y: number, now: number) {
    // Palm rejection: nothing while the pen writes, and no large contacts once a pen is in use.
    if (this.penDown || this.stroke || this.eraser) return
    if (this.sawPen && Math.max(e.width, e.height) > 70) return
    this.capture(e)
    this.touches.set(e.pointerId, { x, y, t: now, vx: 0, vy: 0, doubt: this.sawPen && now - this.penAt < 450 })
    if (this.touches.size === 2) { for (const t of this.touches.values()) t.doubt = false; this.pinch = this.span() }
  }
  private span() {
    const [a, b] = [...this.touches.values()]
    return { d: Math.max(20, Math.hypot(a.x - b.x, a.y - b.y)), cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2 }
  }
  private touchMove(e: PointerEvent, x: number, y: number) {
    const t = this.touches.get(e.pointerId)!, now = performance.now()
    const dx = x - t.x, dy = y - t.y, dt = Math.max(1, now - t.t)
    Object.assign(t, { x, y, t: now, vx: 0.7 * (dx / dt) + 0.3 * t.vx, vy: 0.7 * (dy / dt) + 0.3 * t.vy })
    if (this.touches.size === 2 && this.pinch) {
      const s = this.span()
      this.view.x += s.cx - this.pinch.cx; this.view.y += s.cy - this.pinch.cy
      this.zoomAt(s.cx, s.cy, s.d / this.pinch.d)
      this.pinch = s
      this.changed()
    } else if (this.touches.size === 1 && !t.doubt) { this.view.x += dx; this.view.y += dy; this.clamp(); this.changed() }
  }
  private touchUp(e: PointerEvent) {
    const t = this.touches.get(e.pointerId)!, one = this.touches.size === 1
    this.touches.delete(e.pointerId)
    this.pinch = null
    if (!one || t.doubt || performance.now() - t.t > 60 || Math.hypot(t.vx, t.vy) < 0.25) return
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

/** Draws one page region with its ink into a JPEG, for the AI check. */
export async function snapshot(p: PageSpec, strokes: Stroke[], width = 1200): Promise<string> {
  const y0 = p.y0 ?? 0, y1 = p.y1 ?? 1, scale = width / p.w
  const cv = document.createElement('canvas')
  cv.width = width; cv.height = Math.max(1, Math.round((y1 - y0) * p.h * scale))
  const c = cv.getContext('2d')!
  c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height)
  if (p.pdf) {
    const page = await (await pdfOf(p.pdf.sha)).getPage(p.pdf.page)
    await page.render({ canvas: cv, viewport: page.getViewport({ scale, offsetY: -y0 * p.h * scale }) }).promise
  }
  c.setTransform(scale, 0, 0, scale, 0, -y0 * p.h * scale)
  for (const s of strokes) paintStroke(c, s)
  return cv.toDataURL('image/jpeg', 0.82).split(',')[1]
}
