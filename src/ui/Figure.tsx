import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react'
import * as db from '../lib/db'
import { autoWidth, chosenWidth, cropKey, dragCrop, NARROWEST, saveCrop, WHOLE, withMargin, type Box } from '../lib/crops'
import { pdfOf } from '../lib/pdf'
import { EDGES, type Edge } from '../lib/resize'
import type { Source } from '../lib/types'
import { useLive } from './hooks'
import { Button, Dialog, IconButton, Notice, Row } from './kit'
import './figure.css'

/** Draws a part of a page. It is drawn aside first, so that two drawings never meet on one canvas. */
function draw(src: Source, box: Box, wide: number, canvas: () => HTMLCanvasElement | null, sized: (ratio: number) => void) {
  let live = true, stop = () => {}
  const run = async () => {
    const page = await (await pdfOf(src.sha)).getPage(src.page), v = page.getViewport({ scale: 1 })
    const x = (box[1] / 1000) * v.width, y = (box[0] / 1000) * v.height, w = ((box[3] - box[1]) / 1000) * v.width, h = ((box[2] - box[0]) / 1000) * v.height
    if (!live) return
    sized(w / h)
    const scale = Math.min(4, wide / w), next = document.createElement('canvas')
    next.width = Math.max(1, Math.round(w * scale)); next.height = Math.max(1, Math.round(h * scale))
    const task = page.render({ canvas: next, viewport: page.getViewport({ scale, offsetX: -x * scale, offsetY: -y * scale }) }); stop = () => task.cancel()
    await task.promise
    const c = canvas()
    if (!live || !c) return
    c.width = next.width; c.height = next.height; c.getContext('2d')!.drawImage(next, 0, 0); next.width = 0
  }
  return { done: run().catch(e => { if (live) throw e }), end: () => { live = false; stop() } }
}

/** The width of a figure on the screen, and that of the text around it. */
function measure(fig: HTMLElement) {
  const p = fig.parentElement!, c = getComputedStyle(p), out = p.getBoundingClientRect().width
  return { from: fig.getBoundingClientRect().width, room: Math.max(1, out * (1 - (parseFloat(c.paddingLeft) + parseFloat(c.paddingRight)) / p.offsetWidth)) }
}

/** A figure cut out of a page of the course. With `edit`, the person can change its size and what is cut out. */
export function Figure({ alt, src, box, course, edit }: { alt: string; src: Source; box: Box; course?: string; edit?: boolean }) {
  const cv = useRef<HTMLCanvasElement>(null), fig = useRef<HTMLElement>(null), drag = useRef<{ id: number; x: number; from: number; room: number } | null>(null)
  const [ratio, setRatio] = useState(0), [bad, setBad] = useState(false), [open, setOpen] = useState(false), [now, setNow] = useState<number | null>(null)
  const key = cropKey(src, box), saved = useLive(async () => ({ crop: course ? (await db.get('crop', course))?.figures[key] : undefined }), ['crop'], [course, key])
  const cut = saved?.crop?.box ?? withMargin(box), at = cut.join(), ready = !!saved
  useEffect(() => {
    if (!ready) return
    setBad(false)
    const d = draw(src, cut, 1500, () => cv.current, setRatio)
    d.done.catch(() => setBad(true))
    return d.end
    // eslint-disable-next-line
  }, [src.sha, src.page, at, ready])
  const kept = saved?.crop?.w, own = now ?? kept, width = own ?? autoWidth(cut), can = !!edit && !!course && ratio > 0 && !bad
  // The new width stays on the screen until the saved one arrives.
  useEffect(() => setNow(null), [saved])
  const keep = (w: number) => { setNow(w); void saveCrop(course!, key, { w }).catch(() => setNow(null)) }
  const down = (e: PointerEvent<HTMLElement>) => {
    if (e.button || drag.current || !fig.current) return
    e.preventDefault(); e.stopPropagation(); e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id: e.pointerId, x: e.clientX, ...measure(fig.current) }
  }
  // The figure stands in the middle, so it grows on both sides. The corner stays under the finger.
  const move = (e: PointerEvent) => { const d = drag.current; if (d?.id === e.pointerId) setNow(chosenWidth((100 * (d.from + 2 * (e.clientX - d.x))) / d.room)) }
  const up = (e: PointerEvent) => { if (drag.current?.id !== e.pointerId) return; const moved = Math.abs(e.clientX - drag.current.x) > 2; drag.current = null; if (moved && now !== null) keep(now); else setNow(null) }
  const press = (e: KeyboardEvent) => { const d = /^Arrow(Right|Up)$/.test(e.key) ? 5 : /^Arrow(Left|Down)$/.test(e.key) ? -5 : 0; if (d && fig.current) { e.preventDefault(); e.stopPropagation(); const m = measure(fig.current); keep(chosenWidth(own === undefined ? (100 * m.from) / m.room + d : own + d)) } }
  return <figure ref={fig} className="fig" style={ratio ? { width: `${width}%`, ...(own !== undefined ? { minWidth: 0 } : {}) } : undefined}>
    <canvas ref={cv} role="img" aria-label={alt} style={ratio ? { aspectRatio: `${ratio}` } : undefined} />
    {can && <><IconButton type="button" className="fig-crop" label="Change what is cut out" icon="crop" size={18} onClick={() => setOpen(true)} />
      <span className="fig-size" dir="ltr" role="slider" tabIndex={0} aria-label="Size of the figure" title="Drag to change the size" aria-valuemin={NARROWEST} aria-valuemax={100} aria-valuenow={Math.round(width)} aria-valuetext={`${Math.round(width)} percent of the text`} onPointerDown={down} onPointerMove={move} onLostPointerCapture={up} onKeyDown={press} /></>}
    {bad && <figcaption>This figure could not be loaded: {alt}</figcaption>}
    {open && <CropDialog src={src} start={cut} changed={!!saved?.crop?.box || kept !== undefined} onClose={() => setOpen(false)} onSave={b => saveCrop(course!, key, b && { box: b })} />}
  </figure>
}

function CropDialog({ src, start, changed, onSave, onClose }: { src: Source; start: Box; changed: boolean; /** null: back to how it came. */ onSave: (box: Box | null) => Promise<void>; onClose: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null), sheet = useRef<HTMLDivElement>(null), drag = useRef<{ id: number; edge: Edge | 'move'; x: number; y: number; from: Box } | null>(null)
  const [box, setBox] = useState(start), [ratio, setRatio] = useState(0), [note, setNote] = useState('')
  useEffect(() => {
    const d = draw(src, WHOLE, 1600, () => cv.current, setRatio)
    d.done.catch(() => setNote('This page could not be shown.'))
    return d.end
    // eslint-disable-next-line
  }, [src.sha, src.page])
  const down = (edge: Edge | 'move') => (e: PointerEvent<HTMLElement>) => {
    e.stopPropagation()
    if (e.button || drag.current) return
    e.currentTarget.setPointerCapture(e.pointerId)
    drag.current = { id: e.pointerId, edge, x: e.clientX, y: e.clientY, from: box }
  }
  const move = (e: PointerEvent) => {
    const d = drag.current, r = sheet.current?.getBoundingClientRect()
    if (d?.id === e.pointerId && r) setBox(dragCrop(d.from, d.edge, (1000 * (e.clientX - d.x)) / r.width, (1000 * (e.clientY - d.y)) / r.height))
  }
  const up = (e: PointerEvent) => { if (drag.current?.id === e.pointerId) drag.current = null }
  const press = (e: KeyboardEvent) => {
    const dx = e.key === 'ArrowRight' ? 10 : e.key === 'ArrowLeft' ? -10 : 0, dy = e.key === 'ArrowDown' ? 10 : e.key === 'ArrowUp' ? -10 : 0
    if (dx || dy) { e.preventDefault(); setBox(b => dragCrop(b, e.shiftKey ? 'se' : 'move', dx, dy)) }
  }
  const save = (b: Box | null) => void onSave(b && (b.map(Math.round) as Box)).then(onClose, () => setNote('This could not be saved. Try again.'))
  const place = { top: `${box[0] / 10}%`, left: `${box[1] / 10}%`, width: `${(box[3] - box[1]) / 10}%`, height: `${(box[2] - box[0]) / 10}%` }
  return <Dialog title="Change what is cut out" wide onClose={onClose}>
    <p className="fine">Drag the edges or corners of the frame, or move it as a whole.</p>
    <div ref={sheet} className="crop-page" dir="ltr" style={{ '--ratio': ratio || 1.4 } as React.CSSProperties}>
      <canvas ref={cv} role="img" aria-label={`Page ${src.page}`} />
      {ratio > 0 && <><div className="crop-shade" aria-hidden="true"><i style={place} /></div>
        <div className="crop-box" style={place} role="group" tabIndex={0} aria-label="Frame. Arrow keys move it, with Shift they change its size." onPointerDown={down('move')} onPointerMove={move} onLostPointerCapture={up} onKeyDown={press}>
          {EDGES.map(e => <span key={e} className={`crop-edge ${e}`} aria-hidden="true" onPointerDown={down(e)} onPointerMove={move} onLostPointerCapture={up} />)}
        </div></>}
    </div>
    {note && <Notice as="p" error role="alert">{note}</Notice>}
    <Row><Button variant="primary" disabled={!ratio} onClick={() => save(box)}>Save</Button><Button disabled={!ratio} onClick={() => setBox(WHOLE)}>Whole page</Button>{changed && <Button variant="text" onClick={() => save(null)}>Back to the original</Button>}</Row>
  </Dialog>
}
