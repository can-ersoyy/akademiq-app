/** Where the bubble of aka sits: its share of the free room, 0 at the left and top, 1 at the right and bottom. So it stays on every screen, however that is turned or resized. */
export interface Seat { x: number; y: number }
/** Size of the bubble, and the room that stays around it. The same as in chat.css. */
export const BUBBLE = 58, EDGE = 14
const SPAN = BUBBLE + 2 * EDGE
/** The smaller bubble of the scratchpad and the gap above it. aka keeps this room free, so that it always fits under it. */
export const PAD = 46, GAP = 10
const TALL = SPAN + GAP + PAD
const part = (v: number) => Math.min(1, Math.max(0, v))

/** The seat for a bubble whose top left corner is at this point. */
export const seatAt = (left: number, top: number, room: { width: number; height: number }): Seat => ({ x: part((left - EDGE) / Math.max(1, room.width - SPAN)), y: part((top - EDGE) / Math.max(1, room.height - TALL)) })
export const nudged = (s: Seat, dx: number, dy: number): Seat => ({ x: part(s.x + dx), y: part(s.y + dy) })
/** The same as CSS, so that it follows the window by itself. */
export const seatStyle = ({ x, y }: Seat) => ({ left: `calc(${EDGE}px + ${x} * (100% - ${SPAN}px))`, top: `calc(${EDGE}px + ${y} * (100dvh - ${TALL}px))` })
/** The place of the scratchpad: centred under aka. */
export const padStyle = ({ x, y }: Seat) => ({ left: `calc(${EDGE + (BUBBLE - PAD) / 2}px + ${x} * (100% - ${SPAN}px))`, top: `calc(${EDGE + BUBBLE + GAP}px + ${y} * (100dvh - ${TALL}px))` })

/** Reads a seat that was kept. Earlier versions knew only the side and the height of the middle. */
export function readSeat(text: string | null, height: number): Seat | null {
  let v: { x?: unknown; y?: unknown; right?: unknown } | null
  try { v = JSON.parse(text ?? '') } catch { return null }
  if (!v || typeof v.y !== 'number' || !Number.isFinite(v.y)) return null
  if (typeof v.x === 'number' && Number.isFinite(v.x)) return { x: part(v.x), y: part(v.y) }
  return typeof v.right === 'boolean' ? { x: v.right ? 1 : 0, y: seatAt(0, v.y * height - BUBBLE / 2, { width: 0, height }).y } : null
}
