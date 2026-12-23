import { useState } from 'react'
import * as db from '../lib/db'
import { find, type Hit } from '../lib/search'
import { HomeButton } from './Main'
import { Icon } from './bits'
import { go, useLive } from './hooks'
import { Rich } from './bits'

const NAMES: Record<Hit['kind'], string> = { topic: 'Topic', problem: 'Problem', chapter: 'Chapter', term: 'Explained', file: 'File' }

/** Search through everything of one course that is on this device. */
export function Search({ courseId }: { courseId: string }) {
  const data = useLive(async () => {
    const [plan, lessons, typesets, terms, files] = await Promise.all([db.get('plan', courseId), db.list('lesson', courseId), db.list('typeset', courseId), db.list('term', courseId), db.list('file', courseId)])
    return { courseId, plan: plan ? plan : undefined, lessons, typesets, terms, files }
  }, ['plan', 'lesson', 'typeset', 'term', 'file'], [courseId])
  const [q, setQ] = useState('')
  const hits = data ? find(q, data) : []
  return <main className="course">
    <header className="bar"><HomeButton /><button className="icon" aria-label="Back to the course" onClick={() => go(`/c/${courseId}`)}><Icon name="back" /></button></header>
    <div className="course-in narrow">
      <h1>Find in the course</h1>
      <form onSubmit={e => e.preventDefault()}><input type="search" autoFocus aria-label="Search" placeholder="Word, part of a formula, file …" value={q} onChange={e => setQ(e.target.value)} /></form>
      {q.trim().length >= 2 ? hits.length ? <ul className="sheets">{hits.map((h, i) => <li key={i}>
        <a href={h.href}><b><Rich inline text={h.title.slice(0, 90)} /></b><span>{NAMES[h.kind]} · {h.sub.slice(0, 110)}</span></a>
      </li>)}</ul> : <p className="fine">Nothing found.</p> : <p className="fine">Looks in topics, problems, chapters, explained terms and files. Two letters at least.</p>}
    </div>
  </main>
}
