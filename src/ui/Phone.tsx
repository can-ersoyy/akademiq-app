import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { setTools, useTools } from '../pen/tools'
import { PenSettings } from './Settings'
import { MyPens, PenBox, ShapePicker } from './Pens'
import { colourName, INKS, MARKS } from './Toolbar'
import { Button, Check, Dialog, Icon, IconButton, Row, Segmented } from './kit'

/** Phones, upright or on their side. Tablets keep problem and paper next to each other. */
const query = matchMedia('(max-width:600px), (max-height:480px) and (pointer:coarse)')
export const usePhone = () => useSyncExternalStore(f => { query.addEventListener('change', f); return () => query.removeEventListener('change', f) }, () => query.matches)
/** Upright tablets and small windows: the bar keeps what is used all the time, the rest is in the menu. */
const small = matchMedia('(max-width:1000px)')
export const useNarrow = () => useSyncExternalStore(f => { small.addEventListener('change', f); return () => small.removeEventListener('change', f) }, () => small.matches)
export type View = 'problem' | 'work'

const ASKED = 'akademiq-finger-asked'
const asked = () => { try { return !!localStorage.getItem(ASKED) } catch { return false } }
const answered = () => { try { localStorage.setItem(ASKED, '1') } catch { /* private mode */ } }

/** Asks once whether fingers write. Someone who writes with a pen never needs the question. */
export function FingerAsk() {
  const t = useTools(), [ask, setAsk] = useState(() => !t.finger && !asked() && matchMedia('(any-pointer:coarse)').matches)
  useEffect(() => { const pen = (e: PointerEvent) => { if (e.pointerType === 'pen') { answered(); setAsk(false) } }; addEventListener('pointerdown', pen, true); return () => removeEventListener('pointerdown', pen, true) }, [])
  if (!ask || t.finger) return null
  return <div className="finger-ask"><span>Write with your finger? Two fingers then move the page.</span><Button onClick={() => { setTools({ finger: true }); answered(); setAsk(false) }}>Turn on</Button><IconButton label="No, I use a pen" icon="close" size={18} onClick={() => { answered(); setAsk(false) }} /></div>
}

/** The writing tools in one row for the thumb. Colours open above it, everything rare is in the sheet. */
export function PhoneTools({ paper, canUndo, canRedo, onUndo, onRedo, onFit }: { paper: boolean; canUndo: boolean; canRedo: boolean; onUndo: () => void; onRedo: () => void; onFit: () => void }) {
  const t = useTools(), mark = t.tool === 'marker', erase = t.tool === 'eraser'
  const [open, setOpen] = useState<'' | 'colours' | 'more'>('')
  const pick = (tool: 'pen' | 'marker', c: string) => { setTools(tool === 'pen' ? { tool, color: c } : { tool, markerColor: c }); setOpen('') }
  const dots = (tool: 'pen' | 'marker', name: string, list: string[]) => <div className="group"><span>{name}</span>{list.map(c => <button key={c} className="dot" aria-label={`${name}, ${colourName(c).toLowerCase()}`} aria-pressed={t.tool === tool && (tool === 'pen' ? t.color : t.markerColor) === c} style={{ '--c': c } as React.CSSProperties} onClick={() => pick(tool, c)} />)}</div>
  return <>
    {paper && <FingerAsk />}
    {open === 'colours' && <div className="palette"><MyPens />{dots('pen', 'Pen', INKS)}{dots('marker', 'Highlighter', MARKS)}</div>}
    <div className="phone-tools" role="toolbar" aria-label="Writing tools">
      <IconButton label={mark ? 'Highlighter' : t.tool === 'shape' ? 'Shapes' : t.tool === 'lasso' ? 'Lasso' : 'Pen'} icon={erase ? 'pen' : t.tool} aria-pressed={!erase} onClick={() => setTools({ tool: 'pen' })} />
      <IconButton label="Eraser" icon="eraser" aria-pressed={erase} onClick={() => setTools({ tool: 'eraser' })} />
      <button className="dot" aria-label="Colours" aria-expanded={open === 'colours'} style={{ '--c': mark ? t.markerColor : t.color } as React.CSSProperties} onClick={() => setOpen(open === 'colours' ? '' : 'colours')} />
      <IconButton label="Undo" icon="undo" disabled={!canUndo} onClick={onUndo} />
      <IconButton label="Redo" icon="redo" disabled={!canRedo} onClick={onRedo} />
      <IconButton label="More tools" icon="sliders" onClick={() => setOpen('more')} />
    </div>
    {open === 'more' && <Dialog title="Writing tools" onClose={() => setOpen('')}>
      <Row><ShapePicker /><Button aria-pressed={t.tool === 'lasso'} onClick={() => { setTools({ tool: 'lasso' }); setOpen('') }}><Icon name="lasso" size={18} />Lasso</Button></Row>
      {!mark && !erase && <PenBox />}
      {mark && <Check checked={t.markerStraight} onChange={e => setTools({ markerStraight: e.target.checked })}>Straight lines only</Check>}
      {(mark || erase) && <label>{mark ? 'Highlighter size' : 'Eraser size'}<input type="range" min={mark ? 8 : 6} max={mark ? 40 : 44} step={1} value={mark ? t.markerWidth : t.eraserSize} onChange={e => { const v = Number(e.target.value); setTools(mark ? { markerWidth: v } : { eraserSize: v }) }} /></label>}
      <Button onClick={() => { onFit(); setOpen('') }}><Icon name="fit" size={18} />Fit page to width</Button>
      <PenSettings />
    </Dialog>}
  </>
}

/** For someone who solves on real paper: a photo of it, help, and ticking the problem off, without touching the canvas. */
export function PaperBar({ hint, solution, done, busy, onSnap, onHint, onSolution, onDone }: { hint: boolean; solution: boolean; done: boolean; busy: boolean; onSnap: () => void; onHint: () => void; onSolution: () => void; onDone: () => void }) {
  return <div className="paper-bar" role="group" aria-label="Solving on paper">
    <Button variant="primary" onClick={onSnap}><Icon name="camera" />Snap my paper</Button>
    <Button className="hint-icon" aria-pressed={hint} disabled={busy} onClick={onHint}><Icon name="bulb" />Hint</Button>
    <Button aria-pressed={solution} onClick={onSolution}><Icon name="eye" />Solution</Button>
    <Button className="paper-done" aria-pressed={done} onClick={onDone}><Icon name="check" />{done ? 'Done' : 'Mark done'}</Button>
  </div>
}

/** Always at the bottom: switches between the problem and the paper. */
export function PhoneBottom({ view, onView, tools, children }: { view: View; onView: (v: View) => void; tools?: ReactNode; children?: ReactNode }) {
  return <footer className="phone-bottom">{tools}<div className="phone-switch"><Segmented><Button aria-pressed={view === 'problem'} onClick={() => onView('problem')}>Problem</Button><Button aria-pressed={view === 'work'} onClick={() => onView('work')}>My work</Button></Segmented><span className="grow" />{children}</div></footer>
}

/** Closes something at the bottom of the screen when its top is pulled down. */
export function useSwipeDown(close: () => void) {
  const y = useRef<number | null>(null)
  return { onPointerDown: (e: React.PointerEvent) => { y.current = e.clientY }, onPointerUp: (e: React.PointerEvent) => { if (y.current !== null && e.clientY - y.current > 36) close(); y.current = null }, onPointerCancel: () => { y.current = null } }
}
