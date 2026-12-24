import { useEffect, useRef, useState } from 'react'
import * as db from '../lib/db'
import { aiError } from '../lib/check'
import { backend } from '../lib/backend'
import { pretty } from '../lib/course'
import { readText } from '../lib/pdftext'
import { askWhere, usedWhole } from '../lib/separate'
import { pdfOf } from '../lib/pdf'
import { slug } from '../lib/split'
import { syncSoon } from '../lib/sync'
import type { FileRec, Marker } from '../lib/types'
import { HomeButton } from './Main'
import { Icon } from './bits'
import { useLive } from './hooks'
import { back } from './nav'
import { assignTo, inherit, placesOf, type Places } from '../lib/assign'
import './quiz.css'

/** Lets the person move, add and remove the lines where problems start. */
export function SplitEditor({ courseId, fileId }: { courseId: string; fileId: string }) {
  const file = useLive(() => db.get('file', fileId), ['file'], [fileId])
  const plan = useLive(async () => (await db.get('plan', courseId)) ?? null, ['plan'], [courseId]), [chosen, setChosen] = useState<Places>(new Map())
  const [marks, setMarks] = useState<Marker[] | null>(null)
  const [sel, setSel] = useState<string | null>(null)
  const [n, setN] = useState(0), [busy, setBusy] = useState(false), [note, setNote] = useState('')
  useEffect(() => { if (file && !marks) { setMarks(file.markers); void pdfOf(file.sha).then(d => setN(d.numPages)) } }, [file, marks])
  if (!file || !marks || plan === undefined) return null
  const sorted = [...marks].sort((a, b) => a.page - b.page || a.y - b.y)
  const cur = marks.find(m => m.id === sel)
  const saved: Places = plan ? placesOf(plan, fileId) : new Map(), sheet = file.category === 'exercise' || file.category === 'exam', topics = sheet && plan?.topics.length ? plan.topics : null
  // A sheet without lines is one piece, and has its topics as a whole.
  const parts = sorted.some(m => !m.skip) ? sorted : [{ id: 'all' }], places = inherit(parts, chosen, saved, new Set(file.markers.map(m => m.id)))
  const toggle = (id: string, topic: string) => setChosen(c => { const now = places.get(id) ?? []; return new Map(c).set(id, now.includes(topic) ? now.filter(t => t !== topic) : [...now, topic]) })
  const numbers = (id: string) => (places.get(id) ?? []).map(t => topics!.findIndex(x => x.id === t) + 1).filter(n => n > 0).sort((a, b) => a - b).join(', ')
  const pickTopics = (id: string, name: string) => topics && <div className="split-topics"><span>{name}</span><div className="chips">{topics.map((t, i) => <button key={t.id} className="chip" aria-pressed={!!places.get(id)?.includes(t.id)} onClick={() => toggle(id, t.id)}>{i + 1}. {t.title}</button>)}</div></div>
  const set = (id: string, change: Partial<Marker>) => setMarks(ms => ms!.map(m => (m.id === id ? { ...m, ...change } : m)))
  const add = (page: number, y: number) => {
    const nums = marks.filter(m => !m.skip).map(m => Number(/\d+$/.exec(m.label)?.[0] ?? 0))
    const label = String(Math.max(0, ...nums) + 1)
    let id = slug(label); while (marks.some(m => m.id === id)) id += 'x'
    setMarks([...marks, { id, label, title: '', points: null, page, y }]); setSel(id)
  }
  const find = async () => {
    setBusy(true); setNote('AI is looking for the problems'); setSel(null)
    try {
      const lang = (await db.get('course', courseId))?.lang ?? 'en', found = await askWhere(file, lang, await readText(await pdfOf(file.sha)))
      if (found.length) setMarks(found)
      setNote(found.length ? `AI found ${found.length} ${found.length === 1 ? 'problem' : 'problems'}. Check the lines, then save.` : 'AI found no problems. Tap where each one starts.')
    } catch (e) { setNote(aiError(e)) }
    setBusy(false)
  }
  const save = async () => {
    // The id of a problem never changes, so handwriting stays with it even if it is renamed.
    const f = (await db.get('file', fileId)) as FileRec
    await db.put('file', { ...f, markers: sorted, bands: f.bands.length ? f.bands : Array.from({ length: n }, () => ({ top: 0, bottom: 1 })), splitByHand: true, ...(!f.markers.length && sorted.length && await usedWhole(f) ? { whole: true } : {}) })
    if (topics) {
      // Asked again, because the AI may have changed the topics meanwhile. The page of the whole sheet stays where it was.
      const order = parts.filter(m => !('skip' in m && m.skip)).map(m => m.id), all = sorted.length && f.whole ? saved.get('all') : undefined
      const next = new Map(places); if (all) next.set('all', all)
      await db.update('plan', courseId, p => assignTo(p!, fileId, next, all ? [...order, 'all'] : order))
    }
    syncSoon(); back(`/c/${courseId}/sort`, true)
  }
  return <main className="study split">
    <header className="bar"><HomeButton /><button className="icon" aria-label="Back without saving" onClick={() => back(`/c/${courseId}/sort`, true)}><Icon name="back" /></button><div className="where"><h1>{pretty(file.name)}</h1><span>{topics ? 'Tap a page to start a part there, then choose its topics.' : 'Tap a page to start a problem there. Drag a line to move it.'}</span></div>{backend.signedIn() && !marks.some(m => m.id !== 'all' && file.markers.some(x => x.id === m.id)) && <button disabled={busy} onClick={() => void find()}>Find with AI</button>}<button className="main" disabled={busy} onClick={() => void save()}>Save</button></header>
    {note && <p className="pane-note" role="status">{note}</p>}
    {!cur && parts[0].id === 'all' && topics && <div className="split-edit">{pickTopics('all', 'Topics of the whole sheet. To give its parts to different topics, tap where each part begins.')}</div>}
    {cur && <div className="split-edit">
      {cur.skip ? <span>Nothing counts from here to the next line.</span> : <>
        <label>Number<input value={cur.label} onChange={e => set(cur.id, { label: e.target.value })} /></label>
        <label className="wide-field">Title<input value={cur.title} onChange={e => set(cur.id, { title: e.target.value })} /></label>
        <label>Points<input type="number" min="0" step="0.5" value={cur.points ?? ''} onChange={e => set(cur.id, { points: e.target.value ? Number(e.target.value) : null })} /></label></>}
      <button onClick={() => set(cur.id, { skip: !cur.skip, label: cur.skip ? cur.label || '1' : cur.label })}>{cur.skip ? 'Make it a problem' : 'Leave this part out'}</button>
      <button className="danger" onClick={() => { setMarks(marks.filter(m => m.id !== cur.id)); setSel(null) }}>Remove line</button>
      {!cur.skip && pickTopics(cur.id, `Topics of ${cur.label ? `problem ${cur.label}` : 'this part'}. It can be in several.`)}
    </div>}
    <div className="split-pages">{Array.from({ length: n }, (_, i) => <SplitPage key={i} sha={file.sha} page={i + 1} marks={sorted.filter(m => m.page === i + 1)} sel={sel} topics={topics ? numbers : undefined} onSelect={setSel} onAdd={y => add(i + 1, y)} onMove={(id, y) => set(id, { y })} />)}</div>
  </main>
}

function SplitPage({ sha, page, marks, sel, topics, onSelect, onAdd, onMove }: { /** The numbers of the topics of a part. */ topics?: (id: string) => string; sha: string; page: number; marks: Marker[]; sel: string | null; onSelect: (id: string) => void; onAdd: (y: number) => void; onMove: (id: string, y: number) => void }) {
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
    {marks.map(m => <div key={m.id} className={'split-line' + (m.id === sel ? ' sel' : '') + (m.skip ? ' skip' : '')} style={{ top: `${m.y * 100}%` }} onPointerDown={e => { onSelect(m.id); e.currentTarget.setPointerCapture(e.pointerId) }} onPointerMove={e => { if (e.currentTarget.hasPointerCapture(e.pointerId) && e.buttons) onMove(m.id, y(e)) }}><span>{m.skip ? 'Left out' : `${m.label} ${m.title}`.trim()}{m.points ? ` (${m.points})` : ''}{!m.skip && topics && (topics(m.id) ? `, topic ${topics(m.id)}` : ', no topic')}</span></div>)}
  </div>
}
