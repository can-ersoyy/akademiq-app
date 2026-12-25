import { useEffect, useRef, useState } from 'react'
import * as db from '../lib/db'
import { backend, type User } from '../lib/backend'
import { awakeFor } from '../lib/awake'
import { startWriting } from '../lib/writer'
import { PickDetail, saveDetail, usualDetail } from './Length'
import { importFiles, importSent, readSelection, sameMoodle, type ImportResult, type Sent, type ZipInfo } from '../lib/importer'
import { isPractice, problemsOf } from '../lib/course'
import { byOrder } from '../lib/order'
import { install, useInstall } from '../lib/install'
import { onSync, syncNow, syncSoon, syncState } from '../lib/sync'
import type { CourseRec } from '../lib/types'
import { CourseGrid, MenuButton, type CourseCard } from './CourseGrid'
import { CourseMenu } from './CourseMenu'
import { archive } from '../lib/archive'
import { shownOf } from '../lib/translate'
import { MainTop } from './Main'
import { go, useLive, useSync } from './hooks'
import { Button, Check, Dialog, Icon, Meter, Notice, Row, Stack } from './kit'
import { Dashboard } from './folio/Dashboard'
import { useFolio } from './folio/look'

// The accounts whose courses have arrived on this device since the app was opened.
const arrived = new Set<string>()
let lastSync = syncState().at
onSync(() => { const { at } = syncState(); if (at !== lastSync) { lastSync = at; arrived.add(db.account()) } })
/** What the first sync of an account on this device is doing. Without a course, nobody knows yet if there are none or if they are on their way. */
export function useFirstSync(): '' | 'loading' | 'offline' | 'error' {
  const s = useSync()
  return !backend.signedIn() || s.state === 'off' || arrived.has(db.account()) ? '' : s.state === 'offline' || s.state === 'error' ? s.state : 'loading'
}
export function Loading() { return <div className="loading" role="status"><h1>Loading your courses</h1><p>This takes a moment the first time on a device.</p><Meter /></div> }

const android = /Android/.test(navigator.userAgent)

export function Home({ user, onAccount }: { user: User | null; onAccount: () => void }) {
  const [zip, setZip] = useState<File[] | null>(null)
  const [drop, setDrop] = useState(false)
  const pick = useRef<HTMLInputElement>(null)
  const [local, setLocal] = useState(0)
  const [choose, setChoose] = useState(false)
  const [menu, setMenu] = useState('')
  const how = useInstall(), first = useFirstSync(), folio = useFolio()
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
  const chosen = all?.find(c => c.course.id === menu)
  const take = (f?: FileList | null) => { if (f?.length) setZip([...f]) }
  return <main className={'home' + (drop ? ' dropping' : '')}
    onDragOver={e => { e.preventDefault(); setDrop(true) }} onDragLeave={e => { if (e.currentTarget === e.target) setDrop(false) }} onDrop={e => { e.preventDefault(); setDrop(false); take(e.dataTransfer.files) }}>
    <MainTop at="/" user={user} onAccount={onAccount} />
    <div className="home-in">
      {local > 0 && <Notice>There {local === 1 ? 'is a course' : `are ${local} courses`} on this device from before you signed in.<Button variant="text" onClick={() => void db.adoptLocal().then(() => { setLocal(0); syncSoon(100) })}>Move to my account</Button></Notice>}
      {all?.length === 0 && first === 'loading' && <Loading />}
      {all?.length === 0 && (first === 'offline' || first === 'error') && <Notice role="status"><span>{first === 'offline' ? 'You are offline. If your account has courses, they appear here as soon as you are connected.' : 'Your courses could not be loaded yet. This is tried again by itself.'}</span><Button onClick={() => void syncNow()}>Try again</Button></Notice>}
      {all?.length === 0 && first !== 'loading' && <section className="empty">
        <h1>Turn your course files, a book or any topic into a course you can write in</h1>
        <p>For a course in Moodle, open it there, choose Download Center and download everything. akademiq finds out what is a lecture, a sheet, a solution or an exam.</p>
        <Options onZip={() => pick.current?.click()} />
        {!user && <p>Works without an account. <Button variant="text" onClick={onAccount}>Sign in</Button> to sync your devices and use the AI check.</p>}
      </section>}
      {!!all?.length && (folio ? <Dashboard user={user} cards={courses!} onMenu={setMenu} onAdd={() => setChoose(true)}>{old.length > 0 && <Archive list={old} onMenu={setMenu} />}</Dashboard> : <>
        <div className="title-row"><h1>Courses</h1><Button variant="primary" onClick={() => setChoose(true)}><Icon name="plus" />Add course</Button></div>
        {courses!.length ? <CourseGrid list={courses!} onMenu={setMenu} /> : <p>All your courses are in the archive.</p>}
        {old.length > 0 && <Archive list={old} onMenu={setMenu} />}
      </>)}
      {android && how !== 'installed' && <p>Using a tablet? {how === 'ready' ? <Button variant="text" onClick={() => void install()}>Install akademiq as an app</Button> : <Button variant="text" onClick={() => go('/settings')}>Install akademiq as an app</Button>}</p>}
    </div>
    <input ref={pick} type="file" accept=".zip,application/zip,application/x-zip-compressed" hidden onChange={e => { take(e.target.files); e.target.value = '' }} />
    {choose && <Dialog title="Add course" onClose={() => setChoose(false)}><Options onZip={() => { setChoose(false); pick.current?.click() }} /></Dialog>}
    {chosen && <CourseMenu key={menu} course={chosen.course} title={chosen.title} onClose={() => setMenu('')} />}
    {zip && <ImportDialog files={zip} onClose={() => setZip(null)} />}
  </main>
}

/** Courses that are finished or not needed now. Closed until someone looks for them. */
function Archive({ list, onMenu }: { list: CourseCard[]; onMenu: (courseId: string) => void }) {
  return <details className="archive"><summary>Archive ({list.length})</summary>
    <ul>{list.map(({ course, title, all, done }) => <li key={course.id}><a href={`#/c/${course.id}`}><b>{title}</b><span className="fine">{all > 0 ? `${done} of ${all} problems done, archived` : 'Archived'} {new Date(course.archived!).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}</span></a><Button onClick={() => void archive(course.id, false)} aria-label={`Bring back ${title}`}>Bring back</Button><MenuButton title={title} onClick={() => onMenu(course.id)} /></li>)}</ul></details>
}

/** The ways to add a course, from every page. */
export function AddCourse({ onClose }: { onClose: () => void }) {
  const pick = useRef<HTMLInputElement>(null), [zip, setZip] = useState<File[] | null>(null)
  if (zip) return <ImportDialog files={zip} onClose={onClose} />
  return <Dialog title="Add course" onClose={onClose}><Options onZip={() => pick.current?.click()} /><input ref={pick} type="file" accept=".zip,application/zip,application/x-zip-compressed" hidden onChange={e => { if (e.target.files?.length) setZip([...e.target.files]) }} /></Dialog>
}

const MB = (n: number) => `${Math.round(n / 1024 ** 2)} MB`

function Options({ onZip }: { onZip: () => void }) {
  return <div className="options">
    <button className="option" onClick={onZip}><Icon name="layers" size={22} /><b>From a Moodle zip</b><span>Everything from the Download Center at once. Sorted by itself.</span></button>
    {!android && <a className="option" href="#/receive"><Icon name="globe" size={22} /><b>From Moodle in Chrome</b><span>A small extension sends the files you choose, also when new ones appear.</span></a>}
    <a className="option" href="#/new/topic"><Icon name="spark" size={22} /><b>From a topic</b><span>Enter what you want to learn, or paste a syllabus. AI writes the course.</span></a>
    <a className="option" href="#/new/book"><Icon name="book" size={22} /><b>From a book</b><span>Choose chapters of a PDF. Its exercises become problems.</span></a>
    <a className="option" href="#/new/link"><Icon name="link" size={22} /><b>From a link</b><span>YouTube videos and arXiv papers, also several together. PDFs of papers work too.</span></a>
    <a className="option" href="#/new"><Icon name="plus" size={22} /><b>Create manually</b><span>Name the course and upload single files: PDFs, photos, notes.</span></a>
  </div>
}

export const ACCEPT = '.zip,.imscc,.pdf,.jpg,.jpeg,.png,.webp,.txt,.md,.ipynb,.docx,.pptx,application/zip,application/pdf,image/*'

export function ImportDialog({ files: chosen, sent, into, onClose, onWork, onDone }: { into?: CourseRec; onClose: () => void; /** While the files are being added. */ onWork?: (on: boolean) => void; onDone?: () => void } & ({ files: File[]; sent?: undefined } | { files?: undefined; sent: Sent })) {
  const [info, setInfo] = useState<(ZipInfo & { moodle: boolean }) | null>(null)
  const [name, setName] = useState('')
  const [target, setTarget] = useState(into?.id ?? 'new')
  const [step, setStep] = useState<{ label: string; part: number } | null>(null)
  const [done, setDone] = useState<ImportResult | null>(null)
  const [error, setError] = useState('')
  const [write, setWrite] = useState(true), [detail, setDetail] = useState(usualDetail)
  const [room, setRoom] = useState<Awaited<ReturnType<typeof backend.limits>> | null>(null)
  const [skip, setSkip] = useState(new Set<string>())
  useEffect(() => { if (backend.signedIn()) backend.limits().then(setRoom, () => {}) }, [])
  const courses = useLive(async () => (await db.list('course')).filter(c => !c.deleted), ['course'], [])
  useEffect(() => {
    if (sent) { const files = sent.files.map(f => ({ path: f.path, size: f.blob.size })); setInfo({ title: sent.title, moodleKey: sent.moodleKey, stamp: '', size: files.reduce((n, f) => n + f.size, 0), files, moodle: true }) }
    else readSelection(chosen).then(setInfo, e => setError(e.message))
  }, [chosen, sent])
  useEffect(() => { if (into || step || !info?.moodleKey || !courses) return; const same = courses.find(c => sameMoodle(c.moodleKey, info.moodleKey)); if (same) setTarget(same.id) }, [info, courses, into, step])
  const [made, setMade] = useState(false)
  async function run() {
    setError(''); setMade(target === 'new'); onWork?.(true)
    try {
      const r = await awakeFor(() => { const to = courses?.find(c => c.id === target) ?? null, show = (label: string, part: number) => setStep({ label, part }); return sent ? importSent(sent, to, show, skip, write) : importFiles(chosen, to, show, skip, target === 'new' ? name.trim() : '', write) })
      if (target === 'new' && backend.signedIn()) await saveDetail(r.courseId, detail)
      if (write && backend.signedIn()) await startWriting(r.courseId)
      setDone(r); syncSoon(200); onDone?.()
    } catch (e) { setStep(null); setError(e instanceof Error && e.name === 'QuotaExceededError' ? 'This device has too little free space for the course.' : e instanceof Error ? e.message : String(e)) } finally { onWork?.(false) }
  }
  const working = step && !done
  const free = room ? Math.max(0, room.limit.bytes - room.used.bytes) : Infinity
  const need = (info?.size ?? 0) - (info?.files.filter(f => skip.has(f.path)).reduce((n, f) => n + f.size, 0) ?? 0)
  const isNew = target === 'new', full = isNew && !!room && !!courses && Math.max(courses.length, room.used.courses) >= room.limit.courses
  const large = (info?.files ?? []).filter(f => f.size > 5e6).sort((a, b) => b.size - a.size).slice(0, 8)
  // An update only adds what is new, so its size cannot be known before.
  const tight = isNew && !full && ((info?.size ?? 0) > free)
  return <Dialog title={done ? (made ? 'Course is ready' : 'Files are added') : into ? 'Add files' : 'Add course'} onClose={() => { if (!working) onClose() }}>
    {error && <p className="bad" role="alert">{error}</p>}
    {!info && !error && <p>Reading the files</p>}
    {info && !step && <>
      {info.moodle ? <p className="big-line">{info.title}</p> : <p className="big-line">{info.files.length === 1 ? info.files[0].path.split('/').pop() : `${info.files.length} files`}</p>}
      {!info.moodle && isNew && <label>Course name<input value={name} onChange={e => setName(e.target.value)} placeholder={backend.signedIn() ? 'Leave empty and AI finds a name' : 'New course'} /></label>}
      {!!courses?.length && !into && <label>Add to<select value={target} onChange={e => setTarget(e.target.value)}><option value="new">A new course</option>{courses.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>}
      {target !== 'new' && <p>{info.moodle ? 'New and changed files are added.' : 'The files are sorted into the course, and solutions are matched to their sheets.'} Your handwriting, progress and corrections stay.</p>}
      {full && <Notice as="p">{`Your account has room for ${room!.limit.courses} ${room!.limit.courses === 1 ? 'course' : 'courses'}. Delete one to add this one, or choose a course to update.`}</Notice>}
      {tight && <Stack><p className={need > free ? 'bad' : 'good'}>{need > free ? `This course needs ${MB(need)}, and ${MB(free)} of your ${MB(room!.limit.bytes)} are free.` : `${MB(need)} now. That fits.`}</p>{large.length > 0 && <fieldset><legend>Leave out large files</legend>{large.map(f => <Check key={f.path} checked={skip.has(f.path)} onChange={() => { const s = new Set(skip); if (!s.delete(f.path)) s.add(f.path); setSkip(s) }}><span>{f.path.split('/').pop()} ({MB(f.size)})</span></Check>)}</fieldset>}</Stack>}
      {!full && backend.signedIn() ? <Check checked={write} onChange={e => setWrite(e.target.checked)}><span>{isNew ? 'Write the course with AI: explain every topic and typeset all problems.' : 'Let AI add the new content to the topics and typeset new problems.'} The files are sent to the free AI models for this.</span></Check> : !full && <p>Sign in first if you want AI to write the course from these files. You can also do that later.</p>}
      {isNew && !full && write && backend.signedIn() && <PickDetail value={detail} onChange={setDetail} />}
      <Button variant="primary" disabled={full || (tight && need > free)} onClick={() => void run()}>{isNew ? 'Create course' : 'Add to course'}</Button>
    </>}
    {working && <div role="status"><Meter percent={step.part * 100} /><p className="clip">{step.label}</p><p>Keep the app open until this finishes.</p></div>}
    {done && <>
      <p>{[done.added && `${done.added} new`, done.changed && `${done.changed} changed`, done.moved && `${done.moved} moved`, done.same && `${done.same} unchanged`].filter(Boolean).join(', ')} files.{write && backend.signedIn() ? ' AI is now writing. You can start right away.' : ''}</p>
      {!!done.byName && <p>{`${done.byName} ${done.byName === 1 ? 'file was' : 'files were'} sorted by name only. Have a quick look at the sorting.`}</p>}
      <Row><Button variant="primary" onClick={() => { onClose(); go(`/c/${done.courseId}`) }}>Open course</Button><Button onClick={() => { onClose(); go(`/c/${done.courseId}/sort`) }}>Check the sorting</Button></Row>
    </>}
  </Dialog>
}
