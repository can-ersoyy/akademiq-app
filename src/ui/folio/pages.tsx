import { useEffect, useMemo, useRef, useState } from 'react'
import * as db from '../../lib/db'
import type { Problem } from '../../lib/course'
import type { Shown } from '../../lib/translate'
import type { CourseRec, FileRec, PlanRec, ProgressRec, QuizRec } from '../../lib/types'
import { isRight, type Going } from '../../lib/quiz'
import { useLive } from '../hooks'
import { link } from '../steps'
import { ButtonLink, cx, Icon } from '../kit'
import { daysTo, problemCells, problemNo, resumeOf, topicCells, type Book, type Cell, type State } from './overview'
import { Outline } from './Outline'
import { Register } from './Register'

/* The pieces that Folio puts into the pages of a course: the cover, the margin of a topic, and registers. */

/** The cover of a course: its name on its own colour, what is in it, how far it is, and where to go on. */
export function Cover({ course, title, plan, files, progress, lessons, names, front, children }: { course: CourseRec; title: string; /** The page with the topics. The other parts only have its name and colour at the top. */ front: boolean; plan?: PlanRec; files: FileRec[]; progress: Map<string, ProgressRec>; lessons: Set<string>; names: Shown; children?: React.ReactNode }) {
  const book = useMemo<Book>(() => ({ course: { ...course, archived: undefined }, plan, files, progress: [...progress.values()], lessons: new Set([...lessons].map(l => l.slice(course.id.length + 1))) }), [course, plan, files, progress, lessons])
  const topics = plan && names.plan(course, plan).topics, cells = useMemo(() => topicCells(book, topics), [book, topics]), r = useMemo(() => resumeOf([book]), [book])
  const left = course.exam ? daysTo(course.exam) : -1, whole = cells.filter(c => c.state === 'done').length, p = r?.problem, at = r?.topic && topics?.find(t => t.id === r.topic!.id)
  const goOn = r && (p ? { href: '#' + link(p, r.topic?.id), name: [problemNo(p).replace(/^P/, 'p'), names.marker(p.file, p.marker)].filter(Boolean).join(': ') || names.name(p.file) } : { href: `#/c/${course.id}/t/${encodeURIComponent(r.topic!.id)}`, name: at?.title ?? r.topic!.title })
  return <header className={cx('fo-cover', !front && 'small')}>
    <h1>{title}</h1>
    {!front ? children : <>
    {(cells.length > 0 || left >= 0) && <p className="fo-facts">{[cells.length > 0 && `${cells.length} ${cells.length === 1 ? 'topic' : 'topics'}${whole ? `, ${whole} finished` : ''}`, left >= 0 && `Exam on ${new Date(`${course.exam}T12:00`).toLocaleDateString([], { day: 'numeric', month: 'long' })}, ${left === 0 ? 'today' : left === 1 ? 'tomorrow' : `in ${left} days`}`].filter(Boolean).map((x, i) => <span key={i}>{x}</span>)}</p>}
    {cells.length > 0 && <Register cells={cells} label="Topics" />}
    <div className="fo-acts">{goOn && !course.archived && <ButtonLink className="main" href={goOn.href}><span>{r!.why === 'new' ? 'Start with' : 'Go on with'} {goOn.name}</span><Icon name="next" size={18} /></ButtonLink>}{children}</div></>}
  </header>
}

/** What the margin of a topic says next to its text: how far its problems are, and the next one that is open. */
export function TopicMargin({ problems, status, names, topicId }: { problems: Problem[]; status: Map<string, State>; names: Shown; topicId: string }) {
  const name = (p: Problem) => `${names.name(p.file)}: ${p.marker.label} ${names.marker(p.file, p.marker)}`.trim(), done = problems.filter(p => status.get(p.key) === 'done').length, next = problems.find(p => status.get(p.key) === 'started') ?? problems.find(p => status.get(p.key) !== 'done')
  return <aside className="fo-margin" aria-label="Margin of the topic"><h2>On this page</h2><Outline />
    {problems.length > 0 && <section className="fo-practise"><h2>Problems<span>{done} of {problems.length}</span></h2>
      <Register cells={problemCells(problems, status, name, p => '#' + link(p, topicId))} label="Problems of this topic" />
      {next ? <ButtonLink className="main" href={'#' + link(next, topicId)}>{status.get(next.key) === 'started' ? 'Continue' : 'Solve'} {next.marker.label || 'the sheet'}<Icon name="next" size={18} /></ButtonLink> : <p>All of them are done.</p>}</section>}
  </aside>
}

/** A line across the top that fills up while a text is read. */
export function Reading() {
  const [part, setPart] = useState(0)
  useEffect(() => {
    const look = () => { const long = document.documentElement.scrollHeight - innerHeight; setPart(long > 40 ? Math.min(1, scrollY / long) : 0) }, t = setInterval(look, 1500)
    look(); addEventListener('scroll', look, { passive: true }); addEventListener('resize', look)
    return () => { clearInterval(t); removeEventListener('scroll', look); removeEventListener('resize', look) }
  }, [])
  return <i className="fo-reading" style={{ scale: `${part} 1` }} aria-hidden />
}

/** The problems that Previous and Next go through, above the paper. */
export function DeskRegister({ courseId, problems, problem, topic, names, onPick }: { courseId: string; problems: Problem[]; problem: Problem; topic: boolean; names: Shown; onPick: (p: Problem) => void }) {
  const status = useLive(async () => new Map((await db.list('progress', courseId)).map(p => [p.id, p.status])), ['progress'], [courseId])
  const cells = problemCells(problems, status ?? new Map(), p => `${topic ? names.name(p.file) + ', ' : ''}${names.marker(p.file, p.marker)}`)
  return <Register strip cells={cells} here={problem.key} label={topic ? 'Problems of this topic' : 'Problems of this sheet'} onPick={k => { const p = problems.find(p => p.key === k); if (p && p !== problem) onPick(p) }} />
}

/** The questions of a quiz. With a clock, every one of them can be opened at any time. Without, it only shows how it went. */
export function QuizRegister({ quiz, run, order, at, onPick }: { quiz: QuizRec; run: Going; order: number[]; at: number; onPick: (i: number) => void }) {
  const cells = order.map((n, i): Cell => { const right = run.own.includes(n) || isRight(quiz.questions[n], run.picks[n]); return { key: String(i), label: String(i + 1), name: `Question ${i + 1}`, ...(run.seen.includes(n) ? right ? { state: 'done' as const, note: 'right' } : { state: 'wrong' as const, note: 'not right' } : run.limit > 0 && right !== null ? { state: 'started' as const, note: 'answered' } : { state: 'open' as const }) } })
  return <Register cells={cells} here={String(at)} label="Questions" onPick={run.limit > 0 ? k => onPick(Number(k)) : undefined} />
}

/** The answers of a question by their letters on the keyboard: A for the first, B for the second. */
export function QuizKeys({ count, onPick }: { count: number; onPick: (k: number) => void }) {
  const pick = useRef(onPick); pick.current = onPick
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement, k = e.key.toLowerCase().charCodeAt(0) - 97
      if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey || k < 0 || k >= count || el.closest('textarea,select,[contenteditable],[role=dialog],input:not([type=radio],[type=checkbox])')) return
      e.preventDefault(); pick.current(k)
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [count])
  return null
}
