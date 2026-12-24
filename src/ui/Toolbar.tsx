import { useState, type ReactNode } from 'react'
import { setTools, useTools } from '../pen/tools'
import { PenSettings } from './Settings'
import { MyPens, PenBox, penName, ShapePicker } from './Pens'
import { Button, Dialog, Icon, IconButton } from './kit'

export const INKS = ['#1b2a6b', '#14171f', '#c4162a', '#0a7a4b', '#7a3db8']
/** All colours of the pen box. The toolbar shows the first five. */
export const ALL_INKS = [...INKS, '#0f7c8a', '#d6336c', '#8a5a2b', '#6b7280']
export const MARKS = ['#ffd500', '#7be07b', '#ff9ec4', '#8fd3ff']
const NAMES: Record<string, string> = { '#1b2a6b': 'Blue', '#14171f': 'Black', '#c4162a': 'Red', '#0a7a4b': 'Green', '#7a3db8': 'Purple', '#0f7c8a': 'Teal', '#d6336c': 'Magenta', '#8a5a2b': 'Brown', '#6b7280': 'Grey', '#ffd500': 'Yellow', '#7be07b': 'Light green', '#ff9ec4': 'Pink', '#8fd3ff': 'Light blue' }
export const colourName = (c: string) => NAMES[c] ?? 'Own colour'

export function Toolbar({ canUndo, canRedo, onUndo, onRedo, onFit, extra }: { /** More buttons, for pages that can keep more than writing. */ extra?: ReactNode; canUndo: boolean; canRedo: boolean; onUndo: () => void; onRedo: () => void; onFit: () => void }) {
  const t = useTools()
  const [settings, setSettings] = useState(false)
  const [box, setBox] = useState(false)
  const pen = t.tool === 'pen' || t.tool === 'shape', mark = t.tool === 'marker'
  return <div className="toolbar" role="toolbar" aria-label="Writing tools">
    <div className="group">
      {([['pen', 'Pen'], ['marker', 'Highlighter'], ['eraser', 'Eraser'], ['shape', 'Shapes: line, arrow, rectangle, circle, axes'], ['lasso', 'Lasso: circle writing to move, copy or delete it']] as const).map(([k, name]) => <IconButton label={name} icon={k} key={k} aria-pressed={t.tool === k} onClick={() => setTools({ tool: k })} />)}
    </div>
    {t.tool === 'pen' && <button className="pen-now" aria-haspopup="dialog" title="Choose the pen" onClick={() => setBox(true)}>{penName(t.nib)}<Icon name="down" size={16} /></button>}
    {t.tool === 'shape' && <ShapePicker />}
    <MyPens />
    {(pen || mark) && <div className="group">{(pen ? INKS.includes(t.color) ? INKS : [...INKS, t.color] : MARKS).map(c => <button key={c} className="dot" aria-label={colourName(c)} title={colourName(c)} aria-pressed={(pen ? t.color : t.markerColor) === c} style={{ '--c': c } as React.CSSProperties} onClick={() => setTools(pen ? { color: c } : { markerColor: c })} />)}</div>}
    {t.tool !== 'lasso' && <label className="size" title="Size"><input type="range" aria-label="Size" min={pen ? 1 : mark ? 8 : 6} max={pen ? 12 : mark ? 40 : 44} step={pen ? 0.2 : 1} value={pen ? t.width : mark ? t.markerWidth : t.eraserSize} onChange={e => { const v = Number(e.target.value); setTools(pen ? { width: v } : mark ? { markerWidth: v } : { eraserSize: v }) }} /></label>}
    {mark && <Button variant="text" aria-pressed={t.markerStraight} onClick={() => setTools({ markerStraight: !t.markerStraight })}>Straight</Button>}
    <span className="grow" />
    {extra && <div className="group" role="group" aria-label="Add something">{extra}</div>}
    <div className="group">
      <IconButton label="Undo" icon="undo" disabled={!canUndo} onClick={onUndo} />
      <IconButton label="Redo" icon="redo" disabled={!canRedo} onClick={onRedo} />
      <IconButton label="Fit to width" icon="fit" onClick={onFit} />
      <IconButton label="Pen settings" icon="sliders" onClick={() => setSettings(true)} />
    </div>
    {box && <Dialog title="Pen" onClose={() => setBox(false)}><PenBox /></Dialog>}
    {settings && <Dialog title="Pen settings" onClose={() => setSettings(false)}><PenSettings /></Dialog>}
  </div>
}
