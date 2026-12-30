import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { chatState, closeChat, onChat } from '../lib/chat'
import * as db from '../lib/db'
import { onScratch, openScratch, scratchKey, scratchOf, scratchState, SHEET } from '../lib/scratch'
import { padStyle, readSeat } from '../lib/seat'
import type { Surface } from '../pen/surface'
import { setTools, tools, useTools } from '../pen/tools'
import { useLive } from './hooks'
import { FingerAsk, useSwipeDown } from './Phone'
import { Resizable } from './Resizable'
import { Board } from './Study'
import { Icon, IconButton } from './kit'
import './scratch.css'

const kept = () => { try { return readSeat(localStorage.getItem('akademiq-aka-page'), innerHeight) } catch { return null } }

/** The bubble under aka, and the small sheet for side calculations behind it. */
export function Scratch({ route }: { route: string }) {
  const s = useSyncExternalStore(onScratch, scratchState), chat = useSyncExternalStore(onChat, chatState).open, courseId = scratchOf(route)
  const known = useLive(async () => { const c = courseId ? await db.get('course', courseId) : undefined; return c && !c.deleted ? c.id : '' }, ['course'], [courseId])
  const [first] = useState(kept), seat = s.seat ?? first ?? { x: 1, y: 1 }, right = seat.x >= 0.5, here = !!courseId && known === courseId
  // On a phone both are sheets at the bottom, so there is only one at a time.
  useEffect(() => { if (chat && innerWidth <= 600) openScratch(false) }, [chat])
  // The end of the page can be moved out from under the bubble, and on a phone also from under the sheet.
  useEffect(() => { if (!here) return; const r = document.documentElement; r.style.setProperty('--pad-room', s.open && innerWidth <= 600 ? 'calc(48dvh + 1rem)' : '76px'); return () => { r.style.removeProperty('--pad-room') } }, [here, s.open])
  if (!here) return null
  return <>
    {!chat && <button className="pad-bubble" aria-expanded={s.open} aria-label="Scratchpad for side calculations" title="Scratchpad" style={padStyle(seat)} onClick={() => openScratch(!s.open)}><Icon name="pen" size={22} /></button>}
    {s.open && <Pad key={courseId} courseId={courseId} side={right !== chat ? 'right' : 'left'} beside={!chat} />}
  </>
}

function Pad({ courseId, side, beside }: { courseId: string; side: 'left' | 'right'; /** The bubbles are there, and stay free. */ beside: boolean }) {
  const t = useTools(), surface = useRef<Surface | null>(null), [hist, setHist] = useState({ undo: false, redo: false }), [phone] = useState(() => innerWidth <= 600)
  const pages = useMemo(() => [{ key: scratchKey(courseId), ...SHEET }], [courseId]), close = () => openScratch(false), swipe = useSwipeDown(close)
  const [used, setUsed] = useState(false)
  useEffect(() => { let live = true; const look = () => void db.get('ink', scratchKey(courseId)).then(r => { if (live) setUsed(!!r?.strokes.length) }, () => {}); look(); const off = db.onChange((k, id) => { if (k === 'ink' && id === scratchKey(courseId)) look() }); return () => { live = false; off() } }, [courseId])
  // The lasso or a shape chosen at the desk has no button here.
  useEffect(() => { if (!['pen', 'eraser'].includes(tools().tool)) setTools({ tool: 'pen' }) }, [])
  return <Resizable as="aside" min={{ width: 300, height: 260 }} handle=".pad > header" remember="akademiq-pad-size" className={`pad ${side}${beside ? ' beside' : ''}`} role="dialog" aria-label="Scratchpad" onKeyDown={e => { if (e.key === 'Escape') close() }}>
    <header {...(phone ? swipe : { title: 'Drag to move' })}>
      <IconButton label="Pen" icon="pen" aria-pressed={t.tool === 'pen'} onClick={() => setTools({ tool: 'pen' })} />
      <IconButton label="Eraser" icon="eraser" aria-pressed={t.tool === 'eraser'} onClick={() => setTools({ tool: 'eraser' })} />
      <span className="grow" />
      <IconButton label="Undo" icon="undo" disabled={!hist.undo} onClick={() => surface.current?.undo()} />
      <IconButton label="Redo" icon="redo" disabled={!hist.redo} onClick={() => surface.current?.redo()} />
      <IconButton label="Clear the sheet" icon="trash" disabled={!used} onClick={() => surface.current?.clear()} />
      <IconButton label="Close" icon="close" onClick={close} />
    </header>
    <FingerAsk />
    <Board label="Paper for side calculations" pages={pages} courseId={courseId} resetKey={courseId} onReady={s => { surface.current = s }} onHistory={setHist} onWrote={() => setUsed(true)} />
  </Resizable>
}
