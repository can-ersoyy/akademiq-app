import { useState } from 'react'
import * as db from '../lib/db'
import type { CourseRec, LessonRec, PlanRec } from '../lib/types'
import { HomeButton } from './Main'
import { go, useLive } from './hooks'
import { FormulaPlay } from './FormulaLab'
import { Explain } from './Explain'
import { Content } from './Reader'
import { Button, IconButton } from './kit'
import { useFolio } from './folio/look'
import { Margin, OutlineButton } from './folio/Outline'

/** All formulas of the course on pages that can be printed: the formula parts of the chapters. On the screen, they can be played with. */
export function FormulaSheet({ courseId }: { courseId: string }) {
  const folio = useFolio()
  const data = useLive(async () => {
    const [course, plan, lessons] = await Promise.all([db.get('course', courseId), db.get('plan', courseId), db.list('lesson', courseId)])
    const title = new Map((plan?.topics ?? []).map(t => [t.id, t.title]))
    const parts = lessons.map(l => ({ id: l.id, topic: title.get(l.id.slice(courseId.length + 1)) ?? l.id, text: l.sections.find(s => s.kind === 'formulas')?.text ?? '', missing: l.missing })).filter(p => p.text)
    return { course, parts }
  }, ['lesson', 'plan', 'course'], [courseId])
  if (!data) return null
  return <main className="course formula-sheet">
    <header className="bar no-print"><HomeButton /><IconButton label="Back to the course" icon="back" onClick={() => go(`/c/${courseId}`)} /><span className="grow" />{folio && <OutlineButton />}<Button variant="primary" onClick={() => print()}>Print</Button></header>
    <div className="course-in read-sheet">
      <h1>Formulas — {data.course?.title}</h1>
      {data.parts.length ? data.parts.map(p => <section key={p.id}><h2>{p.topic}</h2><Explain place={`${p.id}/formulas`} where={{ courseId, title: p.topic }} edit={data.course?.archived || p.missing?.length ? undefined : { kind: 'lesson', part: 'formulas', id: p.id, courseId, title: p.topic }}><FormulaPlay all><Content text={p.text} images={[]} /></FormulaPlay></Explain></section>) : <p className="fine">No chapters have a part with formulas yet. Read a topic, then it appears here.</p>}
      <p className="fine no-print">Use the print of the browser to make a PDF of it.</p>
    </div>
    {folio && <Margin />}
  </main>
}
