import { useEffect, useRef, useState } from 'react'
import { ApiError, backend } from '../lib/backend'
import { awakeFor } from '../lib/awake'
import * as db from '../lib/db'
import { collect, discover, type Finding, type WebFile } from '../lib/discover'
import { address as whole } from '../lib/links'
import { packLinks } from '../lib/inbox'
import type { Sent } from '../lib/importer'
import type { Missed } from '../lib/receive'
import type { Category } from '../lib/types'
import { NeedAccount } from './Create'
import { go, useLive } from './hooks'
import { HomeButton } from './Main'
import { ImportDialog } from './Home'
import { Button, Check, IconButton, Meter, Notice, Row, Stack } from './kit'

const GROUPS: [string, Category[]][] = [['Lectures', ['lecture']], ['Exercises', ['exercise']], ['Solutions', ['solution', 'hint']], ['Exams', ['exam']], ['Extra material', ['supplement']], ['Other files', ['other']]]
const mb = (n: number) => (n < 1024 ** 2 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${Math.round(n / 1024 ** 2)} MB`)
const count = (n: number, one: string, more = `${one}s`) => `${n} ${n === 1 ? one : more}`
function problemOf(e: unknown): string {
  const m = e instanceof Error ? e.message : ''
  if (m === 'closed') return 'This website needs a sign-in or does not let akademiq in. For Moodle, use the extension or the zip from the Download Center.'
  if (m === 'nopage' || m === 'notfound') return 'This website cannot be opened. Check the address.'
  if (m === 'address') return 'akademiq can only open public websites.'
  if (m === 'size') return 'This page is too large.'
  if (e instanceof ApiError && m === 'signin') return 'Sign in again to go on.'
  return e instanceof TypeError ? 'There is no connection. Try again in a moment.' : 'This did not work. Try again in a moment.'
}
const stopped = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'

/** A course from its website: finds the files there, and the person chooses. With `courseId` they are added to a course that exists. */
export function SiteCourse({ onAccount, courseId, address: given }: { onAccount: () => void; courseId?: string; address?: string }) {
  const [text, setText] = useState(given ?? ''), [error, setError] = useState(''), [busy, setBusy] = useState<{ label: string; part?: number } | null>(null)
  const [found, setFound] = useState<Finding | null>(null), [on, setOn] = useState(new Set<string>()), [name, setName] = useState('')
  const [sent, setSent] = useState<Sent | null>(null), [missed, setMissed] = useState<Missed[]>([]), [ask, setAsk] = useState(false)
  const stop = useRef<AbortController | null>(null), began = useRef(false)
  const into = useLive(async () => ({ course: courseId ? await db.get('course', courseId) : undefined }), ['course'], [courseId]), signedIn = backend.signedIn()
  useEffect(() => () => stop.current?.abort(), [])
  const start = () => { stop.current?.abort(); setError(''); return (stop.current = new AbortController()).signal }
  async function find(url: string) {
    const signal = start()
    setFound(null); setSent(null); setMissed([]); setBusy({ label: 'Opening the website' })
    try {
      const f = await awakeFor(() => discover(url, into?.course?.lang ?? 'en', (pages, files) => { if (!signal.aborted) setBusy({ label: `${count(pages, 'page')} searched, ${count(files, 'file')} found` }) }, signal))
      setFound(f); setName(f.title); setOn(new Set(f.files.filter(x => x.on).map(x => x.url)))
    } catch (e) { if (signal.aborted) return; if (!stopped(e)) setError(problemOf(e)) }
    setBusy(null)
  }
  const submit = () => { const url = whole(text); if (url) void find(url); else setError('This is not the address of a website.') }
  useEffect(() => { if (!given || !signedIn || !into || began.current) return; began.current = true; submit() }, [given, signedIn, into])
  async function get() {
    const signal = start(), list = found!.files.filter(f => on.has(f.url))
    setBusy({ label: 'Getting the files', part: 0 })
    try {
      const r = await awakeFor(() => collect(list, (done, label, bytes) => { if (!signal.aborted) setBusy({ label: `${done} of ${list.length}, ${mb(bytes)}: ${label}`, part: done / list.length }) }, signal))
      setMissed(r.missed); setSent({ title: name.trim() || found!.title, moodleKey: null, files: r.files })
      if (r.files.length) setAsk(true); else setError('None of these files could be loaded.')
    } catch (e) { if (signal.aborted) return; if (!stopped(e)) setError(problemOf(e)) }
    setBusy(null)
  }
  const cancel = () => { stop.current?.abort(); setBusy(null) }
  // A choice that changes means that the files have to be fetched again.
  const choose = (next: Set<string>) => { setOn(next); setSent(null); setMissed([]) }
  const flip = (urls: string[], yes: boolean) => { const s = new Set(on); urls.forEach(u => (yes ? s.add(u) : s.delete(u))); choose(s) }
  const chosen = found?.files.filter(f => on.has(f.url)) ?? [], known = chosen.reduce((n, f) => n + f.size, 0), unknown = chosen.filter(f => !f.size).length
  const row = (f: WebFile) => { const file = f.path.split('/').pop()!; return <li key={f.url}><Check checked={on.has(f.url)} onChange={e => flip([f.url], e.target.checked)}><span>{f.label}<small>{[file !== f.label && file, f.size && mb(f.size), new URL(f.url).hostname !== new URL(found!.url).hostname && new URL(f.url).hostname].filter(Boolean).join(', ')}</small></span></Check></li> }
  if (courseId && into && (!into.course || into.course.deleted)) return <main className="course"><header className="bar"><HomeButton /></header><div className="course-in narrow"><h1>Files from a website</h1><p>This course is not on this device.</p></div></main>
  return <main className="course">
    <header className="bar"><HomeButton disabled={!!busy} />{courseId && <IconButton label="Back to the course" icon="back" disabled={!!busy} onClick={() => go(`/c/${courseId}`)} />}</header>
    <div className="course-in narrow new site"><h1>{courseId ? 'Files from a website' : 'Course from a website'}</h1>
      {!signedIn ? <NeedAccount onAccount={onAccount}>akademiq opens the website for you, so you need an account.</NeedAccount> : busy ? <Stack role="status"><Meter working percent={busy.part === undefined ? undefined : Math.max(2, busy.part * 100)} /><p className="clip">{busy.label}</p><p className="fine">Keep akademiq open until this finishes.</p><Row><Button onClick={cancel}>Stop</Button></Row></Stack> : <>
        <Stack as="form" onSubmit={e => { e.preventDefault(); submit() }}><label htmlFor="site-address">Address of the course website</label><Row className="join"><input id="site-address" autoFocus={!given} inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={text} onChange={e => setText(e.target.value)} placeholder="For example cvg.cit.tum.de/teaching/…" /><Button variant={found ? undefined : 'primary'} disabled={!text.trim()}>Find files</Button></Row></Stack>
        {!found && <p className="fine">akademiq looks for slides, exercise sheets, solutions and exams on this page and the pages below it. You choose what to take. It has to be public: for Moodle, use the extension or the zip.</p>}
        {error && <p className="bad" role="alert">{error}</p>}
        {found && !found.files.length && <Notice as="section"><span>No files found on {count(found.pages, 'page')}. Try the page that lists the slides or sheets.</span><Button onClick={() => go(`${courseId ? `/c/${courseId}` : '/new'}/link/${packLinks([{ url: found.url }])}`)}>Use the text of the page instead</Button></Notice>}
        {found && found.files.length > 0 && <>
          {!courseId && <label>Course name<input value={name} maxLength={200} onChange={e => { setName(e.target.value); setSent(s => s && { ...s, title: e.target.value.trim() || found.title }) }} /></label>}
          <p>{count(found.files.length, 'file')} on {count(found.pages, 'page')}.{found.lost > 0 && ` ${count(found.lost, 'page')} could not be opened.`}{found.videos > 0 && ` ${count(found.videos, 'YouTube video')} are not included. You can add ${found.videos === 1 ? 'it' : 'them'} to the course later with Add link.`.replace('1 YouTube video are', '1 YouTube video is')}</p>
          {GROUPS.map(([title, kinds]) => {
            const list = found.files.filter(f => kinds.includes(f.category)), yes = list.filter(f => on.has(f.url)).length
            return list.length > 0 && <fieldset key={title}><legend><Check checked={yes === list.length} ref={e => { if (e) e.indeterminate = yes > 0 && yes < list.length }} onChange={e => flip(list.map(f => f.url), e.target.checked)}><span>{title} ({yes} of {list.length})</span></Check></legend><ul className="site-files">{list.map(row)}</ul></fieldset>
          })}
          {missed.length > 0 && <details open><summary>{count(missed.length, 'file')} left out</summary><ul>{missed.map((m, i) => <li key={i}>{m.name}: {m.why}</li>)}</ul></details>}
          <p className="fine">{known > 0 ? `${unknown ? 'At least ' : 'About '}${mb(known)}. ` : ''}Nothing is stored before you confirm. Only use files that you may use.</p>
          <Row><Button variant="primary" disabled={!chosen.length} onClick={() => (sent?.files.length ? setAsk(true) : void get())}>{sent?.files.length ? `Add ${count(sent.files.length, 'file')}` : `Get ${count(chosen.length, 'file')}`}</Button></Row>
        </>}
      </>}
    </div>
    {ask && sent && (!courseId || into?.course) && <ImportDialog sent={sent} into={into?.course} onClose={() => setAsk(false)} />}
  </main>
}
