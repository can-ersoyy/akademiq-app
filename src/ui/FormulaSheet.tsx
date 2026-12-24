import { useState } from 'react'
import * as db from '../lib/db'
import type { CourseRec, LessonRec, PlanRec } from '../lib/types'
import { HomeButton } from './Main'
import { Icon } from './bits'
import { go, useLive } from './hooks'
import { FormulaPlay } from './FormulaLab'
import { Content } from './Reader'

/** All formulas of the course on pages that can be printed: the formula parts of the chapters. On the screen, they can be played with. */
export function FormulaSheet({ courseId }: { courseId: string }) {
  const data = useLive(async () => {
    const [course, plan, lessons] = await Promise.all([db.get('course', courseId), db.get('plan', courseId), db.list('lesson', courseId)])
    const title = new Map((plan?.topics ?? []).map(t => [t.id, t.title]))
    const parts = lessons.map(l => ({ topic: title.get(l.id.slice(courseId.length + 1)) ?? l.id, text: l.sections.find(s => s.kind === 'formulas')?.text ?? '' })).filter(p => p.text)
    return { course, parts }
  }, ['lesson', 'plan', 'course'], [courseId])
  if (!data) return null
  return <main className="course formula-sheet">
    <header className="bar no-print"><HomeButton /><button className="icon" aria-label="Back to the course" onClick={() => go(`/c/${courseId}`)}><Icon name="back" /></button><span className="grow" /><button className="main" onClick={() => print()}>Print</button></header>
    <div className="course-in read-sheet">
      <h1>Formulas — {data.course?.title}</h1>
      {data.parts.length ? data.parts.map(p => <section key={p.topic}><h2>{p.topic}</h2><FormulaPlay all><Content text={p.text} images={[]} /></FormulaPlay></section>) : <p className="fine">No chapters have a part with formulas yet. Read a topic, then it appears here.</p>}
      <p className="fine no-print">Use the print of the browser to make a PDF of it.</p>
    </div>
  </main>
}
