import { useState } from 'react'
import { archive, rename } from '../lib/archive'
import { deleteCourse } from '../lib/sync'
import type { CourseRec } from '../lib/types'
import { Sheet } from './bits'

const failed = (e: unknown) => alert(e instanceof Error ? e.message : String(e))

/** Moving a course to the archive or back, and deleting it. The same in the course options and in the list of courses. */
export function MoveOrDelete({ course, onArchived, onDeleted }: { course: CourseRec; onArchived: (on: boolean) => void; onDeleted: () => void }) {
  const [sure, setSure] = useState(false), [busy, setBusy] = useState(false)
  const run = (work: Promise<void>, done: () => void) => { setBusy(true); void work.then(done, failed).finally(() => setBusy(false)) }
  const on = !course.archived
  return <>
    <button disabled={busy} onClick={() => run(archive(course.id, on), () => onArchived(on))}>{on ? 'Move to the archive' : 'Bring back from the archive'}</button>
    {on && <p className="fine">Archived courses move out of the way, into a section below your courses. Everything in them stays.</p>}
    {!sure ? <button className="danger" disabled={busy} onClick={() => setSure(true)}>Delete course</button>
      : <div className="note" role="group" aria-label="Confirm deleting"><p id="delete-what">This removes the course and its files from all your devices. If you add the same Moodle course again, your handwriting comes back.</p>
        <button autoFocus disabled={busy} aria-describedby="delete-what" onClick={() => setSure(false)}>Keep course</button>
        <button className="danger sure" disabled={busy} aria-describedby="delete-what" onClick={() => run(deleteCourse(course.id), onDeleted)}>Delete {course.title}</button></div>}
  </>
}

/** What can be done with a course without opening it. */
export function CourseMenu({ course, title, onClose }: { course: CourseRec; /** In the language that is shown. */ title: string; onClose: () => void }) {
  const [name, setName] = useState(course.title)
  return <Sheet title={title} onClose={onClose}>
    <form onSubmit={e => { e.preventDefault(); void rename(course.id, name).then(onClose, failed) }}><label>Name<input value={name} onChange={e => setName(e.target.value)} /></label><button disabled={!name.trim() || name.trim() === course.title}>Rename</button></form>
    <MoveOrDelete course={course} onArchived={onClose} onDeleted={onClose} />
  </Sheet>
}
