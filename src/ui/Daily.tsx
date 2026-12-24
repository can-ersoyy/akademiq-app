import { useEffect, useMemo, useState } from 'react'
import * as db from '../lib/db'
import type { User } from '../lib/backend'
import { dayOf } from '../lib/clock'
import { AMOUNTS, recordOf, shownOf, type Amount, type Known, type Shown } from '../lib/daily'
import { byOrder } from '../lib/order'
import { answer, type Grade } from '../lib/review'
import { syncSoon } from '../lib/sync'
import { shownOf as translated, type Shown as Names } from '../lib/translate'
import type { DailyRec } from '../lib/types'
import { Icon, Rich } from './bits'
import { useLive } from './hooks'
import { MainTop } from './Main'
import { Content } from './Reader'
import { link } from './steps'

const KEY = 'akademiq-daily', KINDS = ['course', 'file', 'progress', 'check', 'attempt', 'plan', 'lesson', 'review', 'term', 'log', 'hint', 'daily', 'translation'] as const
const amountOf = (): Amount => { try { const a = localStorage.getItem(KEY); return a && a in AMOUNTS ? a as Amount : 'normal' } catch { return 'normal' } }
const NAMES: Record<Amount, string> = { light: 'A little', normal: 'Normal', much: 'A lot' }

/** Tasks for today, for every course that is not in the archive. */
export function Daily({ user, onAccount }: { user: User | null; onAccount: () => void }) {
  const [day, setDay] = useState(() => dayOf(new Date())), [amount, setAmount] = useState(amountOf)
  // The page can stay open over midnight.
  useEffect(() => { const look = () => setDay(dayOf(new Date())), t = setInterval(look, 30_000); document.addEventListener('visibilitychange', look); return () => { clearInterval(t); document.removeEventListener('visibilitychange', look) } }, [])
  const data = useLive(async () => Promise.all((await db.list('course')).filter(c => !c.deleted && !c.archived).sort(byOrder).map(async course => {
    const id = course.id, [plan, files, progress, checks, attempts, lessons, reviews, terms, logs, hints, last] = await Promise.all([db.get('plan', id), db.list('file', id), db.list('progress', id), db.list('check', id), db.list('attempt', id), db.list('lesson', id), db.list('review', id), db.list('term', id), db.list('log', id), db.list('hint', id), db.get('daily', id)])
    return { known: { course, plan, files, progress, checks, attempts, lessons, reviews, terms, logs, hints, last } satisfies Known, names: await translated(course) }
  })), [...KINDS], [user?.id])
  useEffect(() => {
    for (const { known } of data ?? []) { const next = recordOf(known); if (next) void db.put('daily', next).then(() => syncSoon()).catch(() => {}) }
  }, [data, day])
  const list = useMemo(() => (data ?? []).map(({ known, names }) => ({ known, names, rec: known.last?.day === day ? known.last : undefined })).map(x => ({ ...x, shown: x.rec && shownOf(x.rec, x.known, amount) })), [data, day, amount])
  const all = list.reduce((n, x) => n + (x.shown?.all ?? 0), 0), done = list.reduce((n, x) => n + (x.shown?.done ?? 0), 0)
  return <main className="home">
    <MainTop at="/daily" user={user} onAccount={onAccount} />
    {data && <div className="home-in daily">
      <div className="title-row"><h1>Today</h1><label className="daily-amount">Per course<select value={amount} onChange={e => { const a = e.target.value as Amount; setAmount(a); try { localStorage.setItem(KEY, a) } catch { /* private mode */ } }}>{Object.entries(NAMES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label></div>
      {!data.length ? <p>Add a course first. Its tasks for the day then show up here. <a href="#/">Go to courses</a></p> : <>
        <div className="daily-sum"><p>{new Date(`${day}T12:00`).toLocaleDateString([], { weekday: 'long', day: 'numeric', month: 'long' })}. {all ? done === all ? 'Everything is done for today.' : `${done} of ${all} done.` : ''}</p>{all > 0 && <div className="meter" role="img" aria-label={`${done} of ${all} done`}><i style={{ width: `${(100 * done) / all}%` }} /></div>}</div>
        {list.map(x => <Today key={x.known.course.id} known={x.known} names={x.names} rec={x.rec} shown={x.shown} />)}
        <p className="fine">Drawn anew every day. What you find hard, left unfinished or have not touched for a while comes up more often. No AI is used for this.</p>
      </>}
    </div>}
  </main>
}

function Today({ known: k, names, rec, shown: s }: { known: Known; names: Names; rec?: DailyRec; shown?: Shown }) {
  const c = k.course, change = (f: (r: DailyRec) => DailyRec) => { void db.update('daily', c.id, r => (r ? f(r) : r!)).then(() => syncSoon()) }
  const tick = (key: string, on: boolean, topic?: string) => change(r => { const { [key]: _, ...rest } = r.ticked; return { ...r, ticked: on ? { ...rest, [key]: Date.now() } : rest, ...(topic && on ? { revised: { ...r.revised, [topic]: Date.now() } } : {}) } })
  const skip = (key: string) => change(r => ({ ...r, skipped: [...new Set([...r.skipped, key])] }))
  const left = c.exam ? Math.round((new Date(`${c.exam}T12:00`).getTime() - new Date(`${dayOf(new Date())}T12:00`).getTime()) / 86_400_000) : 0, topics = k.plan ? names.plan(c, k.plan).topics : []
  const box = (done: boolean, name: string, f?: () => void) => <button className={'daily-tick' + (done ? ' on' : '')} role="checkbox" aria-checked={done} aria-label={`Done: ${name}`} onClick={f}><Icon name="check" size={18} /></button>
  const aside = (key: string, name: string) => <button className="icon" aria-label={`Something else instead of ${name}`} title="Something else" onClick={() => skip(key)}><Icon name="shuffle" size={18} /></button>
  return <section className="daily-course"><header><h2><a href={`#/c/${c.id}`}>{names.title(c, k.plan)}</a></h2><span className="fine">{s?.all ? s.done === s.all ? 'Done for today' : `${s.done} of ${s.all}` : ''}{left > 0 && `${s?.all ? ', ' : ''}exam in ${left} ${left === 1 ? 'day' : 'days'}`}</span></header>
    {!s?.all || !rec ? <p className="fine">Nothing to do here yet. Tasks appear once the course has problems or topics.</p> : <>
      {s.problems.length > 0 && <><h3>Problems</h3><ul className="daily-list">{s.problems.map(({ k: key, p, why, done }) => { const name = `${p.marker.label} ${names.marker(p.file, p.marker)}`.trim() || names.name(p.file); return <li key={key} className={done ? 'done' : ''}>{box(done, name, () => tick(key, !done))}<a href={'#' + link(p)}><b>{name}</b><small>{names.name(p.file)}</small><span>{why}</span></a>{!done && aside(key, name)}</li> })}</ul></>}
      {s.topics.length > 0 && <><h3>Topics</h3><ul className="daily-list">{s.topics.map(t => { const name = topics.find(x => x.id === t.k)?.title ?? t.title; return <li key={t.k} className={t.done ? 'done' : ''}>{box(t.done, name, () => tick('topic ' + t.k, !t.done, t.k))}<a href={`#/c/${c.id}/t/${t.k}`}><b>{name}</b><span>{t.why}</span></a>{!t.done && aside(t.k, name)}</li> })}</ul></>}
      {s.cards.length > 0 && <><h3>Questions</h3><Questions courseId={c.id} cards={s.cards} /></>}
    </>}
  </section>
}

/** One question after the other. The answers count for the repetition of the course as well. */
function Questions({ courseId, cards }: { courseId: string; cards: Shown['cards'] }) {
  const [open, setOpen] = useState(false), [late, setLate] = useState<string[]>([]), todo = cards.filter(c => !c.done).sort((a, b) => late.indexOf(a.k) - late.indexOf(b.k)), c = todo[0]
  useEffect(() => setOpen(false), [c?.k])
  if (!c) return <p className="daily-ready"><Icon name="check" size={18} />All {cards.length === 1 ? '' : cards.length + ' '}answered</p>
  const grade = (g: Grade) => { setOpen(false); if (g === 'again') setLate(l => [...l.filter(k => k !== c.k), c.k]); void answer(courseId, { id: c.k, q: c.q, a: c.a, review: c.review }, g) }
  return <div className="daily-card"><p className="fine">{cards.length - todo.length + 1} of {cards.length}. {c.why}{c.href && <> · <a href={c.href}>To the topic</a></>}</p><Rich text={c.q} />
    {open ? <><div className="daily-answer"><Content text={c.a} images={[]} /></div><div className="row"><button className="danger" onClick={() => grade('again')}>Forgotten</button><button onClick={() => grade('hard')}>Hard</button><button onClick={() => grade('got')}>Got it</button><button className="main" onClick={() => grade('easy')}>Easy</button></div></>
      : <div className="row"><button className="main" onClick={() => setOpen(true)}>Show answer</button></div>}</div>
}
