import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { huesOf, moved, saveOrder } from '../lib/order'
import type { CourseRec } from '../lib/types'
import { languageName } from '../lib/languages'
import { Icon, IconButton, Meter } from './kit'

export interface CourseCard { /** In the language that is shown. */ title: string; course: CourseRec; all: number; done: number; exams: number; sheets: number; topics: number }
interface Drag { from: number; to: number; x: number; y: number }

/** Opens what can be done with a course. It stands beside the link of the course, not in it, so it never opens the course. */
export function MenuButton({ title, onClick }: { title: string; onClick: () => void }) {
  return <IconButton className="course-menu" label={`Options for ${title}`} hint="Rename, archive or delete" icon="more" aria-haspopup="dialog" onClick={onClick} />
}

/** The courses. Drag the handle, or press the arrow keys on it, to change their order. */
export function CourseGrid({ list, onMenu, row }: { list: CourseCard[]; onMenu: (courseId: string) => void; /** Draws a course in another way. Moving and the menu stay the same. */ row?: (c: CourseCard) => ReactNode }) {
  const [own, setOwn] = useState<string[] | null>(null)
  const [drag, setDrag] = useState<Drag | null>(null)
  const ul = useRef<HTMLUListElement>(null)
  const boxes = useRef<{ x: number; y: number; w: number; h: number }[]>([])
  const focus = useRef('')
  const stop = useRef<(() => void) | null>(null)
  // Once the database has the new order, it decides again.
  useEffect(() => setOwn(null), [list])
  useEffect(() => () => stop.current?.(), [])
  useLayoutEffect(() => { if (focus.current) { ul.current?.querySelector<HTMLElement>(`[data-grab="${CSS.escape(focus.current)}"]`)?.focus(); focus.current = '' } })
  const cards = own ? [...list].sort((a, b) => own.indexOf(a.course.id) - own.indexOf(b.course.id)) : list

  const hues = huesOf(list.map(c => c.course))

  function place(from: number, to: number) {
    if (from === to || to < 0 || to >= cards.length) return
    const ids = moved(cards.map(c => c.course.id), from, to)
    setOwn(ids); void saveOrder(ids).catch(() => setOwn(null))
  }
  function start(e: React.PointerEvent<HTMLButtonElement>, from: number) {
    if (e.button || stop.current) return
    const el = e.currentTarget, id = e.pointerId
    boxes.current = [...ul.current!.children].map(li => { const r = li.getBoundingClientRect(); return { x: r.left + scrollX, y: r.top + scrollY, w: r.width, h: r.height } })
    const x0 = e.clientX + scrollX, y0 = e.clientY + scrollY, me = boxes.current[from]
    let cx = e.clientX, cy = e.clientY, now: Drag = { from, to: from, x: 0, y: 0 }
    el.setPointerCapture(id); setDrag(now)
    const update = () => {
      const x = cx + scrollX - x0, y = cy + scrollY - y0
      const mx = me.x + me.w / 2 + x, my = me.y + me.h / 2 + y
      const far = boxes.current.map(b => Math.hypot(b.x + b.w / 2 - mx, b.y + b.h / 2 - my))
      now = { from, to: far.indexOf(Math.min(...far)), x, y }
      setDrag(now)
    }
    const move = (m: PointerEvent) => { if (m.pointerId === id) { cx = m.clientX; cy = m.clientY; update() } }
    // Near the edge of the screen the page moves along.
    const roll = setInterval(() => { const by = cy < 70 ? -12 : cy > innerHeight - 70 ? 12 : 0, was = scrollY; if (by && (now.x || now.y)) { scrollBy(0, by); if (scrollY !== was) update() } }, 16)
    const end = (m?: PointerEvent) => {
      if (m && m.pointerId !== id) return
      clearInterval(roll); el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end); stop.current = null
      setDrag(null)
      if (m?.type === 'pointerup') place(from, now.to)
    }
    stop.current = () => end()
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end)
  }
  /** Where a card stands while another one is being dragged over the grid. */
  const shift = (i: number) => {
    if (!drag) return undefined
    if (i === drag.from) return { transform: `translate(${drag.x}px,${drag.y}px)` }
    const to = i > drag.from && i <= drag.to ? i - 1 : i < drag.from && i >= drag.to ? i + 1 : i
    const a = boxes.current[i], b = boxes.current[to]
    return a && b ? { transform: `translate(${b.x - a.x}px,${b.y - a.y}px)` } : undefined
  }
  return <ul className={'courses' + (drag ? ' moving' : '')} ref={ul}>{cards.map((card, i) => { const { title, course, all, done, exams, sheets, topics } = card; return <li key={course.id} data-hue={hues.get(course.id)} className={(drag?.from === i ? 'held' : '') + (cards.length > 1 ? ' movable' : '')} style={shift(i)}>
    {row ? row(card) : <a href={`#/c/${course.id}`}>
      <h2>{title}</h2>
      <p>{!topics || (!course.from && sheets + exams) ? `${sheets} ${sheets === 1 ? 'sheet' : 'sheets'}, ${exams} past ${exams === 1 ? 'exam' : 'exams'}` : `${topics} ${topics === 1 ? 'topic' : 'topics'}`}</p>
      {!!course.langs?.length && <p className="in"><Icon name="globe" size={15} />{[course.lang, ...course.langs.filter(l => l !== course.lang)].map(languageName).join(', ')}</p>}
      {all > 0 && <Meter percent={all ? (100 * done) / all : 0} role="img" aria-label={`${done} of ${all} problems done`} />}
      {all > 0 && <p className="count">{done} of {all} problems done</p>}
    </a>}
    {cards.length > 1 && <IconButton className="grab" label={`Move ${course.title}, place ${i + 1} of ${cards.length}. Use the arrow keys.`} hint="Drag to change the order" icon="grab" data-grab={course.id} onPointerDown={e => start(e, i)} onContextMenu={e => e.preventDefault()} onKeyDown={e => { const d = /^Arrow(Left|Up)$/.test(e.key) ? -1 : /^Arrow(Right|Down)$/.test(e.key) ? 1 : 0; if (d) { e.preventDefault(); focus.current = course.id; place(i, i + d) } }} />}
    <MenuButton title={title} onClick={() => onMenu(course.id)} />
  </li> })}</ul>
}
