import { useLayoutEffect, useRef, useState } from 'react'
import * as db from '../lib/db'
import { deleteTopic, LONGEST, mergeTopics, moveTopic, renameTopic, TopicError, type TopicProblem } from '../lib/topics'
import type { CourseRec, PlanRec, Topic } from '../lib/types'
import { Icon, Sheet } from './bits'

const PROBLEMS: Record<TopicProblem, string> = {
  archived: 'This course is in the archive. Bring it back to change its topics.',
  gone: 'This topic is no longer in the course.',
  empty: 'A topic needs a name.',
  taken: 'The course already has a topic with this name.',
}
const say = (e: unknown) => { if (e instanceof TopicError) return PROBLEMS[e.why]; console.warn('akademiq topics', e); return `This could not be saved. ${db.why(e)}` }

/** Opens the list in which topics are put in order, renamed, merged and deleted. */
export function ManageTopics({ course, plan }: { course: CourseRec; plan: PlanRec }) {
  const [open, setOpen] = useState(false)
  return <><button onClick={() => setOpen(true)}><Icon name="sliders" size={18} />Manage topics</button>{open && <Dialog course={course} plan={plan} onClose={() => setOpen(false)} />}</>
}

function Dialog({ course, plan, onClose }: { course: CourseRec; plan: PlanRec; onClose: () => void }) {
  const [id, setId] = useState(''), [note, setNote] = useState(''), topic = plan.topics.find(t => t.id === id)
  const back = (text = '') => { setNote(text); setId('') }
  return <Sheet title={topic ? 'Edit topic' : 'Manage topics'} onClose={onClose}>
    {topic ? <Edit key={id} course={course} plan={plan} topic={topic} onDone={back} /> : <Order course={course} plan={plan} note={note} onEdit={setId} />}
  </Sheet>
}

function Order({ course, plan, note, onEdit }: { course: CourseRec; plan: PlanRec; note: string; onEdit: (id: string) => void }) {
  const list = useRef<HTMLOListElement>(null), focus = useRef<{ id: string; by: number } | null>(null), [last, setLast] = useState(''), [error, setError] = useState(''), n = plan.topics.length
  // The row moves away under the finger or keyboard focus, so the focus goes along. At the end only the other arrow is left.
  useLayoutEffect(() => {
    const f = focus.current
    if (!f) return
    focus.current = null
    const row = list.current?.querySelector(`[data-topic="${CSS.escape(f.id)}"]`), button = (by: number) => row?.querySelector<HTMLButtonElement>(`[data-by="${by}"]:not(:disabled)`)
    ;(button(f.by) ?? button(-f.by))?.focus()
  }, [plan])
  // Read from the list as it is, so that it is also right after several quick moves.
  const at = plan.topics.findIndex(t => t.id === last)
  const move = (t: Topic, by: number) => { focus.current = { id: t.id, by }; setError(''); moveTopic(course.id, t.id, by).then(() => setLast(t.id), e => { focus.current = null; setError(say(e)) }) }
  return <>
    {n ? <ol className="manage-topics" ref={list}>{plan.topics.map((t, i) => <li key={t.id} data-topic={t.id}>
      <button className="name" aria-label={`Edit ${t.title}`} onClick={() => onEdit(t.id)}><span className="no">{i + 1}</span><span>{t.title}</span><Icon name="pen" size={16} /></button>
      <button className="icon" data-by="-1" disabled={i === 0} aria-label={`Move ${t.title} up`} onClick={() => move(t, -1)}><Icon name="up" /></button>
      <button className="icon" data-by="1" disabled={i === n - 1} aria-label={`Move ${t.title} down`} onClick={() => move(t, 1)}><Icon name="down" /></button>
    </li>)}</ol> : <p>This course has no topics.</p>}
    <p className="fine" role="status">{at >= 0 ? `${plan.topics[at].title} is now topic ${at + 1} of ${n}.` : note || 'Choose a topic to rename, merge or delete it.'}</p>
    {error && <p className="bad" role="alert">{error}</p>}
  </>
}

function Edit({ course, plan, topic, onDone }: { course: CourseRec; plan: PlanRec; topic: Topic; onDone: (note?: string) => void }) {
  const [title, setTitle] = useState(topic.title), [about, setAbout] = useState(topic.summary), [into, setInto] = useState(''), [sure, setSure] = useState<'' | 'merge' | 'delete'>(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const others = plan.topics.filter(t => t.id !== topic.id), other = others.find(t => t.id === into)
  const run = (work: Promise<void>, done: string) => { setBusy(true); setError(''); work.then(() => onDone(done), e => { setBusy(false); setError(say(e)) }) }
  const ask = (what: typeof sure) => { setError(''); setSure(what) }
  return <>
    <form className="stack" onSubmit={e => { e.preventDefault(); run(renameTopic(course.id, topic.id, { title, summary: about }), 'Saved.') }}>
      <label>Name of the topic<input required maxLength={LONGEST.title} value={title} disabled={busy} onChange={e => { setTitle(e.target.value); setError('') }} /></label>
      <label>What is it about?<textarea rows={3} maxLength={LONGEST.summary} value={about} disabled={busy} onChange={e => setAbout(e.target.value)} /></label>
      <div className="row"><button className="main" disabled={busy || !title.trim() || (title.trim() === topic.title && about.trim() === topic.summary)}>Save</button><button type="button" disabled={busy} onClick={() => onDone()}>Back to all topics</button></div>
    </form>
    {error && <p className="bad" role="alert">{error}</p>}
    {others.length > 0 && <div className="stack">
      <label>Merge into another topic<select value={into} disabled={busy} onChange={e => { setInto(e.target.value); ask('') }}><option value="">Choose a topic</option>{others.map(t => <option key={t.id} value={t.id}>{t.title}</option>)}</select></label>
      {other && sure !== 'merge' && <button disabled={busy} onClick={() => ask('merge')}>Merge topics</button>}
      {other && sure === 'merge' && <div className="note" role="group" aria-label="Confirm merging"><p id="merge-what">The text, questions, problems, quizzes and notebooks of “{topic.title}” move into “{other.title}”, which keeps its name. You cannot undo this.</p>
        <button autoFocus disabled={busy} aria-describedby="merge-what" onClick={() => ask('')}>Keep both</button>
        <button className="main" disabled={busy} aria-describedby="merge-what" onClick={() => run(mergeTopics(course.id, topic.id, other.id), `“${topic.title}” is now part of “${other.title}”.`)}>{busy ? 'Merging' : 'Merge now'}</button></div>}
    </div>}
    {sure !== 'delete' ? <button className="danger" disabled={busy} onClick={() => ask('delete')}>Delete topic</button>
      : <div className="note" role="group" aria-label="Confirm deleting"><p id="topic-delete-what">This removes “{topic.title}” with its text, questions, explained terms and quizzes from all your devices. Its problems, practice sets and notebooks stay in the course, with everything you wrote. You cannot undo this.</p>
        <button autoFocus disabled={busy} aria-describedby="topic-delete-what" onClick={() => ask('')}>Keep topic</button>
        <button className="danger sure" disabled={busy} aria-describedby="topic-delete-what" onClick={() => run(deleteTopic(course.id, topic.id), `“${topic.title}” was deleted.`)}>{busy ? 'Deleting' : 'Delete topic'}</button></div>}
  </>
}
