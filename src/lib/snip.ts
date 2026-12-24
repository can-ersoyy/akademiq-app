/** Takes a picture of a part of the screen, inside the app. Browsers on tablets and phones offer no way to do that themselves. */
export interface Rect { x: number; y: number; w: number; h: number }
export function within(r: Rect, b: { left: number; top: number; right: number; bottom: number }): Rect | null {
  const x = Math.max(r.x, b.left), y = Math.max(r.y, b.top), w = Math.min(r.x + r.w, b.right) - x, h = Math.min(r.y + r.h, b.bottom) - y
  return w > 8 && h > 8 ? { x, y, w, h } : null
}
export async function snip(want: Rect): Promise<Blob> {
  const cx = want.x + want.w / 2, cy = want.y + want.h / 2
  const at = [...document.querySelectorAll<HTMLElement>('.panes .surface, .panes .read')].find(e => { const b = e.getBoundingClientRect(); return cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom && e.checkVisibility?.({ visibilityProperty: true }) !== false })
  const b = at?.getBoundingClientRect(), r = b && within(want, b)
  if (!at || !b || !r) throw new Error('nothing')
  let cv: HTMLCanvasElement
  if (at.classList.contains('surface')) {
    // The lower layer holds pages and ink, the upper one only what is being drawn or selected.
    const from = at.querySelector<HTMLCanvasElement>('canvas.surface-layer')!, k = from.width / b.width
    cv = document.createElement('canvas'); cv.width = Math.round(r.w * k); cv.height = Math.round(r.h * k)
    const c = cv.getContext('2d')!
    c.fillStyle = '#fff'; c.fillRect(0, 0, cv.width, cv.height); c.drawImage(from, Math.round((r.x - b.left) * k), Math.round((r.y - b.top) * k), cv.width, cv.height, 0, 0, cv.width, cv.height)
  } else {
    const { domToCanvas } = await import('modern-screenshot'), z = (at as HTMLElement & { currentCSSZoom?: number }).currentCSSZoom ?? 1
    const x = (r.x - b.left) / z + at.scrollLeft, y = (r.y - b.top) / z + at.scrollTop
    cv = await domToCanvas(at, {
      width: r.w / z, height: r.h / z, scale: Math.max(2, devicePixelRatio || 1) * z, backgroundColor: getComputedStyle(at).backgroundColor,
      style: { width: `${at.clientWidth}px`, height: `${at.scrollHeight}px`, maxWidth: 'none', maxHeight: 'none', overflow: 'visible', margin: '0', zoom: '1', transform: `translate(${-x}px,${-y}px)`, transformOrigin: '0 0' },
      features: { restoreScrollPosition: false },
      // What lies below the picture cannot be seen in it, and leaving it out moves nothing.
      filter: n => !(n instanceof HTMLElement) || n === at || n.getBoundingClientRect().top <= want.y + want.h,
    })
  }
  const blob = await new Promise<Blob | null>(ok => cv.toBlob(ok, 'image/png'))
  if (!blob) throw new Error('nothing')
  return blob
}
