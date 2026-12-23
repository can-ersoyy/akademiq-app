import { useMemo, useState, type ReactNode } from 'react'
import * as db from '../lib/db'
import type { User } from '../lib/backend'
import type { PlanRec } from '../lib/types'
import { pretty } from '../lib/course'
import { byOrder } from '../lib/order'
import { span, statsOf, type Part, type Stats } from '../lib/stats'
import { writePractice } from '../lib/practice'
import { aiError } from '../lib/check'
import { go, useLive } from './hooks'
import { inPoints, link } from './steps'
import { MainTop } from './Main'

const score = (n: number) => n.toLocaleString([], { maximumFractionDigits: 1 })
const date = (day: string, o: Intl.DateTimeFormatOptions) => new Date(`${day}T12:00`).toLocaleDateString([], o)

export function Analytics({ user, only, onAccount }: { user: User | null; only: string | null; onAccount: () => void }) {
  const data = useLive(async () => {
    const [courses, files, progress, checks, times, plans, attempts] = await Promise.all([db.list('course'), db.list('file'), db.list('progress'), db.list('check'), db.list('time'), db.list('plan'), db.list('attempt')])
    return { courses: courses.filter(c => !c.deleted).sort(byOrder), files, progress, checks, times, plans, attempts }
  }, ['course', 'file', 'progress', 'check', 'time', 'plan', 'attempt'], [user?.id])
  const at = data?.courses.some(c => c.id === only) ? only : null
  const s = useMemo(() => (data ? statsOf(data, at) : null), [data, at])
  // The time and results of archived courses still count, but nobody is asked to go on with them.
  const again = s?.again.filter(x => at || !data!.courses.find(c => c.id === x.problem.file.courseId)?.archived) ?? []
  return <main className="home">
    <MainTop at="/analytics" user={user} onAccount={onAccount} />
    {data && s && <div className="home-in stats">
      <div className="title-row"><h1>Analytics</h1>{data.courses.length > 1 && <select aria-label="Course" value={at ?? ''} onChange={e => go('/analytics' + (e.target.value ? '/' + e.target.value : ''), true)}><option value="">All courses</option>{data.courses.map(c => <option key={c.id} value={c.id}>{c.title}{c.archived ? ' (archive)' : ''}</option>)}</select>}</div>
      {!data.courses.length ? <p>Add a course first. Your progress then shows up here. <a href="#/">Go to courses</a></p> : <>
        <dl className="tiles">
          <Tile name="Problems done" value={`${s.done}`} more={`of ${s.all}${s.started ? `, ${s.started} started` : ''}`} />
          <Tile name="Studied, last 7 days" value={span(s.week)} more={s.before ? `${span(s.before)} the week before` : `${span(s.total)} in total`} />
          <Tile name="Average check score" value={s.score === null ? 'None yet' : `${score(s.score)} of 5`} more={s.score === null ? 'Use “Check my work” on a problem' : `from ${s.checked} checked ${s.checked === 1 ? 'problem' : 'problems'}`} />
          <Tile name="Days in a row" value={`${s.streak}`} more={s.streak ? 'Keep it going' : 'Study today to start'} />
        </dl>
        <Days key={at} days={s.days} total={s.total} />
        {!at && data.courses.length > 1 && <Parts title="Courses" list={s.courses} to={p => `#/analytics/${p.id}`} />}
        {(at || data.courses.length === 1) && s.kinds.length > 1 && <Parts title="Exercises and exams" list={s.kinds} to={p => `#/c/${s.courses[0].id}/${p.id}`} />}
        {at && s.topics.some(t => t.all) && <Parts title="Topics" list={s.topics.filter(t => t.all)} to={p => `#/c/${at}/t/${p.id}`} />}
        {at && s.weak.length > 0 && <WeakSpots course={data.courses.find(c => c.id === at)!} list={s.weak} plan={data.plans.find(p => p.courseId === at)} />}
        {s.exams.length > 0 && <section><h2>Exam mode results</h2><p className="fine">What you wrote in time, newest first.</p><More list={s.exams} first={3} className="part-list">{x => <li key={x.id}><a href={`#/c/${x.courseId}/a/${x.id}`}><b>{x.title}</b><span className="meter" role="img" aria-label={`${x.percent} percent`}><i style={{ width: `${x.percent}%` }} /></span><span className="facts"><span>{x.percent} %</span><span>{score(x.points)} of {score(x.max)} points</span><span>{new Date(x.at).toLocaleDateString([], { day: 'numeric', month: 'short' })}</span></span></a></li>}</More></section>}
        {again.length > 0 && <section><h2>Worth another try</h2><p className="fine">Problems with 60 % of the points or less in their newest check.</p>
          <More list={again} first={3} className="again">{({ problem: p, score: n }) => <li key={p.key}><a href={'#' + link(p)}><b>{p.marker.label} {p.marker.title}</b><small>{pretty(p.file.name)}{!at && data.courses.length > 1 && `, ${data.courses.find(c => c.id === p.file.courseId)?.title}`}</small><span>{score(inPoints(n, p.marker.points).got)} of {score(inPoints(n, p.marker.points).of)}</span></a></li>}</More></section>}
        {at && <a className="button" href={`#/c/${at}`}>Open course</a>}
      </>}
    </div>}
  </main>
}

/** The first entries of a list, and the rest on request. */
function More<T>({ list, first, className, children }: { list: T[]; first: number; className: string; children: (x: T) => ReactNode }) {
  const [all, setAll] = useState(false)
  return <><ul className={className}>{(all ? list : list.slice(0, first)).map(children)}</ul>{list.length > first && <button className="text more" onClick={() => setAll(!all)}>{all ? 'Show fewer' : `Show all ${list.length}`}</button>}</>
}

/** Topics where the checks and mock exams lost points, with practice problems made on the spot. */
function WeakSpots({ course, list, plan }: { course: NonNullable<Awaited<ReturnType<typeof import('../lib/db').get<'course'>>>>; list: Part[]; plan?: PlanRec }) {
  const [busy, setBusy] = useState(''), [error, setError] = useState('')
  const practise = async (p: Part) => {
    setBusy(p.id); setError('')
    try { await writePractice(course, plan!.topics.find(t => t.id === p.id)!, 'mixed') } catch (e) { setError(aiError(e)) }
    setBusy('')
  }
  return <section><h2>Weak spots</h2><p className="fine">Topics where checks and mock exams lost points, worst first. Practise exactly these.</p>
    <More list={list} first={4} className="part-list">{p => <li key={p.id} className="weak">
      <a href={`#/c/${course.id}/t/${p.id}`}><b>{p.title}</b><span className="meter" role="img" aria-label={`Score ${score(p.score!)} of 5`}><i style={{ width: `${(100 * p.score!) / 5}%` }} /></span><span className="facts"><span>{p.done} of {p.all} done</span><span>Score {score(p.score!)} of 5</span></span></a>
      <button disabled={busy !== ''} onClick={() => void practise(p)}>{busy === p.id ? 'Making problems' : 'Practise this topic'}</button>
    </li>}</More>
    {error && <p className="bad" role="alert">{error}</p>}
  </section>
}

function Tile({ name, value, more }: { name: string; value: string; more: string }) { return <div><dt>{name}</dt><dd><b>{value}</b><span>{more}</span></dd></div> }

/** Study time of the last two weeks. Touching or focusing a day shows its exact time. */
function Days({ days, total }: { days: Stats['days']; total: number }) {
  const [pick, setPick] = useState(-1)
  const most = Math.max(...days.map(d => d.seconds)) / 60
  // The scale ends on a round number of minutes that is easy to halve.
  const top = [10, 20, 30, 60, 120, 240, 360, 480, 720, 1440].find(n => n >= most) ?? 1440
  const long = (d: Stats['days'][number]) => `${date(d.day, { weekday: 'long', day: 'numeric', month: 'long' })}: ${span(d.seconds)}`
  return <section><h2>Study time per day</h2>
    <p className="fine" role="status">{pick >= 0 ? long(days[pick]) : total ? 'The last 14 days. Tap a day for its exact time.' : 'Counting starts now, whenever you work in a course.'}</p>
    <div className="days" onPointerLeave={() => setPick(-1)}>
      {[1, 0.5, 0].map(f => <span key={f} className="line" style={{ bottom: `calc(1.6rem + (100% - 1.6rem) * ${f})` }}>{f ? span(top * f * 60) : '0'}</span>)}
      <div className="day-row">{days.map((d, i) => <button key={d.day} aria-label={long(d)} className={pick === i ? 'on' : ''} onPointerEnter={() => setPick(i)} onFocus={() => setPick(i)} onBlur={() => setPick(-1)} onClick={() => setPick(i)}>
        <span className="col"><i style={{ height: `${(100 * d.seconds) / 60 / top}%` }} /></span><span className="tick-name">{date(d.day, { weekday: 'narrow' })}</span></button>)}</div>
    </div></section>
}

function Parts({ title, list, to }: { title: string; list: Part[]; to: (p: Part) => string }) {
  return <section><h2>{title}</h2><ul className="part-list">{list.map(p => <li key={p.id}><a href={to(p)}>
    <b>{p.title}</b>
    <span className="meter" role="img" aria-label={`${p.done} of ${p.all} problems done`}><i style={{ width: `${p.all ? (100 * p.done) / p.all : 0}%` }} /></span>
    <span className="facts"><span>{p.done} of {p.all} done</span><span>{p.score === null ? 'Not checked yet' : `Score ${score(p.score)} of 5`}</span>{p.seconds !== undefined && <span>{span(p.seconds)}{p.last ? `, last on ${new Date(p.last).toLocaleDateString([], { day: 'numeric', month: 'short' })}` : ''}</span>}</span>
  </a></li>)}</ul></section>
}
