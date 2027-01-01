import { useState } from 'react'
import { adapting, adaptTopic, clearAdapt, collectSignals, hasSignals, splitAnswer } from '../lib/adapt'
import { aiError } from '../lib/check'
import type { CourseRec, LessonRec, Topic } from '../lib/types'
import { useLive } from './hooks'
import { Content } from './Reader'
import { modelName, PickModel } from './Which'
import './adapt.css'
import { Button, Dialog, Notice, Row } from './kit'

/** Notes for what this person got wrong. Without anything to learn from, and without notes, nothing is shown. */
export function AdaptCard({ course, topic, lesson }: { course: CourseRec; topic: Topic; lesson: LessonRec }) {
  const signals = useLive(() => collectSignals(course.id, topic), ['file', 'check', 'steps', 'quiz', 'term', 'hint'], [course.id, topic.id])
  const [pick, setPick] = useState(false), [busy, setBusy] = useState(() => !!adapting(lesson.id)), [error, setError] = useState('')
  const notes = lesson.adapt, can = !course.archived && !!signals && hasSignals(signals)
  const make = async (model?: string) => {
    setPick(false); setError(''); setBusy(true)
    try { await adaptTopic(course, topic, lesson, signals!, model) } catch (e) { if ((e as Error).message !== 'pasteclosed') setError(aiError(e)) } finally { setBusy(false) }
  }
  if (!notes && !can) return null
  const shown = notes && splitAnswer(notes.text)
  return <>
    {notes && shown ? <details className="adapt" open><summary>Tailored notes for you</summary>
      <Content text={shown.notes} images={[]} />
      {shown.answer && <details className="adapt-answer"><summary>Show answer</summary><Content text={shown.answer} images={[]} /></details>}
      <p className="fine">Based on {notes.summary} · {modelName(notes.model)}. Can be wrong.</p>
      {!course.archived && <Row>{can && <Button variant="text" disabled={busy} onClick={() => setPick(true)}>{busy ? 'Writing' : 'Update notes'}</Button>}<Button variant="text" onClick={() => void clearAdapt(lesson.id)}>Remove</Button></Row>}
    </details>
      : <Notice as="p"><span>Want targeted notes based on your mistakes and misses?</span><Button disabled={busy} onClick={() => setPick(true)}>{busy ? 'Writing' : 'Tailor to my weak spots'}</Button></Notice>}
    {error && <Notice as="p" error role="alert">{error}</Notice>}
    {pick && <Dialog title="Tailor to my weak spots" onClose={() => setPick(false)}><PickModel verb="Write notes" cloudOnly note="Your mistakes and misses in this topic are sent along. The text of the topic stays as it is." onPick={how => void make(how.model)} /></Dialog>}
  </>
}
