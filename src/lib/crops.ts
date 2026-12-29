import * as db from './db'
import { syncSoon } from './sync'
import type { Crop, Source } from './types'
import type { Edge } from './resize'

/*
 * Figures are cut out of the slides by a box that the AI chose, and that box is sometimes wrong. What the person changes
 * is kept beside the text and never in it: so a translation and the steps of a topic, which name the same box, show the
 * same cut, and none of them counts as changed.
 */

/** Top, left, bottom, right, from 0 to 1000 of the page. */
export type Box = [number, number, number, number]
export const WHOLE: Box = [0, 0, 1000, 1000]
/** No side of a cut gets smaller than this. */
export const LEAST = 30
/** How wide a figure can be, in percent of the text. */
export const NARROWEST = 20

const clamp = (v: number, low: number, high: number) => Math.max(low, Math.min(high, v))

/** The name of a figure: its page and the box that stands in the text. */
export const cropKey = (src: Source, box: Box) => `${src.sha}:${src.page}:${box.join()}`
/** What is shown of a box from the AI: a little more, because models tend to cut too tight. */
export const withMargin = ([y0, x0, y1, x1]: Box): Box => [Math.max(0, y0 - 10), Math.max(0, x0 - 12), Math.min(1000, y1 + 10), Math.min(1000, x1 + 12)]
/** The width in the text that fits a cut, as long as the person did not choose one. */
export const autoWidth = (b: Box) => Math.min(100, (b[3] - b[1]) / 8)
export const chosenWidth = (percent: number) => Math.round(clamp(percent, NARROWEST, 100))

/** The box after an edge or the whole of it was dragged, in thousandths of the page. */
export function dragCrop([y0, x0, y1, x1]: Box, edge: Edge | 'move', dx: number, dy: number): Box {
  if (edge === 'move') {
    const x = clamp(dx, -x0, 1000 - x1), y = clamp(dy, -y0, 1000 - y1)
    return [y0 + y, x0 + x, y1 + y, x1 + x]
  }
  return [
    edge.includes('n') ? clamp(y0 + dy, 0, Math.max(0, y1 - LEAST)) : y0, edge.includes('w') ? clamp(x0 + dx, 0, Math.max(0, x1 - LEAST)) : x0,
    edge.includes('s') ? clamp(y1 + dy, Math.min(1000, y0 + LEAST), 1000) : y1, edge.includes('e') ? clamp(x1 + dx, Math.min(1000, x0 + LEAST), 1000) : x1,
  ]
}

/** Keeps a change of one figure. null: it goes back to how it came. */
export async function saveCrop(courseId: string, key: string, change: Omit<Crop, 'at'> | null) {
  await db.update('crop', courseId, old => ({ id: courseId, courseId, figures: { ...old?.figures, [key]: change ? { ...old?.figures[key], ...change, at: Date.now() } : { at: Date.now() } } }))
  syncSoon()
}
