import { useEffect, useRef } from 'react'
import { paintStroke } from '../pen/ink'
import { setTools, useTools, type PenKind, type PenPreset, type ShapeKind } from '../pen/tools'
import type { Stroke } from '../lib/types'
import { Icon } from './bits'
import { ALL_INKS, colourName } from './Toolbar'

const KINDS: [PenKind, string][] = [['ink', 'Ink pen'], ['ball', 'Ballpoint'], ['fountain', 'Fountain pen'], ['brush', 'Brush'], ['pencil', 'Pencil'], ['dash', 'Dashed']]
export const penName = (k: PenKind) => KINDS.find(x => x[0] === k)![1]
export const SHAPES: [ShapeKind, string, string][] = [['line', 'Line', 'M4 20L20 4'], ['arrow', 'Arrow', 'M4 20L20 4M11 4h9v9'], ['box', 'Rectangle', 'M4 6h16v12H4z'], ['ellipse', 'Circle or ellipse', 'M12 5c5 0 9 3.100 9 7s-4 7-9 7-9-3.100-9-7 4-7 9-7z'], ['axes', 'Axes', 'M5 3v16h16M2.500 6L5 3l2.500 3M18 16.500l3 2.500-3 2.500']]

/** A line drawn with exactly this pen, by the same code as the paper. */
function Sample({ pen, w = 92, h = 34 }: { pen: PenPreset; w?: number; h?: number }) {
  const cv = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const c = cv.current!, d = Math.min(3, devicePixelRatio || 1), g = c.getContext('2d')!
    c.width = w * d; c.height = h * d; g.scale(d, d)
    const p: number[] = []
    for (let i = 0; i <= 40; i++) { const t = i / 40; p.push(Math.round((8 + t * (w - 16)) * 10), Math.round((h / 2 - Math.sin(t * Math.PI * 2.4) * h * 0.26) * 10), Math.round(25 + 60 * Math.sin(t * Math.PI))) }
    paintStroke(g, { id: '', t: 'pen', c: pen.color, w: Math.min(7, pen.width * 1.25), p, ...(pen.nib === 'ink' ? {} : { n: pen.nib }) } satisfies Stroke)
  }, [pen.nib, pen.color, pen.width, w, h])
  return <canvas ref={cv} className="pen-sample" style={{ width: w, height: h }} aria-hidden />
}
const same = (a: PenPreset, b: PenPreset) => a.nib === b.nib && a.color === b.color && a.width === b.width

/** The pens that the person put together, one tap away. */
export function MyPens() {
  const t = useTools(), now = { nib: t.nib, color: t.color, width: t.width }
  return t.pens.length ? <div className="group my-pens" role="group" aria-label="My pens">{t.pens.map((p, i) => <button key={i} className="pen-slot" aria-label={`${penName(p.nib)}, ${colourName(p.color)}, size ${p.width}`} title={penName(p.nib)} aria-pressed={t.tool === 'pen' && same(p, now)} onClick={() => setTools({ tool: 'pen', ...p })}><Sample pen={p} w={46} h={30} /></button>)}</div> : null
}

/** Everything about the pen in one place: kind, colour, size, and the own collection. */
export function PenBox() {
  const t = useTools(), now: PenPreset = { nib: t.nib, color: t.color, width: t.width }, mine = t.pens.some(p => same(p, now))
  return <div className="pen-box">
    <div className="pen-kinds" role="group" aria-label="Kind of pen">{KINDS.map(([k, name]) => <button key={k} aria-pressed={t.nib === k} onClick={() => setTools({ tool: 'pen', nib: k })}><Sample pen={{ ...now, nib: k }} /><span>{name}</span></button>)}</div>
    <div className="pen-inks" role="group" aria-label="Colour">{ALL_INKS.map(c => <button key={c} className="dot" aria-label={colourName(c)} title={colourName(c)} aria-pressed={t.color === c} style={{ '--c': c } as React.CSSProperties} onClick={() => setTools({ color: c })} />)}<label className="own-ink">Own colour<input type="color" value={t.color} onChange={e => setTools({ color: e.target.value })} /></label></div>
    <label>Size<input type="range" aria-label="Pen size" min={1} max={12} step={0.2} value={t.width} onChange={e => setTools({ width: Number(e.target.value) })} /></label>
    <div className="row">{mine ? <button onClick={() => setTools({ pens: t.pens.filter(p => !same(p, now)) })}>Remove from my pens</button> : <button disabled={t.pens.length >= 6} onClick={() => setTools({ pens: [...t.pens, now] })}><Icon name="star" size={18} />Add to my pens</button>}<span className="fine">{t.pens.length >= 6 && !mine ? 'Six pens are the most. Pick one and remove it first.' : 'Keeps this pen one tap away.'}</span></div>
  </div>
}

export function ShapePicker() {
  const t = useTools()
  return <div className="group" role="group" aria-label="Shape">{SHAPES.map(([k, name, d]) => <button key={k} className="icon" aria-label={name} title={name} aria-pressed={t.tool === 'shape' && t.shape === k} onClick={() => setTools({ tool: 'shape', shape: k })}><svg width={20} height={20} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg></button>)}</div>
}
