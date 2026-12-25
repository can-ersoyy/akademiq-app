import { useMemo, useState, type ReactNode } from 'react'
import * as db from '../../lib/db'
import type { User } from '../../lib/backend'
import { span, statsOf } from '../../lib/stats'
import { CourseGrid, type CourseCard } from '../CourseGrid'
import { dailyCells, useDaily } from '../Daily'
import { useLive } from '../hooks'
import { link } from '../steps'
import { Button, ButtonLink, Icon } from '../kit'
import { useVolumes, type Volume } from './data'
import { daysTo, problemCells, problemNo, resumeOf, statusOf, topicCells, type Resume } from './overview'
import { Marks, Register } from './Register'

const day = (d: string | Date, o: Intl.DateTimeFormatOptions) => (typeof d === 'string' ? new Date(`${d}T12:00`) : d).toLocaleDateString([], o)
const inDays = (n: number) => (n === 0 ? 'today' : n === 1 ? 'tomorrow' : `in ${n} days`)

/** The main page of Folio: where to go on, every course with its register, what is due today, and how the week went. */
export function Dashboard({ user, cards, onMenu, onAdd, children }: { user: User | null; cards: CourseCard[]; onMenu: (courseId: string) => void; onAdd: () => void; children: ReactNode }) {
  const volumes = useVolumes(user?.id), daily = useDaily(user?.id), resume = useMemo(() => volumes && resumeOf(volumes), [volumes])
  const exams = (volumes ?? []).filter(v => v.course.exam && !v.course.archived).map(v => ({ v, left: daysTo(v.course.exam!) })).filter(x => x.left >= 0).sort((a, b) => a.left - b.left)
  const byId = new Map(volumes?.map(v => [v.course.id, v]))
  return <div className="fo-home">
    <header className="fo-head"><h1>{day(new Date(), { weekday: 'long', day: 'numeric', month: 'long' })}</h1><Button variant="primary" onClick={onAdd}><Icon name="plus" size={18} />Add course</Button></header>
    {resume && <GoOn r={resume} v={resume.book as Volume} />}
    <section className="fo-courses"><h2>Courses</h2>
      {cards.length ? <CourseGrid list={cards} onMenu={onMenu} row={c => <Volumes c={c} v={byId.get(c.course.id)} />} /> : <p>All your courses are in the archive.</p>}
      {children}</section>
    <div className="fo-side">
      <Today daily={daily} />
      {exams.length > 0 && <section className="fo-exams"><h2>Exams ahead</h2><ul>{exams.slice(0, 4).map(({ v, left }) => <li key={v.course.id} data-hue={v.hue}><a href={`#/c/${v.course.id}`}><b>{v.title}</b><span>{day(v.course.exam!, { weekday: 'short', day: 'numeric', month: 'short' })}, {inDays(left)}</span></a></li>)}</ul></section>}
      <Week account={user?.id} />
    </div>
  </div>
}

/** One course on the shelf: its name, what is in it, and its topics as a register. */
function Volumes({ c, v }: { c: CourseCard; v?: Volume }) {
  const cells = useMemo(() => (v ? topicCells(v, v.plan && v.names.plan(v.course, v.plan).topics) : []), [v])
  const count = (n: number, one: string) => n > 0 && `${n} ${n === 1 ? one : one + 's'}`
  return <div className="fo-row">
    <a href={`#/c/${c.course.id}`}><h3>{c.title}</h3><span>{[count(c.topics, 'topic'), count(c.sheets, 'sheet'), count(c.exams, 'past exam')].filter(Boolean).join(', ') || 'Nothing in it yet'}</span></a>
    {c.all > 0 && <p className="fo-count"><b>{c.done}</b> of {c.all}<span className="unseen"> problems done</span></p>}
    {cells.length > 0 && <><Register label={`Topics of ${c.title}`} cells={cells} /><Marks label={`${cells.filter(x => x.state === 'done').length} of ${cells.length} topics finished`} cells={cells} /></>}
  </div>
}

const WHY: Record<Resume['why'], string> = { going: 'Pick up where you stopped', next: 'Next in line', new: 'Start here' }
function GoOn({ r, v }: { r: Resume; v: Volume }) {
  const { problem: p, topic } = r, names = v.names, shown = topic && v.plan ? names.plan(v.course, v.plan).topics.find(t => t.id === topic.id) ?? topic : topic
  const nameOf = (x: NonNullable<typeof p>) => `${x.marker.label} ${names.marker(x.file, x.marker)}`.trim() || names.name(x.file), href = p ? '#' + link(p, topic?.id) : `#/c/${v.course.id}/t/${encodeURIComponent(topic!.id)}`
  const cells = p ? problemCells(r.list, statusOf(v), nameOf, x => '#' + link(x, topic?.id)) : topicCells(v, names.plan(v.course, v.plan!).topics)
  return <section className="fo-resume" data-hue={v.hue}><h2>{WHY[r.why]}</h2>
    <p className="fo-what">{p ? names.marker(p.file, p.marker) || nameOf(p) : shown!.title}</p>
    <p className="fo-from">{[p && names.marker(p.file, p.marker) && problemNo(p), p && (shown ? shown.title : names.name(p.file)), v.title].filter(Boolean).join(', ')}</p>
    <ButtonLink className="main" href={href}>{r.why === 'going' ? 'Continue' : p ? 'Open the problem' : r.why === 'new' ? 'Start reading' : 'Open the topic'}<Icon name="next" size={18} /></ButtonLink>
    {cells.length > 1 && <Register cells={cells} here={p ? p.key : topic!.id} label={p ? topic ? 'Problems of this topic' : 'Problems of this sheet' : 'Topics of this course'} />}
  </section>
}

/** The study time of two weeks: this one against the one before. */
function Week({ account }: { account?: string }) {
  const s = useLive(async () => { const [courses, progress, checks, times] = await Promise.all([db.list('course'), db.list('progress'), db.list('check'), db.list('time')]); return statsOf({ courses, progress, checks, times, files: [], plans: [] }, null) }, ['course', 'progress', 'check', 'time'], [account])
  const [pick, setPick] = useState(-1)
  if (!s) return null
  const most = Math.max(60, ...s.days.map(d => d.seconds)), long = (i: number) => `${day(s.days[i].day, { weekday: 'long', day: 'numeric', month: 'short' })}: ${span(s.days[i].seconds)}`
  return <section className="fo-week"><h2><a href="#/analytics">Last 7 days</a></h2>
    <p className="fo-number"><b>{span(s.week)}</b><span role="status">{pick >= 0 ? long(pick) : [s.before > 0 && `${span(s.before)} the week before`, s.streak > 0 && `${s.streak} ${s.streak === 1 ? 'day' : 'days'} in a row`].filter(Boolean).join(', ') || 'Counted while you work in a course'}</span></p>
    <ol className="fo-days" aria-label="Study time per day, the last 14 days" onPointerLeave={() => setPick(-1)}>{s.days.map((d, i) => <li key={d.day} className={i > 6 ? 'now' : ''} onPointerEnter={() => setPick(i)} onClick={() => setPick(i)}><span className="unseen">{long(i)}</span><i style={{ height: `${(100 * d.seconds) / most}%` }} aria-hidden /><small aria-hidden>{day(d.day, { weekday: 'narrow' })}</small></li>)}</ol>
  </section>
}

/** The first open tasks of today, across all courses. */
function Today({ daily: d }: { daily: ReturnType<typeof useDaily> }) {
  if (!d.data || !d.all) return null
  const open = d.list.flatMap(({ known: { course, plan }, names, shown: s }) => (s ? [
    ...s.problems.filter(x => !x.done).map(x => ({ key: x.k, course, name: names.marker(x.p.file, x.p.marker) || `${names.name(x.p.file)} ${x.p.marker.label}`.trim(), why: [names.marker(x.p.file, x.p.marker) && problemNo(x.p), names.marker(x.p.file, x.p.marker) && names.name(x.p.file), x.why].filter(Boolean).join(', '), href: '#' + link(x.p) })),
    ...s.topics.filter(x => !x.done).map(x => ({ key: x.k, course, name: (plan && names.plan(course, plan).topics.find(t => t.id === x.k)?.title) ?? x.title, why: x.why, href: `#/c/${course.id}/t/${x.k}` })),
    ...(s.cards.some(x => !x.done) ? [{ key: 'cards', course, name: `${s.cards.filter(x => !x.done).length} questions`, why: 'To repeat', href: '#/daily' }] : []),
  ] : []))
  return <section className="fo-today"><h2><a href="#/daily">Today</a><span>{d.done} of {d.all}</span></h2>
    <Marks label={`${d.done} of ${d.all} tasks done`} cells={dailyCells(d.list)} />
    {open.length ? <ul>{open.slice(0, 4).map(t => <li key={t.course.id + t.key} data-hue={d.hues.get(t.course.id)}><a href={t.href}><b>{t.name}</b><span>{t.why}</span></a></li>)}</ul> : <p>Everything is done for today.</p>}
    {open.length > 4 && <a className="fo-more" href="#/daily">{open.length - 4} more</a>}
  </section>
}
