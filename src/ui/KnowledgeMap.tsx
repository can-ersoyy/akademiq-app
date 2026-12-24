import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react'
import * as db from '../lib/db'
import { edgesOf, firstView, held, laterThan, layoutOf, masteryOf, NODE, toNode, wholeView, withNeeds, zoomAt, type Edge, type Layout, type Mastery, type Status, type View } from '../lib/knowledge'
import { syncSoon } from '../lib/sync'
import type { CourseRec, PlanRec, Topic } from '../lib/types'
import { Icon, Sheet } from './bits'
import { useLive } from './hooks'
import './map.css'

const STATUS: Record<Status, { name: string; icon: string; go: string }> = {
  new: { name: 'Not started', icon: 'book', go: 'Study topic' }, going: { name: 'In progress', icon: 'pen', go: 'Continue topic' },
  review: { name: 'Needs review', icon: 'undo', go: 'Review topic' }, mastered: { name: 'Mastered', icon: 'check', go: 'Open topic' },
}

/** The topics of a course as a map: what builds on what, and how well each one is known. `shown` is the plan in the language of the reader. */
export function KnowledgeMap({ course, plan, shown }: { course: CourseRec; plan: PlanRec; shown: PlanRec }) {
  const work = useLive(async () => {
    const [files, progress, checks, attempts, lessons, reviews, quizzes, daily] = await Promise.all([db.list('file', course.id), db.list('progress', course.id), db.list('check', course.id), db.list('attempt', course.id), db.list('lesson', course.id), db.list('review', course.id), db.list('quiz', course.id), db.get('daily', course.id)])
    return { files, progress, checks, attempts, lessons, reviews, quizzes, daily }
  }, ['file', 'progress', 'check', 'attempt', 'lesson', 'review', 'quiz', 'daily'], [course.id])
  const edges = useMemo(() => edgesOf(plan.topics), [plan]), mastery = useMemo(() => work && masteryOf(plan, work), [plan, work])
  const [picked, setPicked] = useState<string | null>(null), [edit, setEdit] = useState(false)
  if (!plan.topics.length) return <section className="note"><span>This course has no topics yet. Add some, and they appear here as a map.</span></section>
  if (!mastery) return null
  const topic = shown.topics.find(t => t.id === picked), count = (s: Status) => [...mastery.values()].filter(m => m.status === s).length
  return <section className="map" aria-label="Map of the topics">
    <Board topics={shown.topics} edges={edges} mastery={mastery} picked={topic ? picked : null} onPick={setPicked} head={<div className="map-key">{(Object.keys(STATUS) as Status[]).map(s => <span key={s} className={'map-status is-' + s}><Icon name={STATUS[s].icon} size={15} />{count(s)} {STATUS[s].name.toLowerCase()}</span>)}
      <span className="map-lines"><Line />builds on</span>{edges.some(e => e.why === 'order') && <span className="map-lines"><Line dash />next in the course</span>}</div>}>
      {topic && <Detail course={course} topic={topic} topics={shown.topics} edges={edges} m={mastery.get(topic.id)!} onPick={setPicked} onEdit={course.archived ? undefined : () => setEdit(true)} />}
    </Board>
    {edit && topic && <Needs course={course} topic={topic} topics={shown.topics} edges={edges} own={!!topic.needs} onClose={() => setEdit(false)} />}
  </section>
}

const Line = ({ dash }: { dash?: boolean }) => <svg width="26" height="8" aria-hidden><line x1="1" x2="25" y1="4" y2="4" stroke="currentColor" strokeWidth="2" strokeDasharray={dash ? '5 4' : undefined} /></svg>

type Point = { x: number; y: number }
/** A smooth line through the points of an edge, and its arrow. */
function pathOf(p: Point[]): { line: string; head: string } {
  const z = p[p.length - 1], y = p[p.length - 2], len = Math.hypot(z.x - y.x, z.y - y.y) || 1, ux = (z.x - y.x) / len, uy = (z.y - y.y) / len, b = { x: z.x - ux * 9, y: z.y - uy * 9 }, q = [...p.slice(0, -1), b]
  const line = `M${q[0].x} ${q[0].y}` + (q.length < 3 ? `L${b.x} ${b.y}` : q.slice(1, -1).map((c, i) => { const n = q[i + 2], last = i === q.length - 3; return `Q${c.x} ${c.y} ${last ? n.x : (c.x + n.x) / 2} ${last ? n.y : (c.y + n.y) / 2}` }).join(''))
  return { line, head: `M${z.x} ${z.y}L${b.x - uy * 5} ${b.y + ux * 5}L${b.x + uy * 5} ${b.y - ux * 5}Z` }
}

function Board({ topics, edges, mastery, picked, onPick, head, children }: { head: ReactNode; topics: Topic[]; edges: Edge[]; mastery: Map<string, Mastery>; picked: string | null; onPick: (id: string | null) => void; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null), card = useRef<HTMLDivElement>(null), [size, setSize] = useState({ w: 0, h: 0 }), [view, setView] = useState<View | null>(null)
  useLayoutEffect(() => { const el = box.current!, read = () => setSize({ w: el.clientWidth, h: el.clientHeight }); read(); const ro = new ResizeObserver(read); ro.observe(el); return () => ro.disconnect() }, [])
  const down = size.w < 700, shape = topics.map(t => t.id).join() + JSON.stringify(edges)
  // Only a new shape is laid out again, not every solved problem.
  const map = useMemo<Layout>(() => layoutOf(topics, edges, down), [shape, down])
  const next = topics.find(t => mastery.get(t.id)!.status !== 'mastered') ?? topics[0]
  const live = useRef({ map, size }); live.current = { map, size }
  useLayoutEffect(() => { if (size.w && size.h) setView(firstView(map, size, picked ?? next.id)) }, [map, size])
  const move = (f: (v: View) => View) => setView(v => v && held(f(v), live.current.map, live.current.size))
  const show = (id: string) => { const at = map.nodes.get(id); if (at) move(v => toNode(v, at, size, card.current ? Math.min(card.current.offsetHeight + 8, size.h - NODE.h) : 0)) }
  useLayoutEffect(() => { if (picked) show(picked) }, [picked, map, size])

  // The wheel still scrolls the page. With Ctrl, or two fingers on a trackpad, it changes the size.
  useEffect(() => {
    const el = box.current!, wheel = (e: WheelEvent) => {
      const r = el.getBoundingClientRect()
      if (e.ctrlKey || e.metaKey) { e.preventDefault(); move(v => zoomAt(v, v.k * Math.exp(-Math.max(-60, Math.min(60, e.deltaY)) * 0.008), e.clientX - r.left, e.clientY - r.top)) }
      else if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) { e.preventDefault(); move(v => ({ ...v, x: v.x - e.deltaX })) }
    }
    el.addEventListener('wheel', wheel, { passive: false }); return () => el.removeEventListener('wheel', wheel)
  }, [])

  const fingers = useRef(new Map<number, Point>()), dragged = useRef(false), start = useRef<Point>({ x: 0, y: 0 })
  const point = (e: PointerEvent) => { const r = box.current!.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top } }
  const press = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerType === 'mouse' && e.button) return
    if (!fingers.current.size) { dragged.current = false; start.current = point(e) }
    fingers.current.set(e.pointerId, point(e))
  }
  const drag = (e: PointerEvent<HTMLDivElement>) => {
    const all = fingers.current, was = all.get(e.pointerId), now = point(e)
    if (!was) return
    // Let go outside, before the map held on to the pointer.
    if (e.pointerType === 'mouse' && !e.buttons) { all.delete(e.pointerId); return }
    if (!dragged.current) { if (all.size < 2 && Math.hypot(now.x - start.current.x, now.y - start.current.y) < 6) return; dragged.current = true }
    if (!e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.setPointerCapture(e.pointerId)
    all.set(e.pointerId, now)
    const other = [...all].find(([id]) => id !== e.pointerId)?.[1]
    if (!other) { move(v => ({ ...v, x: v.x + now.x - was.x, y: v.y + now.y - was.y })); return }
    const from = { x: (was.x + other.x) / 2, y: (was.y + other.y) / 2 }, to = { x: (now.x + other.x) / 2, y: (now.y + other.y) / 2 }, grow = Math.hypot(now.x - other.x, now.y - other.y) / (Math.hypot(was.x - other.x, was.y - other.y) || 1)
    move(v => { const z = zoomAt(v, v.k * grow, from.x, from.y); return { ...z, x: z.x + to.x - from.x, y: z.y + to.y - from.y } })
  }
  const release = (e: PointerEvent<HTMLDivElement>) => { fingers.current.delete(e.pointerId) }
  const zoom = (f: number) => move(v => zoomAt(v, v.k * f, size.w / 2, size.h / 2))
  const keys = (e: KeyboardEvent) => {
    if (e.ctrlKey || e.metaKey || e.altKey) return
    const step = ({ ArrowLeft: [60, 0], ArrowRight: [-60, 0], ArrowUp: [0, 60], ArrowDown: [0, -60] } as Record<string, number[]>)[e.key]
    if (step) move(v => ({ ...v, x: v.x + step[0], y: v.y + step[1] })); else if (e.key === '+' || e.key === '=') zoom(1.25); else if (e.key === '-') zoom(0.8); else if (e.key === 'Escape' && picked) onPick(null); else return
    e.preventDefault()
  }
  const near = new Set(picked ? edges.flatMap(e => (e.from === picked ? [e.to] : e.to === picked ? [e.from] : [])) : [])
  return <div className="map-frame" onKeyDown={keys}>
    <div className="map-head">{head}<div className="map-tools"><button className="icon" aria-label="Larger" onClick={() => zoom(1.25)}><Icon name="plus" /></button><button className="icon" aria-label="Smaller" onClick={() => zoom(0.8)}><Icon name="minus" /></button><button className="icon" aria-label="Show the whole map" onClick={() => setView(wholeView(map, size))}><Icon name="fit" /></button></div></div>
    <div className="map-box" ref={box} onPointerDown={press} onPointerMove={drag} onPointerUp={release} onPointerCancel={release}
      onClickCapture={e => { if (dragged.current && e.detail) { e.stopPropagation(); e.preventDefault() } }} onClick={e => { if (!(e.target as Element).closest('button')) onPick(null) }}>
      {view && <div className="map-stage" style={{ width: map.w, height: map.h, transform: `translate(${view.x}px,${view.y}px) scale(${view.k})` }}>
        <svg width={map.w} height={map.h} aria-hidden>{map.edges.map(e => { const p = pathOf(e.points), on = picked && (e.from === picked || e.to === picked); return <g key={`${e.from} ${e.to}`} className={on ? 'on' : ''}><path d={p.line} fill="none" stroke="currentColor" strokeWidth={on ? 2.8 : 1.8} strokeDasharray={e.why === 'order' ? '6 5' : undefined} /><path d={p.head} fill="currentColor" /></g> })}</svg>
        <ol>{topics.map((t, i) => {
          const at = map.nodes.get(t.id)!, m = mastery.get(t.id)!, s = STATUS[m.status]
          return <li key={t.id} style={{ left: at.x - NODE.w / 2, top: at.y - NODE.h / 2, width: NODE.w, height: NODE.h }}>
            <button type="button" className={`map-node is-${m.status}${near.has(t.id) ? ' near' : ''}`} aria-pressed={picked === t.id} title={t.title} onClick={() => onPick(picked === t.id ? null : t.id)} onFocus={e => { if (e.currentTarget.matches(':focus-visible')) show(t.id) }}>
              <b dir="auto">{i + 1}. {t.title}</b><span className={'map-status is-' + m.status}><Icon name={s.icon} size={14} />{s.name}{m.all > 0 && m.status !== 'new' && <i>{m.done}/{m.all}</i>}</span>
            </button></li>
        })}</ol>
      </div>}
    </div>
    {children && <div className="map-card" ref={card}><button className="icon" aria-label="Close" onClick={() => onPick(null)}><Icon name="close" /></button>{children}</div>}
  </div>
}

/** What is known about one topic, and the way to it. */
function Detail({ course, topic, topics, edges, m, onPick, onEdit }: { course: CourseRec; topic: Topic; topics: Topic[]; edges: Edge[]; m: Mastery; onPick: (id: string) => void; onEdit?: () => void }) {
  const s = STATUS[m.status], name = new Map(topics.map(t => [t.id, t.title])), before = edges.filter(e => e.to === topic.id), then = edges.filter(e => e.from === topic.id)
  const facts = [m.all > 0 && `${m.done} of ${m.all} done`, m.score !== null && `${Math.round(m.score * 10) / 10} of 5 in checks`, m.quiz !== null && `${Math.round(m.quiz * 100)} % in quizzes`].filter(Boolean)
  const list = (title: string, l: string[]) => l.length > 0 && <p className="map-links"><span>{title}</span>{l.map(id => <button key={id} className="text" onClick={() => onPick(id)}>{name.get(id)}</button>)}</p>
  return <>
    <h2 dir="auto">{topic.title}</h2>
    <p className={'map-status is-' + m.status}><Icon name={s.icon} size={15} />{s.name}</p>
    {facts.length > 0 && <p className="fine">{facts.join(', ')}</p>}
    {topic.summary && <p dir="auto">{topic.summary}</p>}
    {list('Builds on', before.filter(e => e.why !== 'order').map(e => e.from))}{list('Comes after', before.filter(e => e.why === 'order').map(e => e.from))}{list('Leads to', then.map(e => e.to))}
    <div className="row"><a className="button map-go" href={`#/c/${course.id}/t/${topic.id}`}>{s.go}</a>{m.due > 0 && <a className="button" href={`#/c/${course.id}/review`}>{m.due} {m.due === 1 ? 'question' : 'questions'} due</a>}{onEdit && topics.length > 1 && <button onClick={onEdit}>Change links</button>}</div>
  </>
}

/** The person says what a topic builds on. */
function Needs({ course, topic, topics, edges, own, onClose }: { course: CourseRec; topic: Topic; topics: Topic[]; edges: Edge[]; own: boolean; onClose: () => void }) {
  const [on, setOn] = useState(() => new Set(edges.filter(e => e.to === topic.id).map(e => e.from))), [error, setError] = useState(''), later = laterThan(topics, topic.id)
  const save = (needs?: string[]) => { db.update('plan', course.id, p => withNeeds(p!, topic.id, needs)).then(() => { syncSoon(); onClose() }, e => setError(db.why(e))) }
  return <Sheet title="What does it build on?" onClose={onClose}>
    <p>Choose what should be known before <b>{topic.title}</b>.</p>
    <form onSubmit={e => { e.preventDefault(); save(topics.filter(t => on.has(t.id)).map(t => t.id)) }}>
      <div className="map-needs">{topics.map((t, i) => t.id !== topic.id && <label key={t.id} className="tick"><input type="checkbox" disabled={later.has(t.id)} checked={on.has(t.id)} onChange={e => { const n = new Set(on); if (e.target.checked) n.add(t.id); else n.delete(t.id); setOn(n) }} /><span>{i + 1}. {t.title}{later.has(t.id) && <small> builds on this topic</small>}</span></label>)}</div>
      {error && <p className="bad" role="alert">{error}</p>}
      <div className="row"><button className="main">Save</button>{own && <button type="button" onClick={() => save()}>Find links automatically</button>}</div>
    </form>
  </Sheet>
}
