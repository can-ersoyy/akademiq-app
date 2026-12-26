import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type HTMLAttributes, type PointerEvent, type Ref } from 'react'
import { EDGES, fitSpan, MARGIN, moveBox, NARROW, readBox, resizeBox, type Edge, type Kept, type Size, type Span, type Spans } from '../lib/resize'

const onWindow = (go: () => void) => { addEventListener('resize', go); return () => removeEventListener('resize', go) }
const windowSize = () => `${innerWidth} ${innerHeight}`
const read = (key: string | undefined, min: Size): Kept => { try { return key ? readBox(localStorage.getItem(key), min) : {} } catch { return {} } }
const write = (key: string, k: Kept) => { try { localStorage.setItem(key, JSON.stringify(k)) } catch { /* private mode */ } }
const spansOf = (k: Kept): Spans => (k.x === undefined || k.y === undefined || !k.width || !k.height ? {} : { x: { start: k.x, size: k.width }, y: { start: k.y, size: k.height } })
/** Parts of a handle that do something of their own. */
const BUSY = 'button, a, input, select, textarea'
/** The easier reading mode enlarges cards with `zoom`, which also enlarges the pixels in their style. */
const zoomOf = (el: Element) => (el as Element & { currentCSSZoom?: number }).currentCSSZoom || 1

/**
 * A floating window whose edges and corners can be dragged, and which `handle` moves anywhere on the screen. `style`
 * places it until then. On narrow screens it is a sheet placed by the CSS, without handles.
 */
export function Resizable({ as: Tag = 'div', ref, min, place, handle, remember, style, children, onPointerDown, ...rest }: HTMLAttributes<HTMLElement> & {
  as?: 'div' | 'aside'; ref?: Ref<HTMLElement>; min: Size
  /** When this changes, the window goes back to where `style` puts it. */ place?: unknown
  /** A selector: the part inside that moves the whole window when it is dragged. */ handle?: string
  /** Keeps the size, and the place if it was moved, under this name on the device. */ remember?: string
}) {
  const [width, height] = useSyncExternalStore(onWindow, windowSize).split(' ').map(Number), narrow = width <= NARROW
  const el = useRef<HTMLElement>(null), drag = useRef<{ id: number; edge: Edge | 'move'; at: { x: number; y: number }; from: { x: Span; y: Span }; now: Spans } | null>(null)
  const [kept, setKept] = useState(() => read(remember, min)), [spans, setSpans] = useState(() => spansOf(kept)), [zoom, setZoom] = useState(1)
  const [was, setWas] = useState(place)
  if (was !== place) { setWas(place); setSpans({}); setKept(({ x: _x, y: _y, ...size }) => size) }
  useImperativeHandle(ref, () => el.current!, [])
  useLayoutEffect(() => { if (el.current) setZoom(zoomOf(el.current)) }, [])

  const first = useRef(place)
  useEffect(() => { if (first.current === place) return; first.current = place; if (remember) write(remember, kept) }, [place, remember, kept])

  const down = (edge: Edge | 'move') => (e: PointerEvent<HTMLElement>) => {
    // Neither selects text nor counts as a click next to a window.
    e.stopPropagation(); e.preventDefault()
    if (e.button || drag.current || !el.current) return
    e.currentTarget.setPointerCapture(e.pointerId)
    const r = el.current.getBoundingClientRect()
    setZoom(zoomOf(el.current))
    drag.current = { id: e.pointerId, edge, at: { x: e.clientX, y: e.clientY }, from: { x: { start: r.left, size: r.width }, y: { start: r.top, size: r.height } }, now: {} }
  }
  const move = (e: PointerEvent) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    const next = d.now = d.edge === 'move' ? moveBox(d.from, e.clientX - d.at.x, e.clientY - d.at.y, { width: innerWidth, height: innerHeight }) : resizeBox(d.from, d.edge, e.clientX - d.at.x, e.clientY - d.at.y, min, { width: innerWidth, height: innerHeight })
    setSpans(s => ({ ...s, ...next }))
  }
  // Comes after a release as well as after a drag that the browser took away.
  const end = (e: PointerEvent) => {
    const d = drag.current
    if (!d || d.id !== e.pointerId) return
    drag.current = null
    if (!remember || (!d.now.x && !d.now.y)) return
    // Once it was moved, it has a place of its own, which resizing at the left or top changes too.
    const free = d.edge === 'move' || kept.x !== undefined, next: Kept = { ...kept, ...(d.now.x ? { width: Math.round(d.now.x.size), ...(free ? { x: Math.round(d.now.x.start) } : {}) } : {}), ...(d.now.y ? { height: Math.round(d.now.y.size), ...(free ? { y: Math.round(d.now.y.start) } : {}) } : {}) }
    setKept(next); write(remember, next)
  }

  const own: CSSProperties = { ...style }
  if (!narrow) {
    // The place is given in pixels of the screen, and an enlarged card must not reach beyond it.
    if (zoom !== 1) {
      for (const k of ['left', 'top', 'bottom', 'maxHeight'] as const) { const v = own[k]; if (typeof v === 'number') own[k] = v / zoom }
      if (typeof style?.left === 'number') own.maxWidth = (width - style.left - MARGIN) / zoom
    }
    if (kept.width) own.width = `min(${kept.width}px, calc(100vw - 28px))`
    if (kept.height) own.height = `min(${kept.height}px, calc(100dvh - 28px))`
    if (spans.x) { const x = fitSpan(spans.x, width); Object.assign(own, { left: x.start / zoom, right: 'auto', width: x.size / zoom, maxWidth: 'none' }) }
    if (spans.y) { const y = fitSpan(spans.y, height); Object.assign(own, { top: y.start / zoom, bottom: 'auto', height: y.size / zoom, maxHeight: 'none' }) }
  }
  // The pointer is held by the window itself, so that it gets every move and the end.
  const grab = (e: PointerEvent<HTMLElement>) => { onPointerDown?.(e); const t = e.target as Element; if (handle && !narrow && t.closest(handle) && !t.closest(BUSY)) down('move')(e) }
  return <Tag {...rest} ref={el as Ref<never>} style={own} onPointerDown={grab} onPointerMove={handle ? move : undefined} onLostPointerCapture={handle ? end : undefined}>
    {children}
    {!narrow && EDGES.map(edge => <div key={edge} className={`resize ${edge}`} aria-hidden="true" onPointerDown={down(edge)} onPointerMove={move} onLostPointerCapture={end} onClick={e => e.stopPropagation()} />)}
  </Tag>
}
