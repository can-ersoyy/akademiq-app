import { createPortal } from 'react-dom'
import * as db from '../lib/db'
import { dayOf } from '../lib/clock'
import { problemsOf } from '../lib/course'
import { queue } from '../lib/review'
import { statsOf } from '../lib/stats'
import { shownOf } from '../lib/translate'
import { openCommandPalette } from './CommandPalette'
import { MenuButton, type CourseCard } from './CourseGrid'
import { useLive } from './hooks'
import { usePhone } from './Phone'
import { link } from './steps'
import { Button, Icon, Meter } from './kit'
import './mobile.css'

const TABS = [['/', 'Courses', 'home'], ['/daily', 'Today', 'days'], ['/inbox', 'Inbox', 'link']] as const

/** The bar for the thumb at the bottom of the main pages. Only on phones.
 *  It stands in the body: inside the page, the animation of `.page-enter` would keep it from staying in place. */
export function MobileTabs({ at }: { at: string }) {
  if (!usePhone()) return null
  return createPortal(<nav className="mobile-tabs" aria-label="Tab bar">
    {TABS.map(([to, name, icon]) => <a key={to} href={'#' + to} aria-current={to === at ? 'page' : undefined}><Icon name={icon} size={22} /><span>{name}</span></a>)}
    <button type="button" aria-haspopup="dialog" onClick={openCommandPalette}><Icon name="find" size={22} /><span>Search</span></button>
  </nav>, document.body)
}

const daysTo = (day: string) => Math.round((new Date(`${day}T12:00`).getTime() - new Date(`${dayOf(new Date())}T12:00`).getTime()) / 86_400_000)

interface Go { to: string; title: string; sub: string; label: string }

/** Where to go on: the small lesson left in the middle, else the problem begun last, else the first course. */
async function resume(list: CourseCard[]): Promise<Go> {
  const byId = new Map(list.map(c => [c.course.id, c]))
  const open = (await db.list('steps')).filter(s => s.place && !s.place.done && byId.has(s.courseId)).sort((a, b) => b.place!.at - a.place!.at)
  for (const s of open) {
    const { course, title } = byId.get(s.courseId)!, plan = await db.get('plan', course.id)
    if (!plan?.topics.some(t => t.id === s.topicId)) continue
    const topic = (await shownOf(course)).plan(course, plan).topics.find(t => t.id === s.topicId)!, n = Number(s.id.slice(s.id.lastIndexOf('/') + 1))
    return { to: `/c/${course.id}/learn/${encodeURIComponent(s.topicId)}${Number.isInteger(n) ? `/${n + 1}` : ''}`, title: s.title, sub: `${topic.title} · ${title}`, label: 'Continue' }
  }
  const begun = (await db.list('progress')).filter(p => p.status === 'started' && byId.has(p.courseId)).sort((a, b) => b.at - a.at)
  for (const g of begun) {
    const p = (await db.list('file', g.courseId)).filter(f => !f.deleted && !f.replacedBy && (f.category === 'exercise' || f.category === 'exam')).flatMap(problemsOf).find(p => p.key === g.id)
    if (p) return { to: link(p), title: `${p.marker.label} ${p.marker.title}`.trim() || 'Your problem', sub: byId.get(g.courseId)!.title, label: 'Continue' }
  }
  return { to: `/c/${list[0].course.id}`, title: list[0].title, sub: 'Open your course', label: 'Start' }
}

/** The main page on a phone: go on with one tap, a few short ways, then the courses. */
export function MobileHome({ list, onMenu, onAdd }: { list: CourseCard[]; onMenu: (courseId: string) => void; onAdd: () => void }) {
  const ids = list.map(c => c.course.id).join()
  const next = useLive(() => resume(list), ['course', 'plan', 'steps', 'progress', 'file', 'translation'], [ids])
  const due = useLive(async () => {
    const each = await Promise.all(list.map(async c => ({ id: c.course.id, n: (await queue(c.course.id)).filter(i => i.review).length })))
    return { all: each.reduce((n, x) => n + x.n, 0), most: each.sort((a, b) => b.n - a.n)[0] }
  }, ['lesson', 'term', 'review'], [ids])
  const streak = useLive(async () => {
    const [courses, files, progress, checks, times, plans, attempts] = await Promise.all([db.list('course'), db.list('file'), db.list('progress'), db.list('check'), db.list('time'), db.list('plan'), db.list('attempt')])
    return statsOf({ courses, files, progress, checks, times, plans, attempts }, null).streak
  }, ['course', 'file', 'progress', 'check', 'time', 'attempt'], [])
  const now = new Date(), hour = now.getHours()
  return <div className="pocket">
    <header className="pocket-head">
      <div><p>{now.toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}</p><h1>{hour < 5 ? 'Good evening' : hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening'}</h1></div>
      {(!!streak || !!due?.all) && <p className="pocket-pill">{[streak ? `${streak} ${streak === 1 ? 'day' : 'days'} in a row` : '', due?.all ? `${due.all} due` : ''].filter(Boolean).join(' · ')}</p>}
    </header>
    {next ? <a className="pocket-hero" href={'#' + next.to}><span><small>{next.label}</small><b>{next.title}</b><span>{next.sub}</span></span><i><Icon name="play" size={22} /></i></a> : <div className="pocket-hero waiting" aria-hidden />}
    <nav className="pocket-chips" aria-label="Quick session">
      <a href={due?.all ? `#/c/${due.most.id}/review` : '#/daily'}><Icon name="layers" size={18} />Due cards{!!due?.all && <b>{due.all}</b>}</a>
      <a href="#/daily"><Icon name="days" size={18} />Today’s plan</a>
      <a href="#/inbox"><Icon name="link" size={18} />Inbox</a>
      <a href="#/analytics"><Icon name="spark" size={18} />Analytics</a>
    </nav>
    <section className="pocket-courses">
      <h2>Courses</h2>
      <ul>{list.map(({ course, title, all, done, topics, sheets }) => {
        const left = course.exam ? daysTo(course.exam) : -1
        return <li key={course.id}>
          <a href={`#/c/${course.id}`}>
            <b>{title}</b>
            <span className="fine">{[left > 0 ? `Exam in ${left} ${left === 1 ? 'day' : 'days'}` : left === 0 ? 'Exam today' : '', all > 0 ? `${done} of ${all} done` : topics ? `${topics} ${topics === 1 ? 'topic' : 'topics'}` : `${sheets} ${sheets === 1 ? 'sheet' : 'sheets'}`].filter(Boolean).join(' · ')}</span>
            {all > 0 && <Meter percent={(100 * done) / all} role="img" aria-label={`${done} of ${all} problems done`} />}
          </a>
          <MenuButton title={title} onClick={() => onMenu(course.id)} />
        </li>
      })}</ul>
      <Button className="pocket-add" onClick={onAdd}><Icon name="plus" />Add course</Button>
    </section>
  </div>
}
