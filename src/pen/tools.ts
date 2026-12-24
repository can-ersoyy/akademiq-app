import { useSyncExternalStore } from 'react'
import type { Nib } from '../lib/types'

export type PenKind = 'ink' | Exclude<Nib, 'line'>
export type ShapeKind = 'line' | 'arrow' | 'box' | 'ellipse' | 'axes'
export interface PenPreset { nib: PenKind; color: string; width: number }
export interface Tools {
  tool: 'pen' | 'marker' | 'eraser' | 'lasso' | 'shape'
  nib: PenKind
  /** Pens that the person put together, one tap away. */
  pens: PenPreset[]
  shape: ShapeKind
  /** The highlighter draws straight lines only. */
  markerStraight: boolean
  /** The eraser leaves everything but the highlighter alone. */
  eraseMarker: boolean
  /** Long lines that are almost straight become straight by themselves. */
  autoLine: boolean
  /** Holding the pen still at the end turns the stroke into a clean shape. */
  holdShape: boolean
  /** The hand that holds the pen. */
  hand: 'right' | 'left'
  /** One finger does nothing once a pen is in use, two move the page. */
  strictPalm: boolean
  /** Two fingers tap: undo. Three: redo. */
  tapUndo: boolean
  color: string
  width: number
  markerColor: string
  markerWidth: number
  eraserSize: number
  eraseWhole: boolean
  pressErase: boolean
  /** Pressure from 0 to 1 at which the pen turns into the eraser. */
  pressLevel: number
  finger: boolean
  paper: 'grid' | 'lines' | 'dots' | 'blank'
}
const start: Tools = {
  tool: 'pen', color: '#1b2a6b', width: 2.6, markerColor: '#ffd500', markerWidth: 18, eraserSize: 14,
  eraseWhole: false, pressErase: true, pressLevel: 0.8, finger: false, paper: 'grid',
  nib: 'ink', pens: [], shape: 'line', markerStraight: false, eraseMarker: false, autoLine: true, holdShape: true, hand: 'right', strictPalm: false, tapUndo: false,
}
let state: Tools = start
try { state = { ...start, ...JSON.parse(localStorage.getItem('akademiq-tools') ?? '{}'), tool: 'pen' } } catch { /* private mode */ }
const subs = new Set<() => void>()
export const tools = () => state
export function setTools(t: Partial<Tools>) {
  state = { ...state, ...t }
  try { localStorage.setItem('akademiq-tools', JSON.stringify(state)) } catch { /* private mode */ }
  subs.forEach(f => f())
}
export const onTools = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const useTools = () => useSyncExternalStore(onTools, tools)
