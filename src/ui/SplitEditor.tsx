import { useEffect, useRef, useState } from 'react'
import * as db from '../lib/db'
import { pretty } from '../lib/course'
import { pdfOf } from '../lib/pdf'
import { slug } from '../lib/split'
import { syncSoon } from '../lib/sync'
import type { FileRec, Marker } from '../lib/types'
import { HomeButton } from './Main'
import { Icon } from './bits'
import { useLive } from './hooks'

/** Lets the person move, add and remove the lines where problems start. */
export function SplitEditor({ courseId, fileId }: { courseId: string; fileId: string }) {
  const file = useLive(() => db.get('file', fileId), ['file'], [fileId])
  const [marks, setMarks] = useState<Marker[] | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [n, setN] = useState(0)
  useEffect(() => { if (file && !marks) { setMarks(file.markers); void pdfOf(file.sha).then(d => setN(d.numPages)) } }, [file, marks])
  if (!file || !marks) return null
  const sorted = [...marks].sort((a, b) => a.page - b.page || a.y - b.y)
  const cur = marks.find(m => m.id === sel)
  const set = (id: string, change: Partial<Marker>) => setMarks(ms => ms!.map(m => (m.id === id ? { ...m, ...change } : m)))
  const add = (page: number, y: number) => {
    const nums = marks.filter(m => !m.skip).map(m => Number(/\d+$/.exec(m.label)?.[0] ?? 0))
    const label = String(Math.max(0, ...nums) + 1)
    let id = slug(label); while (marks.some(m => m.id === id)) id += 'x'
    setMarks([...marks, { id, label, title: '', points: null, page, y }]); setSel(id)
  }
  const save = async () => {
    // The id of a problem never changes, so handwriting stays with it even if it is renamed.
    const f = (await db.get('file', fileId)) as FileRec
    await db.put('file', { ...f, markers: sorted, bands: f.bands.length ? f.bands : Array.from({ length: n }, () => ({ top: 0, bottom: 1 })), splitByHand: true })
    syncSoon(); history.back()
  }
  return <main className="study split">
    <header className="bar"><HomeButton /><button className="icon" aria-label="Back without saving" onClick={() => history.back()}><Icon name="back" /></button><div className="where"><b>{pretty(file.name)}</b><span>Tap a page to start a problem there. Drag a line to move it.</span></div><button className="main" onClick={() => void save()}>Save problems</button></header>
    {cur && <div className="split-edit">
      {cur.skip ? <span>Nothing counts from here to the next line.</span> : <>
        <label>Number<input value={cur.label} onChange={e => set(cur.id, { label: e.target.value })} /></label>
        <label className="wide-field">Title<input value={cur.title} onChange={e => set(cur.id, { title: e.target.value })} /></label>
        <label>Points<input type="number" min="0" step="0.5" value={cur.points ?? ''} onChange={e => set(cur.id, { points: e.target.value ? Number(e.target.value) : null })} /></label></>}
      <button onClick={() => set(cur.id, { skip: !cur.skip, label: cur.skip ? cur.label || '1' : cur.label })}>{cur.skip ? 'Make it a problem' : 'Leave this part out'}</button>
      <button className="danger" onClick={() => { setMarks(marks.filter(m => m.id !== cur.id)); setSel(null) }}>Remove line</button>
    </div>}
    <div className="split-pages">{Array.from({ length: n }, (_, i) => <SplitPage key={i} sha={file.sha} page={i + 1} marks={sorted.filter(m => m.page === i + 1)} sel={sel} onSelect={setSel} onAdd={y => add(i + 1, y)} onMove={(id, y) => set(id, { y })} />)}</div>
  </main>
}

function SplitPage({ sha, page, marks, sel, onSelect, onAdd, onMove }: { sha: string; page: number; marks: Marker[]; sel: string | null; onSelect: (id: string) => void; onAdd: (y: number) => void; onMove: (id: string, y: number) => void }) {
  const box = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const io = new IntersectionObserver(async es => {
      if (!es.some(e => e.isIntersecting)) return
      io.disconnect()
      const p = await (await pdfOf(sha)).getPage(page), v = p.getViewport({ scale: 1 }), c = cv.current
      if (!c) return
      const scale = 1400 / v.width; c.width = 1400; c.height = Math.round(v.height * scale); box.current!.style.aspectRatio = `${v.width}/${v.height}`
      await p.render({ canvas: c, viewport: p.getViewport({ scale }) }).promise
    }, { rootMargin: '600px' })
    io.observe(box.current!)
    return () => io.disconnect()
  }, [sha, page])
  const y = (e: { clientY: number }) => { const r = box.current!.getBoundingClientRect(); return Math.min(0.99, Math.max(0, (e.clientY - r.top) / r.height)) }
  return <div ref={box} className="split-page" onClick={e => { if (e.target === cv.current) onAdd(y(e)) }}><canvas ref={cv} />
    {marks.map(m => <div key={m.id} className={'split-line' + (m.id === sel ? ' sel' : '') + (m.skip ? ' skip' : '')} style={{ top: `${m.y * 100}%` }} onPointerDown={e => { onSelect(m.id); e.currentTarget.setPointerCapture(e.pointerId) }} onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId) && e.buttons) onMove(m.id, y(e)) }}><span>{m.skip ? 'Left out' : `${m.label} ${m.title}`.trim()}{m.points ? ` (${m.points})` : ''}</span></div>)}
  </div>
}
