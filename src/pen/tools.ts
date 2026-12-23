import { useSyncExternalStore } from 'react'

export interface Tools {
  tool: 'pen' | 'marker' | 'eraser' | 'lasso'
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
  paper: 'grid' | 'lines' | 'blank'
}
const start: Tools = {
  tool: 'pen', color: '#1b2a6b', width: 2.6, markerColor: '#ffd500', markerWidth: 18, eraserSize: 14,
  eraseWhole: false, pressErase: true, pressLevel: 0.8, finger: false, paper: 'grid',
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
