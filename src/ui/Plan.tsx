import type { CourseRec, PlanRec } from '../lib/types'
import { examPlan } from '../lib/plan'
import { dayOf } from '../lib/clock'

/** The plan for the exam of this course, if a date was given: one row per day, adjusted to what is done. */
export function ExamPlan({ course, plan, done }: { course: CourseRec; plan: PlanRec; done: Set<string> }) {
  if (!course.exam) return null
  const today = dayOf(new Date()), days = examPlan(course.exam, plan.topics.map(t => ({ id: t.id, title: t.title, work: t.problems.some(k => !done.has(k)) ? t.problems.filter(k => !done.has(k)).length + 1 : 0 })), new Date())
  if (!days.length) return null
  const name = (day: string) => new Date(`${day}T12:00`).toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })
  return <section className="part exam-plan">
    <h2>Plan for the exam on {name(course.exam)}</h2>
    <ul>{days.map(d => <li key={d.day}>
      <b>{d.day === today ? 'Today' : name(d.day)}</b>
      {d.note ? <span className="fine">{d.note}</span> : <span className="chips">{d.items.map(t => <a key={t.id} className="chip" href={`#/c/${course.id}/t/${t.id}`}>{t.title}</a>)}</span>}
    </li>)}</ul>
    <p className="fine">The plan follows what is already done, so it changes as you work. The day of the exam is set in the course options.</p>
  </section>
}
