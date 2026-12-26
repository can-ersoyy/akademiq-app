/** The geometry of windows that are resized at their edges. All numbers are pixels on the screen. */

/** One axis of a window: where it begins and how long it is. */
export interface Span { start: number; size: number }
export interface Size { width: number; height: number }
/** Only the axes that were dragged. The other one keeps following its content and its anchor. */
export interface Spans { x?: Span; y?: Span }
export type Edge = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se'

export const EDGES: Edge[] = ['n', 's', 'e', 'w', 'nw', 'ne', 'sw', 'se']
/** The room that always stays between a window and the end of the screen. */
export const MARGIN = 8
/** Up to this width, windows are sheets at the bottom of the screen. The same as in the CSS. */
export const NARROW = 600

const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v))

/** Moves one end of a span, `side` -1 the start and 1 the end. The other end stays where it is. */
export function resizeSpan({ start, size }: Span, side: -1 | 1, by: number, min: number, room: number): Span {
  // What is already smaller than the minimum may stay so, but not shrink further.
  const end = start + size, least = Math.min(min, size)
  if (side > 0) return { start, size: Math.max(least, Math.min(room - MARGIN, end + by) - start) }
  const to = Math.min(end - least, Math.max(MARGIN, start + by))
  return { start: to, size: end - to }
}

/** Brings a span back onto a screen that became smaller. */
export function fitSpan({ start, size }: Span, room: number): Span {
  const fit = Math.min(size, Math.max(0, room - 2 * MARGIN))
  return { start: clamp(start, MARGIN, Math.max(MARGIN, room - MARGIN - fit)), size: fit }
}

/** The window `from` after its edge was dragged by `dx` and `dy`. */
export function resizeBox(from: { x: Span; y: Span }, edge: Edge, dx: number, dy: number, min: Size, room: Size): Spans {
  const x = edge.includes('w') ? -1 : edge.includes('e') ? 1 : 0, y = edge.includes('n') ? -1 : edge.includes('s') ? 1 : 0
  return {
    ...(x ? { x: fitSpan(resizeSpan(from.x, x, dx, min.width, room.width), room.width) } : {}),
    ...(y ? { y: fitSpan(resizeSpan(from.y, y, dy, min.height, room.height), room.height) } : {}),
  }
}

/** Reads a size that was kept. Anything that is no usable number is left out, and nothing is below the minimum. */
export function readSize(text: string | null, min: Size): Partial<Size> {
  let v: unknown
  try { v = JSON.parse(text ?? '') } catch { return {} }
  const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>, out: Partial<Size> = {}
  for (const k of ['width', 'height'] as const) { const n = o[k]; if (typeof n === 'number' && Number.isFinite(n) && n > 0) out[k] = Math.max(min[k], Math.round(n)) }
  return out
}

/** The window `from` after it was dragged as a whole. */
export const moveBox = (from: { x: Span; y: Span }, dx: number, dy: number, room: Size): Required<Spans> => ({ x: fitSpan({ ...from.x, start: from.x.start + dx }, room.width), y: fitSpan({ ...from.y, start: from.y.start + dy }, room.height) })

/** A size that was kept, and the place if the window was moved. */
export interface Kept extends Partial<Size> { x?: number; y?: number }
export function readBox(text: string | null, min: Size): Kept {
  const size = readSize(text, min)
  if (!size.width || !size.height) return size
  const { x, y } = JSON.parse(text!) as { x?: unknown; y?: unknown }
  return typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y) ? { ...size, x, y } : size
}
