import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { backend } from '../lib/backend'
import type { CourseRec } from '../lib/types'
import { onWriter, PARTS, partsOf, writeModelOf, writeParts, writerState, type Part, type PartKind, type Parts, type Scope } from '../lib/writer'
import { PASTE } from '../lib/paste'
import { useLive } from './hooks'
import { detailOf, PickDetail, saveDetail } from './Length'
import { Left } from './Quota'
import { howOfPick, ModelSelect } from './Which'
import { Button, Check, Dialog } from './kit'

export const useWriter = () => useSyncExternalStore(onWriter, writerState)
/** What AI can write for a course, always up to date. */
export function useParts(courseId: string): Parts | undefined { const w = useWriter(); return useLive(() => partsOf(courseId), ['plan', 'lesson', 'typeset', 'file', 'course'], [courseId, w]) }

export const UNITS: Record<PartKind, string> = { topics: 'topics', exercises: 'exercise problems', exams: 'exam problems', practice: 'practice sets', extras: 'topics with tips and visuals' }
const NAMES: Record<PartKind, string> = { topics: 'Learning content', exercises: 'Exercises as text', exams: 'Past exams as text', practice: 'Practice problems', extras: 'Tips and visuals' }
const HELP: Record<PartKind, string> = { topics: 'Explanations, formulas and examples from your lectures', exercises: 'Typeset problems and official solutions', exams: 'Typeset problems and official solutions', practice: '5 new problems with solutions for each topic', extras: 'For topics that are already written' }

/** The button of one topic or sheet, or what is happening with it. */
export function MakePart({ part, name, verb, onMake }: { part: Part | undefined; name: string; verb: string; onMake: () => void }) {
  if (!part || part.done >= part.total) return null
  const some = part.total > 1 && part.done > 0 ? `${part.done} of ${part.total} as text. ` : ''
  return <span className="make">{part.state === 'now' ? <span className="fine" role="status">{some}Being written</span> : <>
    {(some || part.state) && <span className="fine">{some}{part.state === 'line' ? 'In line' : part.state === 'failed' ? 'Did not work' : ''}</span>}
    {backend.signedIn() && <Button aria-label={`${part.state === 'line' ? 'Do next' : part.state === 'failed' ? 'Try again' : verb}: ${name}`} onClick={onMake}>{part.state === 'line' ? 'Do next' : part.state === 'failed' ? 'Try again' : some ? `${verb} the rest` : verb}</Button>}</>}</span>
}

/** Typesets everything that is left on a page of exercises or exams. */
export function MakeGroup({ courseId, kind }: { courseId: string; kind: 'exercises' | 'exams' }) {
  const parts = useParts(courseId), idle = parts?.list[kind].filter(p => p.done < p.total && p.state !== 'now' && p.state !== 'line') ?? []
  if (idle.length < 2 || !backend.signedIn()) return null
  const n = idle.reduce((n, p) => n + p.total - p.done, 0), r = idle.reduce((n, p) => n + p.requests, 0)
  return <p className="extras"><Button onClick={() => void writeParts(courseId, { [kind]: true })}>Typeset the remaining {n} problems</Button><span className="fine">Only these, nothing else. Uses about {r} AI {r === 1 ? 'request' : 'requests'}.</span></p>
}

/** Lets the person choose exactly what AI writes next. */
export function Generate({ course, tab, onClose }: { course: CourseRec; tab: string; onClose: () => void }) {
  const parts = useParts(course.id), [picked, setPicked] = useState<Scope | null>(null), [model, setModel] = useState('')
  useEffect(() => {
    let alive = true
    void writeModelOf(course.id).then(m => { if (alive) setModel(m ?? (course.by === 'device' ? 'device' : '')) })
    return () => { alive = false }
  }, [course.id, course.by])
  if (!parts) return null
  const open = (k: PartKind) => parts.list[k].filter(p => p.done < p.total)
  // Without topics yet, they are planned first. Then there is nothing to choose one by one.
  const kinds = PARTS.filter(k => open(k).length || (!parts.planned && (k === 'topics' || k === 'practice')))
  // What was chosen before stays chosen. Otherwise the page that is open gives a first guess.
  const now: Scope = picked ?? parts.scope ?? (tab === 'exercises' || tab === 'exams' ? { [tab]: true } : {})
  const isIn = (k: PartKind, id: string) => { const v = now[k]; return v === true || !!v?.includes(id) }
  const chosen = (k: PartKind) => open(k).filter(p => isIn(k, p.id))
  const all = (k: PartKind, on: boolean) => setPicked({ ...now, [k]: on ? true : undefined })
  const one = (k: PartKind, id: string, on: boolean) => { const list = open(k).map(p => p.id).filter(x => (x === id ? on : isIn(k, x))); setPicked({ ...now, [k]: list.length === open(k).length ? true : list.length ? list : undefined }) }
  const count = kinds.reduce((n, k) => n + chosen(k).reduce((n, p) => n + p.requests, 0), 0), plan = !parts.planned && !!(now.topics || now.practice)
  const any = kinds.some(k => chosen(k).length || (!open(k).length && now[k] === true)), device = model === 'device'
  const start = () => { const scope: Scope = {}; for (const k of kinds) if (now[k] === true) scope[k] = true; else if (chosen(k).length) scope[k] = chosen(k).map(p => p.id); void writeParts(course.id, scope, true, howOfPick(model)); onClose() }
  return <Dialog title="What should AI write?" onClose={onClose}>
    {!kinds.length ? <p>Everything is written.</p> : <ul className="ai-parts">{kinds.map(k => {
      const list = open(k), n = chosen(k).length, left = list.reduce((n, p) => n + p.total - p.done, 0)
      return <li key={k}><Tick on={now[k] === true || (n > 0 && n === list.length)} some={n > 0} onChange={on => all(k, on)}><b>{NAMES[k]}</b><span className="fine">{HELP[k]}. {list.length ? `${left} ${k === 'exercises' || k === 'exams' ? left === 1 ? 'problem' : 'problems' : left === 1 ? 'topic' : 'topics'} left.` : 'The topics are planned first.'}</span></Tick>
        {list.length > 1 && <details><summary>{n && n < list.length ? `${n} of ${list.length} chosen` : 'Choose single ones'}</summary>{list.map(p => <Tick key={p.id} on={isIn(k, p.id)} onChange={on => one(k, p.id, on)}><span>{p.name}</span>{(p.total > 1 || p.state) && <span className="fine">{p.total > 1 ? `${p.done} of ${p.total} problems ready` : ''}{p.state === 'failed' ? `${p.total > 1 ? '. ' : ''}Did not work before` : p.state === 'now' ? `${p.total > 1 ? '. ' : ''}Being written` : ''}</span>}</Tick>)}</details>}</li>
    })}</ul>}
    {!!(now.topics) && !device && <PickDetail value={detailOf(course)} onChange={d => void saveDetail(course.id, d)} />}
    {kinds.length > 0 && <><ModelSelect value={model} onChange={setModel} kind="writes" />
      <Button variant="primary" disabled={!any} onClick={start}>{parts.on ? 'Write only this from now on' : 'Write this'}</Button>
      <p className="fine">{!any ? 'Choose at least one part.' : device ? 'The AI on this device writes the topics.' : model === PASTE ? 'Uses none of your requests here. You copy and paste each prompt.' : model.startsWith('own:') ? 'Uses none of your requests here.' : <>Uses {plan ? 'a few' : `about ${count}`} AI {count === 1 && !plan ? 'request' : 'requests'}<Left kind="writes" before=", " />.</>}</p></>}
  </Dialog>
}
/** A box to tick. `some`: only a part of what it stands for is chosen. */
export function Tick({ on, some, onChange, children }: { on: boolean; some?: boolean; onChange: (on: boolean) => void; children: React.ReactNode }) {
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => { box.current!.indeterminate = !!some && !on }, [some, on])
  return <Check ref={box} checked={on} onChange={e => onChange(e.target.checked)}><span className="tick-text">{children}</span></Check>
}
