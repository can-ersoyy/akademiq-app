import { useEffect, useMemo, useRef, useState } from 'react'
import * as db from '../lib/db'
import { backend, type User } from '../lib/backend'
import { buildSnapshot, clearBriefingError, inDays, loadBriefingData, seenBriefing, useBriefing, type Snapshot } from '../lib/briefing'
import { dayOf } from '../lib/clock'
import { AMOUNTS, recordOf, shownOf, type Amount, type Known, type Shown } from '../lib/daily'
import { answer, type Grade } from '../lib/review'
import { span } from '../lib/stats'
import { syncSoon } from '../lib/sync'
import { shownOf as translated, type Shown as Names } from '../lib/translate'
import type { DailyRec } from '../lib/types'
import { Rich } from './bits'
import { Preparing, usePrepare } from './BriefingPrompt'
import { Explain } from './Explain'
import { reviewTarget } from './Review'
import { useLive } from './hooks'
import { MainTop } from './Main'
import { Content } from './Reader'
import { link } from './steps'
import { Button, Icon, IconButton, Meter, Row } from './kit'
import './daily.css'

const KEY = 'akademiq-daily', KINDS = ['course', 'file', 'progress', 'check', 'attempt', 'plan', 'lesson', 'review', 'term', 'log', 'hint', 'daily', 'translation', 'time', 'steps'] as const
const amountOf = (): Amount => { try { const a = localStorage.getItem(KEY); return a && a in AMOUNTS ? a as Amount : 'normal' } catch { return 'normal' } }
const NAMES: Record<Amount, string> = { light: 'A little', normal: 'Normal', much: 'A lot' }
/** So many open tasks are "up next". */
const NEXT = 5

/** One task of any course, ready to be shown. `rank`: lower comes first. */
interface Item { id: string; courseId: string; course: string; name: string; why: string; kind: 'Problem' | 'Topic'; href: string; done: boolean; rank: number; tick: () => void; skip: () => void }
type Card = Shown['cards'][number] & { courseId: string }

/** What can be done with the tasks of one course. */
function actions(courseId: string) {
  const change = (f: (r: DailyRec) => DailyRec) => { void db.update('daily', courseId, r => (r ? f(r) : r!)).then(() => syncSoon()) }
  return {
    tick: (key: string, on: boolean, topic?: string) => change(r => { const { [key]: _, ...rest } = r.ticked; return { ...r, ticked: on ? { ...rest, [key]: Date.now() } : rest, ...(topic && on ? { revised: { ...r.revised, [topic]: Date.now() } } : {}) } }),
    skip: (key: string) => change(r => ({ ...r, skipped: [...new Set([...r.skipped, key])] })),
  }
}

function itemsOf(k: Known, names: Names, s: Shown, examIn?: number): Item[] {
  const c = k.course, a = actions(c.id), course = names.title(c, k.plan), topics = k.plan ? names.plan(c, k.plan).topics : []
  // An exam that is near moves the tasks of its course up.
  const urgency = examIn !== undefined && examIn <= 21 ? examIn / 3 : 10
  const base = { courseId: c.id, course }
  const problems = s.problems.map(({ k: key, p, why, done }, i): Item => ({ ...base, id: `${c.id} ${key}`, kind: 'Problem', name: `${p.marker.label} ${names.marker(p.file, p.marker)}`.trim() || names.name(p.file), why, href: '#' + link(p), done, rank: i * 20 + urgency, tick: () => a.tick(key, !done), skip: () => a.skip(key) }))
  const again = s.topics.map((t, i): Item => ({ ...base, id: `${c.id} topic ${t.k}`, kind: 'Topic', name: topics.find(x => x.id === t.k)?.title ?? t.title, why: t.why, href: `#/c/${c.id}/t/${t.k}`, done: t.done, rank: i * 20 + 10 + urgency, tick: () => a.tick('topic ' + t.k, !t.done, t.k), skip: () => a.skip(t.k) }))
  return [...problems, ...again]
}

/** Tasks for today, for every course that is not in the archive. */
export function Daily({ user, onAccount }: { user: User | null; onAccount: () => void }) {
  const [day, setDay] = useState(() => dayOf(new Date())), [amount, setAmount] = useState(amountOf)
  // The page can stay open over midnight.
  useEffect(() => { const look = () => setDay(dayOf(new Date())), t = setInterval(look, 30_000); document.addEventListener('visibilitychange', look); return () => { clearInterval(t); document.removeEventListener('visibilitychange', look) } }, [])
  const data = useLive(async () => {
    const { knowns, stats } = await loadBriefingData()
    return { stats, list: await Promise.all(knowns.map(async known => ({ known, names: await translated(known.course) }))) }
  }, [...KINDS], [user?.id])
  useEffect(() => {
    for (const { known } of data?.list ?? []) { const next = recordOf(known); if (next) void db.put('daily', next).then(() => syncSoon()).catch(() => {}) }
  }, [data, day])
  const list = useMemo(() => (data?.list ?? []).map(({ known, names }) => ({ known, names, rec: known.last?.day === day ? known.last : undefined })).map(x => ({ ...x, shown: x.rec && shownOf(x.rec, x.known, amount) })), [data, day, amount])
  const snapshot = useMemo(() => (data ? buildSnapshot(data.list.map(x => x.known), data.stats) : null), [data, day])
  const all = list.reduce((n, x) => n + (x.shown?.all ?? 0), 0), done = list.reduce((n, x) => n + (x.shown?.done ?? 0), 0)
  const items = list.flatMap(x => (x.shown ? itemsOf(x.known, x.names, x.shown, snapshot?.courses.find(c => c.id === x.known.course.id)?.examIn) : [])).sort((a, b) => a.rank - b.rank)
  const cards: Card[] = list.flatMap(x => (x.shown?.cards ?? []).map(c => ({ ...c, courseId: x.known.course.id })))
  // What is ticked here stays in the queue, struck through, so nothing jumps away under the finger.
  const [ticked, setTicked] = useState<string[]>([])
  let open = 0
  const queue = items.filter(x => (ticked.includes(x.id) && x.done) || (!x.done && ++open <= NEXT))
  const review = useRef<HTMLElement>(null), first = items.find(x => !x.done), waiting = cards.filter(c => !c.done).length

  return <main className="home">
    <MainTop at="/daily" user={user} onAccount={onAccount} />
    {data && snapshot && <div className="home-in daily">
      <div className="title-row"><h1>Today</h1>{list.length > 0 && <label className="daily-amount">Per course<select value={amount} onChange={e => { const a = e.target.value as Amount; setAmount(a); try { localStorage.setItem(KEY, a) } catch { /* private mode */ } }}>{Object.entries(NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>}</div>
      {!list.length ? <p>Add a course first. Its tasks for the day then show up here. <a href="#/">Go to courses</a></p> : <>
        <Hero day={day} snapshot={snapshot} titles={Object.fromEntries(list.map(x => [x.known.course.id, x.names.title(x.known.course, x.known.plan)]))} done={done} all={all}
          start={first ? () => { location.hash = first.href } : waiting ? () => review.current?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' }) : undefined} />
        <Signals snapshot={snapshot} />
        <section className="daily-box" aria-labelledby="up-next">
          <header><h2 id="up-next">Up next</h2>{all > 0 && <span className="fine">{done === all ? 'Everything is done for today.' : `${done} of ${all} done`}</span>}</header>
          {queue.length ? <Tasks list={queue} course ticked={ticked} onTick={id => setTicked(t => [...t, id])} />
            : <p className="fine">{all ? 'No open problems or topics left.' : 'Nothing to do here yet. Tasks appear once a course has problems or topics.'}</p>}
        </section>
        {cards.length > 0 && <section className="daily-box daily-review" ref={review} aria-labelledby="quick-review">
          <header><h2 id="quick-review">Quick review</h2><span className="fine">{waiting ? `${waiting} open` : 'Done for today'}</span></header>
          <Questions cards={cards} />
        </section>}
        <details className="daily-fold">
          <summary>By course</summary>
          <div className="daily-courses">{list.map(x => <Course key={x.known.course.id} known={x.known} names={x.names} shown={x.shown} items={items.filter(i => i.courseId === x.known.course.id)} ticked={ticked} onTick={id => setTicked(t => [...t, id])} />)}</div>
        </details>
        <p className="fine">Tasks are drawn anew every day without AI. What you find hard, left unfinished or have not touched for a while comes up more often.</p>
      </>}
    </div>}
  </main>
}

function Hero({ day, snapshot, titles, done, all, start }: { day: string; snapshot: Snapshot; titles: Record<string, string>; done: number; all: number; start?: () => void }) {
  const { rec, state, error, fresh } = useBriefing(), { busy, prepare } = usePrepare(), running = state === 'running' || busy
  useEffect(() => { if (fresh) seenBriefing() }, [fresh])
  const exams = snapshot.courses.filter(c => c.examIn !== undefined).sort((a, b) => a.examIn! - b.examIn!)
  return <section className="daily-hero" aria-label="Today's briefing">
    <div className="daily-when">
      <p>{new Date(`${day}T12:00`).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}</p>
      {exams.length > 0 && <ul>{exams.map(c => <li key={c.id} className={c.examIn! <= 7 ? 'soon' : ''}>{titles[c.id]}: exam {inDays(c.examIn!)}</li>)}</ul>}
    </div>
    {rec ? <div className="daily-brief" key={rec.at}>
      <h2>{rec.headline}</h2>
      <p>{rec.summary}</p>
      {(rec.strengths.length > 0 || rec.focus.length > 0) && <div className="daily-points">
        {rec.strengths.length > 0 && <div><h3>Going well</h3><ul>{rec.strengths.map(x => <li key={x}>{x}</li>)}</ul></div>}
        {rec.focus.length > 0 && <div className="focus"><h3>Focus today</h3><ul>{rec.focus.map(x => <li key={x}>{x}</li>)}</ul></div>}
      </div>}
    </div> : <div className="daily-brief"><h2>{all && done === all ? 'Done for today' : 'Your day at a glance'}</h2><p>{all ? `${done} of ${all} tasks done.` : 'No tasks yet.'}</p></div>}
    {running && <Preparing />}
    {error && !running && <p className="note error">{error} This briefing was made on your device. <Button variant="text" onClick={clearBriefingError}>OK</Button></p>}
    {all > 0 && <Meter percent={(100 * done) / all} role="img" aria-label={`${done} of ${all} done`} />}
    <div className="brief-actions">
      {start && <Button variant="primary" onClick={start}>Start today's focus</Button>}
      {!rec && !running && <Button onClick={prepare}>Prepare today's briefing</Button>}
      {rec?.model === 'local' && !running && backend.signedIn() && <Button variant="text" onClick={prepare}>Write it with AI</Button>}
      {rec?.nextHref && <a className="daily-next" href={rec.nextHref}>{rec.nextLabel}</a>}
    </div>
  </section>
}

function Signals({ snapshot: s }: { snapshot: Snapshot }) {
  const tile = (name: string, value: string, more: string) => <div><dt>{name}</dt><dd><b>{value}</b><span>{more}</span></dd></div>
  return <dl className="daily-signals">
    {tile('Streak', `${s.streak}`, s.streak === 1 ? 'day in a row' : 'days in a row')}
    {tile('7-day time', span(s.weekMinutes * 60), 'studied')}
    {tile('Avg check score', s.score === null ? '–' : s.score.toLocaleString(), s.score === null ? 'no checks yet' : 'of 5')}
    {tile('Due cards', `${s.due}`, s.due ? 'to repeat' : 'nothing due')}
  </dl>
}

function Tasks({ list, course, ticked, onTick }: { list: Item[]; course?: boolean; ticked: string[]; onTick: (id: string) => void }) {
  return <ul className="daily-list">{list.map(x => <li key={x.id} className={x.done ? 'done' : ''}>
    <button className={'daily-tick' + (x.done ? ' on' : '') + (x.done && ticked.includes(x.id) ? ' pop' : '')} role="checkbox" aria-checked={x.done} aria-label={`Done: ${x.name}`} onClick={() => { if (!x.done) onTick(x.id); x.tick() }}><Icon name="check" size={18} /></button>
    <a href={x.href}><b>{x.name}</b><small>{course && <em>{x.course}</em>}{x.kind}</small><span>{x.why}</span></a>
    {!x.done && <IconButton label={`Something else instead of ${x.name}`} hint="Something else" icon="shuffle" size={18} onClick={x.skip} />}
  </li>)}</ul>
}

function Course({ known: k, names, shown: s, items, ticked, onTick }: { known: Known; names: Names; shown?: Shown; items: Item[]; ticked: string[]; onTick: (id: string) => void }) {
  const c = k.course, problems = items.filter(x => x.kind === 'Problem'), topics = items.filter(x => x.kind === 'Topic')
  return <section className="daily-course"><header><h2><a href={`#/c/${c.id}`}>{names.title(c, k.plan)}</a></h2><span className="fine">{s?.all ? s.done === s.all ? 'Done for today' : `${s.done} of ${s.all}` : ''}</span></header>
    {!s?.all ? <p className="fine">Nothing to do here yet. Tasks appear once the course has problems or topics.</p> : <>
      {problems.length > 0 && <><h3>Problems</h3><Tasks list={problems} ticked={ticked} onTick={onTick} /></>}
      {topics.length > 0 && <><h3>Topics</h3><Tasks list={topics} ticked={ticked} onTick={onTick} /></>}
      {s.cards.length > 0 && <p className="fine">{s.cards.filter(x => x.done).length} of {s.cards.length} questions answered, in Quick review above.</p>}
    </>}
  </section>
}

/** One question after the other. The answers count for the repetition of the course as well. */
function Questions({ cards }: { cards: Card[] }) {
  const [open, setOpen] = useState(false), [late, setLate] = useState<string[]>([]), todo = cards.filter(c => !c.done).sort((a, b) => late.indexOf(a.k) - late.indexOf(b.k)), c = todo[0]
  useEffect(() => setOpen(false), [c?.k])
  if (!c) return <p className="daily-ready"><Icon name="check" size={18} />All {cards.length === 1 ? '' : cards.length + ' '}answered</p>
  const grade = (g: Grade) => { setOpen(false); if (g === 'again') setLate(l => [...l.filter(k => k !== c.k), c.k]); void answer(c.courseId, { id: c.k, q: c.q, a: c.a, review: c.review }, g) }
  return <div className="daily-card" key={c.k}><p className="fine">{cards.length - todo.length + 1} of {cards.length}. {c.why}{c.href && <> · <a href={c.href}>To the topic</a></>}</p><Explain place={`daily/${c.k}/q`} where={{ courseId: c.courseId, title: 'Review' }} edit={reviewTarget(c.courseId, c.k, 'q')}><Rich text={c.q} /></Explain>
    {open ? <><div className="daily-answer"><Explain place={`daily/${c.k}/a`} where={{ courseId: c.courseId, title: 'Review' }} edit={reviewTarget(c.courseId, c.k, 'a')}><Content text={c.a} images={[]} /></Explain></div><Row><Button variant="danger" onClick={() => grade('again')}>Forgotten</Button><Button onClick={() => grade('hard')}>Hard</Button><Button onClick={() => grade('got')}>Got it</Button><Button variant="primary" onClick={() => grade('easy')}>Easy</Button></Row></>
      : <Row><Button variant="primary" onClick={() => setOpen(true)}>Show answer</Button></Row>}</div>
}
