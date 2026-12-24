import { useState } from 'react'
import * as db from '../lib/db'
import { problemsOf } from '../lib/course'
import { deleteNotebook, isOwnNotebook, newNotebook, notebooksOf, renameNotebook, titleOf, topicsOf } from '../lib/notebooks'
import type { Shown } from '../lib/translate'
import type { Category, FileRec, Topic } from '../lib/types'
import { Icon } from './bits'
import { go, useLive } from './hooks'
import { MakeNotebook } from './MakeNotebook'
import { link } from './steps'
import './notebook.css'

const KIND: Record<Category, string> = { lecture: 'Lecture', exercise: 'Exercise', exam: 'Past exam', solution: 'Solution', hint: 'Solution hints', supplement: 'Handout', other: 'Course file', note: 'Yours' }
const href = (f: FileRec) => `/c/${f.courseId}/f/${f.id}`

/** All notebooks of a course: those the person made, and those that came with its files. */
export function Notebooks({ courseId, shown }: { courseId: string; shown: Shown }) {
  const data = useLive(async () => {
    const [files, recs, plan, course] = await Promise.all([db.list('file', courseId), db.list('notebook', courseId), db.get('plan', courseId), db.get('course', courseId)]), list = notebooksOf(files), at = new Map(recs.map(r => [r.id, r.at]))
    return { course, plan, files: new Map(files.filter(f => !f.deleted).map(f => [f.id, f])), at, topics: (course && plan && shown.plan(course, plan).topics) ?? [], own: list.filter(isOwnNotebook).sort((a, b) => (at.get(b.id) ?? 0) - (at.get(a.id) ?? 0)), others: list.filter(f => !isOwnNotebook(f)) }
  }, ['file', 'notebook', 'plan', 'course'], [courseId, shown])
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [ai, setAi] = useState(false)
  const make = () => { setBusy(true); setError(''); newNotebook(courseId).then(f => go(href(f)), e => { setError(`The notebook could not be made. ${db.why(e)}`); setBusy(false) }) }
  if (!data) return null
  return <><section><div className="row"><button className="main" disabled={busy} onClick={make}><Icon name="plus" size={18} />New notebook</button>{data.course && !data.course.archived && <button aria-expanded={ai} onClick={() => setAi(!ai)}><Icon name="bulb" size={18} />Write one with AI</button>}</div>
    {ai && data.course && !data.course.archived && <MakeNotebook course={data.course} plan={data.plan} shown={shown} />}
    {error && <p className="bad" role="alert">{error}</p>}
    {!data.own.length && <p className="fine">Write text with formulas and run Python, right here in the course.</p>}</section>
    {data.own.length > 0 && <section><h2>Your notebooks</h2><ul className="nb-list">{data.own.map(f => <Own key={f.id} file={f} at={data.at.get(f.id)} topics={data.topics} />)}</ul></section>}
    {data.others.length > 0 && <section><h2>From the course files</h2><ul className="nb-list">{data.others.map(f => {
      const sheet = f.forId ? data.files.get(f.forId) : undefined, first = sheet && problemsOf(sheet)[0], topics = data.topics.filter(t => t.sources.some(s => s.fileId === f.id))
      return <li key={f.id}><a className="nb-name" href={'#' + href(f)}><Icon name="file" /><b>{shown.name(f)}</b></a>
        <span className="nb-about">{KIND[f.category]}{sheet && <> for <a href={'#' + (first ? link(first) : href(sheet))}>{shown.name(sheet)}</a></>}{topics.map(t => <span key={t.id}>, topic <a href={`#/c/${courseId}/t/${t.id}`}>{t.title}</a></span>)}{f.folder && `, ${f.folder.replace(/\//g, ' / ')}`}{data.at.has(f.id) && ', with your changes'}</span></li>
    })}</ul></section>}</>
}

function Own({ file: f, at, topics }: { file: FileRec; at?: number; /** All topics of the course. */ topics: Topic[] }) {
  const [naming, setNaming] = useState(false), [sure, setSure] = useState(false), [error, setError] = useState('')
  const failed = (e: unknown) => setError(db.why(e))
  if (naming) return <li><form className="row" onSubmit={e => { e.preventDefault(); setNaming(false); renameNotebook(f, String(new FormData(e.currentTarget).get('title') ?? '')).catch(failed) }}>
    <input autoFocus name="title" aria-label="Title of the notebook" maxLength={120} defaultValue={titleOf(f)} onFocus={e => e.target.select()} onKeyDown={e => { if (e.key === 'Escape') setNaming(false) }} /><button className="main">Save</button><button type="button" onClick={() => setNaming(false)}>Cancel</button></form></li>
  return <li><a className="nb-name" href={'#' + href(f)}><Icon name="file" /><b>{titleOf(f)}</b></a>
    <span className="nb-about">{at ? `Changed ${new Date(at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}` : ''}{(f.topicId || f.topicIds) && <>{at ? ', written' : 'Written'} by AI<For file={f} topics={topics} /></>}</span>
    <span className="nb-own"><button className="text" onClick={() => setNaming(true)}>Rename</button><button className="text danger" onClick={() => { if (sure) deleteNotebook(f).catch(failed); else setSure(true) }} onBlur={() => setSure(false)}>{sure ? 'Really delete?' : 'Delete'}</button></span>
    {error && <p className="bad" role="alert">{error}</p>}</li>
}

/** What an AI wrote a notebook for: some topics by name, or how many. */
function For({ file: f, topics }: { file: FileRec; topics: Topic[] }) {
  const ids = topicsOf(f), mine = topics.filter(t => ids.includes(t.id))
  if (!mine.length) return null
  if (mine.length > 1 && mine.length === topics.length) return <> for the whole course</>
  if (mine.length > 3) return <span title={mine.map(t => t.title).join(', ')}> for {mine.length} topics</span>
  return <> for {mine.map((t, i) => <span key={t.id}>{i > 0 && ', '}<a href={`#/c/${f.courseId}/t/${t.id}`}>{t.title}</a></span>)}</>
}
