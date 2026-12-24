import type { Stroke } from '../lib/types'
import { openFile } from '../lib/sync'

/*
 * Pictures on the paper. A picture is kept in the ink of its page like a stroke, so it syncs, moves and is undone the
 * same way. The stroke only names the file; here the files are opened once and kept ready for drawing.
 */
type Shown = { pic?: ImageBitmap | HTMLImageElement; wait?: Promise<void>; failed?: number }
const all = new Map<string, Shown>(), subs = new Set<() => void>()
const AGAIN = 5000
/** Runs when a picture that was missing can be drawn. */
export const onPicture = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }

/** Decodes a picture, also in browsers that cannot do it the quick way. */
export async function decode(blob: Blob): Promise<ImageBitmap | HTMLImageElement> {
  try { return await createImageBitmap(blob, { imageOrientation: 'from-image' }) } catch {
    const url = URL.createObjectURL(blob), img = new Image()
    img.src = url
    try { await img.decode() } finally { setTimeout(() => URL.revokeObjectURL(url), 1000) }
    return img
  }
}
function open(sha: string): Shown {
  let s = all.get(sha)
  if (!s) all.set(sha, (s = {}))
  // Another device may still be sending it, so a picture that is not there yet is asked for again.
  if (s.pic || s.wait || (s.failed && Date.now() - s.failed < AGAIN)) return s
  const me = s
  me.wait = openFile(sha).then(decode).then(pic => { me.pic = pic; me.failed = undefined }, () => { me.failed = Date.now(); if (subs.size) setTimeout(() => subs.forEach(f => f()), AGAIN + 100) }).finally(() => { me.wait = undefined; if (me.pic) subs.forEach(f => f()) })
  return me
}
export function paintPicture(c: CanvasRenderingContext2D, s: Stroke) {
  const [x0, y0, , x1, y1] = s.p.map(v => v / 10), o = open(s.img ?? '')
  if (o.pic) { c.imageSmoothingQuality = 'high'; c.drawImage(o.pic, x0, y0, x1 - x0, y1 - y0); return }
  c.fillStyle = '#e3e8f0'; c.fillRect(x0, y0, x1 - x0, y1 - y0)
  c.fillStyle = '#55607a'; c.font = '600 18px system-ui, sans-serif'; c.fillText(o.failed ? 'This picture is not on this device yet' : 'Loading the picture', x0 + 14, y0 + 30, Math.max(20, x1 - x0 - 28))
}
/** Before a page becomes one image for the AI or a PDF, its pictures have to be there. */
export async function picturesReady(strokes: Stroke[]) { await Promise.all(strokes.filter(s => s.t === 'image').map(s => open(s.img ?? '').wait)) }
