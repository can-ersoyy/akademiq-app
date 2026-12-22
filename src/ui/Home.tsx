import { useEffect, useRef, useState } from 'react'
import { Capacitor } from '@capacitor/core'
import * as db from '../lib/db'
import { backend, type User } from '../lib/backend'
import { startWriting } from '../lib/writer'
import { importZip, readZipInfo, type ImportResult, type ZipInfo } from '../lib/importer'
import { problemsOf } from '../lib/course'
import { syncNow, syncSoon } from '../lib/sync'
import type { CourseRec } from '../lib/types'
import { Icon, Sheet } from './bits'
import { go, useLive, useSync } from './hooks'

const android = /Android/.test(navigator.userAgent) && !Capacitor.isNativePlatform()

export function Home({ user, onAccount }: { user: User | null; onAccount: () => void }) {
  const [zip, setZip] = useState<File | null>(null)
  const [drop, setDrop] = useState(false)
  const pick = useRef<HTMLInputElement>(null)
  const [local, setLocal] = useState(0)
  useEffect(() => { if (user) void db.localCourseCount().then(setLocal, () => {}) }, [user])
  const courses = useLive(async () => {
    const list = (await db.list('course')).filter(c => !c.deleted).sort((a, b) => b.importedAt - a.importedAt)
    return Promise.all(list.map(async course => {
      const files = (await db.list('file', course.id)).filter(f => !f.deleted && !f.replacedBy)
      const done = new Map((await db.list('progress', course.id)).map(p => [p.id, p.status]))
      const problems = files.filter(f => f.category === 'exercise' || f.category === 'exam').flatMap(problemsOf)
      return { course, all: problems.length, done: problems.filter(p => done.get(p.key) === 'done').length, exams: files.filter(f => f.category === 'exam').length, sheets: files.filter(f => f.category === 'exercise').length }
    }))
  }, ['course', 'file', 'progress'], [user?.id])
  const take = (f?: File | null) => { if (f) setZip(f) }
  return <main className={'home' + (drop ? ' dropping' : '')}
    onDragOver={e => { e.preventDefault(); setDrop(true) }} onDragLeave={e => { if (e.currentTarget === e.target) setDrop(false) }} onDrop={e => { e.preventDefault(); setDrop(false); take(e.dataTransfer.files[0]) }}>
    <header className="bar"><span className="logo">akademiq</span><span className="grow" /><SyncBadge user={user} onAccount={onAccount} /><button className="icon" aria-label="Settings" onClick={() => go('/settings')}><Icon name="gear" /></button></header>
    <div className="home-in">
      {local > 0 && <div className="note">There {local === 1 ? 'is a course' : `are ${local} courses`} on this device from before you signed in.<button className="text" onClick={() => void db.adoptLocal().then(() => { setLocal(0); syncSoon(100) })}>Move to my account</button></div>}
      {courses?.length === 0 && <section className="empty">
        <h1>Turn a Moodle zip into a course you can write in</h1>
        <ol><li>In Moodle, open the course and choose Download Center, then download everything.</li><li>Add the zip here. It is sorted and split on this device.</li></ol>
        <button className="main" onClick={() => pick.current?.click()}>Choose Moodle zip</button>
        {!user && <p>Works without an account. <button className="text" onClick={onAccount}>Sign in</button> to sync your devices and use the AI check.</p>}
      </section>}
      {!!courses?.length && <>
        <div className="title-row"><h1>Courses</h1><button className="main" onClick={() => pick.current?.click()}><Icon name="plus" />Add Moodle zip</button></div>
        <ul className="courses">{courses.map(({ course, all, done, exams, sheets }) => <li key={course.id}><a href={`#/c/${course.id}`}>
          <h2>{course.title}</h2>
          <p>{sheets} {sheets === 1 ? 'sheet' : 'sheets'}, {exams} past {exams === 1 ? 'exam' : 'exams'}</p>
          <div className="meter" role="img" aria-label={`${done} of ${all} problems done`}><i style={{ width: `${all ? (100 * done) / all : 0}%` }} /></div>
          <p className="count">{done} of {all} problems done</p>
        </a></li>)}</ul>
      </>}
      {android && <p>Using a tablet? <button className="text" onClick={() => go('/settings')}>Get the Android app</button></p>}
    </div>
    <input ref={pick} type="file" accept=".zip,application/zip,application/x-zip-compressed" hidden onChange={e => { take(e.target.files?.[0]); e.target.value = '' }} />
    {zip && <ImportDialog file={zip} onClose={() => setZip(null)} />}
  </main>
}

export function SyncBadge({ user, onAccount }: { user: User | null; onAccount: () => void }) {
  const s = useSync()
  if (!user) return <button className="text" onClick={onAccount}>Sign in</button>
  if (s.state === 'off') return <button className="text" onClick={onAccount}>Sign in again</button>
  const text = s.state === 'busy' ? s.note : s.state === 'offline' ? 'Offline, saved here' : s.state === 'error' ? 'Sync problem' : 'Synced'
  return <button className={'sync ' + s.state} title={s.note} onClick={() => { if (s.state === 'error') alert(s.note); void syncNow() }}><Icon name="cloud" size={18} />{text}</button>
}

export function ImportDialog({ file, into, onClose }: { file: File; into?: CourseRec; onClose: () => void }) {
  const [info, setInfo] = useState<ZipInfo | null>(null)
  const [target, setTarget] = useState(into?.id ?? 'new')
  const [step, setStep] = useState<{ label: string; part: number } | null>(null)
  const [done, setDone] = useState<ImportResult | null>(null)
  const [error, setError] = useState('')
  const [write, setWrite] = useState(true)
  const courses = useLive(async () => (await db.list('course')).filter(c => !c.deleted), ['course'], [])
  useEffect(() => { readZipInfo(file).then(setInfo, e => setError(e.message)) }, [file])
  useEffect(() => { if (into || !info?.moodleKey || !courses) return; const same = courses.find(c => c.moodleKey === info.moodleKey); if (same) setTarget(same.id) }, [info, courses, into])
  async function run() {
    setError('')
    try {
      const wake = await (navigator as any).wakeLock?.request('screen').catch(() => null)
      const r = await importZip(file, courses?.find(c => c.id === target) ?? null, (label, part) => setStep({ label, part }))
      wake?.release()
      if (write && backend.signedIn()) await startWriting(r.courseId)
      setDone(r); syncSoon(200)
    } catch (e) { setStep(null); setError(e instanceof Error && e.name === 'QuotaExceededError' ? 'This device has too little free space for the course.' : e instanceof Error ? e.message : String(e)) }
  }
  const working = step && !done
  return <Sheet title={done ? 'Course is ready' : 'Add Moodle zip'} onClose={() => { if (!working) onClose() }}>
    {error && <p className="bad" role="alert">{error}</p>}
    {!info && !error && <p>Reading the zip</p>}
    {info && !step && <>
      <p className="big-line">{info.title}</p>
      {!!courses?.length && !into && <label>Add to<select value={target} onChange={e => setTarget(e.target.value)}><option value="new">A new course</option>{courses.map(c => <option key={c.id} value={c.id}>{c.title}</option>)}</select></label>}
      {target !== 'new' && <p>New and changed files are added. Your handwriting, progress and corrections stay.</p>}
      {backend.signedIn() ? <label className="tick"><input type="checkbox" checked={write} onChange={e => setWrite(e.target.checked)} /><span>Write the course with AI: explain every topic and typeset all problems. The files are sent to the free AI models for this.</span></label> : <p>Sign in first if you want AI to write the course from these files. You can also do that later.</p>}
      <button className="main" onClick={() => void run()}>{target === 'new' ? 'Create course' : 'Update course'}</button>
    </>}
    {working && <div role="status"><div className="meter"><i style={{ width: `${step.part * 100}%` }} /></div><p className="clip">{step.label}</p><p>Keep the app open until this finishes.</p></div>}
    {done && <>
      <p>{[done.added && `${done.added} new`, done.changed && `${done.changed} changed`, done.moved && `${done.moved} moved`, done.same && `${done.same} unchanged`].filter(Boolean).join(', ')} files.{write && backend.signedIn() ? ' AI is now writing the course. You can start right away.' : ''}</p>
      <div className="row"><button className="main" onClick={() => { onClose(); go(`/c/${done.courseId}`) }}>Open course</button><button onClick={() => { onClose(); go(`/c/${done.courseId}/sort`) }}>Check the sorting</button></div>
    </>}
  </Sheet>
}
