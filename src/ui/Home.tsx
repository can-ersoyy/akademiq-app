import { useEffect, useRef, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import * as db from '../lib/db'
import { backend, type User } from '../lib/backend'
import { startWriting } from '../lib/writer'
import { importFiles, readSelection, type ImportResult, type ZipInfo } from '../lib/importer'
import { isPractice, problemsOf } from '../lib/course'
import { byOrder } from '../lib/order'
import { install, useInstall } from '../lib/install'
import { onSync, syncNow, syncSoon, syncState } from '../lib/sync'
import type { CourseRec } from '../lib/types'
import { Icon, Sheet } from './bits'
import { CourseGrid, type CourseCard } from './CourseGrid'
import { archive } from '../lib/archive'
import { shownOf } from '../lib/translate'
import { MainTop } from './Main'
import { go, useLive, useSync } from './hooks'

// The accounts whose courses have arrived on this device since the app was opened.
const arrived = new Set<string>()
let lastSync = syncState().at
onSync(() => { const { at } = syncState(); if (at !== lastSync) { lastSync = at; arrived.add(db.account()) } })
/** What the first sync of an account on this device is doing. Without a course, nobody knows yet if there are none or if they are on their way. */
export function useFirstSync(): '' | 'loading' | 'offline' | 'error' {
  const s = useSync()
  return !backend.signedIn() || s.state === 'off' || arrived.has(db.account()) ? '' : s.state === 'offline' || s.state === 'error' ? s.state : 'loading'
}
export function Loading() { return <div className="loading" role="status"><h1>Loading your courses</h1><p>This takes a moment the first time on a device.</p><div className="working"><div className="meter"><i /></div></div></div> }

const android = /Android/.test(navigator.userAgent) && !Capacitor.isNativePlatform()

export function Home({ user, onAccount }: { user: User | null; onAccount: () => void }) {
  const [zip, setZip] = useState<File[] | null>(null)
  const [drop, setDrop] = useState(false)
  const pick = useRef<HTMLInputElement>(null)
  const [local, setLocal] = useState(0)
  const [choose, setChoose] = useState(false)
  const how = useInstall(), first = useFirstSync()
  useEffect(() => { if (user) void db.localCourseCount().then(setLocal, () => {}) }, [user])
  const all = useLive(async () => {
    const list = (await db.list('course')).filter(c => !c.deleted).sort(byOrder)
    return Promise.all(list.map(async course => {
      const files = (await db.list('file', course.id)).filter(f => !f.deleted && !f.replacedBy)
      const done = new Map((await db.list('progress', course.id)).map(p => [p.id, p.status]))
      const problems = files.filter(f => f.category === 'exercise' || f.category === 'exam').flatMap(problemsOf)
      const plan = await db.get('plan', course.id), shown = await shownOf(course)
      return { title: shown.title(course, plan), course, all: problems.length, done: problems.filter(p => done.get(p.key) === 'done').length, exams: files.filter(f => f.category === 'exam').length, sheets: files.filter(f => f.category === 'exercise' && !isPractice(f)).length, topics: plan?.topics.length ?? 0 }
    }))
  }, ['course', 'file', 'progress', 'plan', 'translation'], [user?.id])
  const courses = all?.filter(c => !c.course.archived), old = all?.filter(c => c.course.archived).sort((a, b) => b.course.archived! - a.course.archived!) ?? []
  const take = (f?: FileList | null) => { if (f?.length) setZip([...f]) }
  return <main className={'home' + (drop ? ' dropping' : '')}
    onDragOver={e => { e.preventDefault(); setDrop(true) }} onDragLeave={e => { if (e.currentTarget === e.target) setDrop(false) }} onDrop={e => { e.preventDefault(); setDrop(false); take(e.dataTransfer.files) }}>
    <MainTop at="/" user={user} onAccount={onAccount} />
    <div className="home-in">
      {Capacitor.isNativePlatform() && <div className="note">The Android app is no longer developed. {user ? 'Wait until everything is synced, then open' : 'Your courses are only in this app: sign in first to take them with you. Then open'} akademiq.app in Chrome and install it from there. Keep this app until your courses appear.</div>}
      {local > 0 && <div className="note">There {local === 1 ? 'is a course' : `are ${local} courses`} on this device from before you signed in.<button className="text" onClick={() => void db.adoptLocal().then(() => { setLocal(0); syncSoon(100) })}>Move to my account</button></div>}
      {all?.length === 0 && first === 'loading' && <Loading />}
      {all?.length === 0 && (first === 'offline' || first === 'error') && <div className="note" role="status"><span>{first === 'offline' ? 'You are offline. If your account has courses, they appear here as soon as you are connected.' : 'Your courses could not be loaded yet. This is tried again by itself.'}</span><button onClick={() => void syncNow()}>Try again</button></div>}
      {all?.length === 0 && first !== 'loading' && <section className="empty">
        <h1>Turn your course files, a book or any topic into a course you can write in</h1>
        <p>For a course in Moodle, open it there, choose Download Center and download everything. akademiq finds out what is a lecture, a sheet, a solution or an exam.</p>
        <Options onZip={() => pick.current?.click()} />
        {!user && <p>Works without an account. <button className="text" onClick={onAccount}>Sign in</button> to sync your devices and use the AI check.</p>}
      </section>}
      {!!all?.length && <>
        <div className="title-row"><h1>Courses</h1><button className="main" onClick={() => setChoose(true)}><Icon name="plus" />Add course</button></div>
        {courses!.length ? <CourseGrid list={courses!} /> : <p>All your courses are in the archive.</p>}
        {old.length > 0 && <Archive list={old} />}
      </>}
      {android && how !== 'installed' && <p>Using a tablet? {how === 'ready' ? <button className="text" onClick={() => void install()}>Install akademiq as an app</button> : <button className="text" onClick={() => go('/settings')}>Install akademiq as an app</button>}</p>}
    </div>
    <input ref={pick} type="file" accept=".zip,application/zip,application/x-zip-compressed" hidden onChange={e => { take(e.target.files); e.target.value = '' }} />
    {choose && <Sheet title="Add course" onClose={() => setChoose(false)}><Options onZip={() => { setChoose(false); pick.current?.click() }} /></Sheet>}
    {zip && <ImportDialog files={zip} onClose={() => setZip(null)} />}
  </main>
}

/** Courses that are finished or not needed now. Closed until someone looks for them. */
function Archive({ list }: { list: CourseCard[] }) {
  return <details className="archive"><summary>Archive ({list.length})</summary>
    <ul>{list.map(({ course, title, all, done }) => <li key={course.id}><a href={`#/c/${course.id}`}><b>{title}</b><span className="fine">{all > 0 ? `${done} of ${all} problems done, archived` : 'Archived'} {new Date(course.archived!).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}</span></a><button onClick={() => void archive(course.id, false)} aria-label={`Bring back ${title}`}>Bring back</button></li>)}</ul></details>
}

export function SyncBadge({ user, onAccount }: { user: User | null; onAccount: () => void }) {
  const s = useSync()
  if (!user) return <button className="text" onClick={onAccount}>Sign in</button>
  if (s.state === 'off') return <button className="text" onClick={onAccount}>Sign in again</button>
  const text = s.state === 'busy' ? s.note : s.state === 'offline' ? 'Offline, saved here' : s.state === 'error' ? 'Sync problem' : 'Synced'
  return <button className={'sync ' + s.state} title={s.note} onClick={() => { if (s.state === 'error') alert(s.note); void syncNow() }}><Icon name="cloud" size={18} />{text}</button>
}

const MB = (n: number) => `${Math.round(n / 1024 ** 2)} MB`

function Options({ onZip }: { onZip: () => void }) {
  return <div className="options">
    <button className="option" onClick={onZip}><b>From a Moodle zip</b><span>Everything from the Download Center at once. Sorted by itself.</span></button>
    <a className="option" href="#/new/topic"><b>From a topic</b><span>Enter what you want to learn, or paste a syllabus. AI writes the course.</span></a>
    <a className="option" href="#/new/book"><b>From a book</b><span>Choose chapters of a PDF. Its exercises become problems.</span></a>
    <a className="option" href="#/new/papers"><b>From papers</b><span>PDFs or arXiv links, explained with the background you need.</span></a>
    <a className="option" href="#/new"><b>Create manually</b><span>Name the course and upload single files: PDFs, photos, notes.</span></a>
  </div>
}

export const ACCEPT = '.zip,.imscc,.pdf,.jpg,.jpeg,.png,.webp,.txt,.md,.ipynb,.docx,.pptx,application/zip,application/pdf,image/*'

export function ImportDialog({ files: chosen, into, onClose }: { files: File[]; into?: CourseRec; onClose: () => void }) {
  const [info, setInfo] = useState<(ZipInfo & { moodle: boolean }) | null>(null)
  const [name, setName] = useState('')
  const [target, setTarget] = useState(into?.id ?? 'new')
  const [step, setStep] = useState<{ label: string; part: number } | null>(null)
  const [done, setDone] = useState<ImportResult | null>(null)
  const [error, setError] = useState('')
  const [write, setWrite] = useState(true)
  const [room, setRoom] = useState<Awaited<ReturnType<typeof backend.limits>> | null>(null)
  const [skip, setSkip] = useState(new Set<string>())
  useEffect(() => { if (backend.signedIn()) backend.limits().then(setRoom, () => {}) }, [])
  const courses = useLive(async () => (await db.list('course')).filter(c => !c.deleted), ['course'], [])
  useEffect(() => { readSelection(chosen).then(setInfo, e => setError(e.message)) }, [chosen])
  useEffect(() => { if (into || step || !info?.moodleKey || !courses) return; const same = courses.find(c => c.moodleKey === info.moodleKey); if (same) setTarget(same.id) }, [info, courses, into, step])
  const [made, setMade] = useState(false)
  async function run() {
    setError(''); setMade(target === 'new')
    try {
      const wake = await (navigator as any).wakeLock?.request('screen').catch(() => null)
      const r = await importFiles(chosen, courses?.find(c => c.id === target) ?? null, (label, part) => setStep({ label, part }), skip, target === 'new' ? name.trim() : '', write)
      wake?.release()
      if (write && backend.signedIn()) await startWriting(r.courseId)
      setDone(r); syncSoon(200)
    } catch (e) { setStep(null); setError(e instanceof Error && e.name === 'QuotaExceededError' ? 'This device has too little free space for the course.' : e instanceof Error ? e.message : String(e)) }
  }
  const working = step && !done
  const free = room ? Math.max(0, room.limit.bytes - room.used.bytes) : Infinity
  const need = (info?.size ?? 0) - (info?.files.filter(f => skip.has(f.path)).reduce((n, f) => n + f.size, 0) ?? 0)
  const isNew = target === 'new', full = isNew && !!room && !!courses && Math.max(courses.length, room.used.courses) >= room.limit.courses
  const large = (info?.files ?? []).filter(f => f.size > 5e6).sort((a, b) => b.size - a.size).slice(0, 8)
  // An update only adds what is new, so its size cannot be known before.
  const tight = isNew && !full && ((info?.size ?? 0) > free)
  return <Sheet title={done ? (made ? 'Course is ready' : 'Files are added') : into ? 'Add files' : 'Add course'} onClose={() => { if (!working) onClose() }}>
    {error && <p className="bad" role="alert">{error}</p>}
    {!info && !error && <p>Reading the files</p>}
    {info && !step && <>
      {info.moodle ? <p className="big-line">{info.title}</p> : <p className="big-line">{info.files.length === 1 ? info.files[0].path.split('/').pop() : `${info.files.length} files`}</p>}
      {!info.moodle && isNew && <label>Course name<input value={name} onChange={e => setName(e.target.value)} placeholder={backend.signedIn() ? 'Leave empty and AI finds a name' : 'New course'} /></label>}
      {!!courses?.length && !into && <label>Add to<select value={target} onChange={e => setTarget(e.target.value)}><option value="new">A new course</option>{courses.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>}
      {target !== 'new' && <p>{info.moodle ? 'New and changed files are added.' : 'The files are sorted into the course, and solutions are matched to their sheets.'} Your handwriting, progress and corrections stay.</p>}
      {full && <p className="note">{`Your account has room for ${room!.limit.courses} ${room!.limit.courses === 1 ? 'course' : 'courses'}. Delete one to add this one, or choose a course to update.`}</p>}
      {tight && <div className="stack"><p className={need > free ? 'bad' : 'good'}>{need > free ? `This course needs ${MB(need)}, and ${MB(free)} of your ${MB(room!.limit.bytes)} are free.` : `${MB(need)} now. That fits.`}</p>{large.length > 0 && <fieldset><legend>Leave out large files</legend>{large.map(f => <label key={f.path} className="tick"><input type="checkbox" checked={skip.has(f.path)} onChange={() => { const s = new Set(skip); if (!s.delete(f.path)) s.add(f.path); setSkip(s) }} /><span>{f.path.split('/').pop()} ({MB(f.size)})</span></label>)}</fieldset>}</div>}
      {!full && backend.signedIn() ? <label className="tick"><input type="checkbox" checked={write} onChange={e => setWrite(e.target.checked)} /><span>{isNew ? 'Write the course with AI: explain every topic and typeset all problems.' : 'Let AI add the new content to the topics and typeset new problems.'} The files are sent to the free AI models for this.</span></label> : !full && <p>Sign in first if you want AI to write the course from these files. You can also do that later.</p>}
      <button className="main" disabled={full || (tight && need > free)} onClick={() => void run()}>{isNew ? 'Create course' : 'Add to course'}</button>
    </>}
    {working && <div role="status"><div className="meter"><i style={{ width: `${step.part * 100}%` }} /></div><p className="clip">{step.label}</p><p>Keep the app open until this finishes.</p></div>}
    {done && <>
      <p>{[done.added && `${done.added} new`, done.changed && `${done.changed} changed`, done.moved && `${done.moved} moved`, done.same && `${done.same} unchanged`].filter(Boolean).join(', ')} files.{write && backend.signedIn() ? ' AI is now writing. You can start right away.' : ''}</p>
      {!!done.byName && <p>{`${done.byName} ${done.byName === 1 ? 'file was' : 'files were'} sorted by name only. Have a quick look at the sorting.`}</p>}
      <div className="row"><button className="main" onClick={() => { onClose(); go(`/c/${done.courseId}`) }}>Open course</button><button onClick={() => { onClose(); go(`/c/${done.courseId}/sort`) }}>Check the sorting</button></div>
    </>}
  </Sheet>
}
