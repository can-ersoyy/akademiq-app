import { useEffect, useRef, useState } from 'react'
import * as db from '../lib/db'
import { backend } from '../lib/backend'
import { awakeFor } from '../lib/awake'
import { emptyCourse, importFiles } from '../lib/importer'
import { startWriting } from '../lib/writer'
import { syncSoon } from '../lib/sync'
import type { Category } from '../lib/types'
import { ACCEPT } from './Home'
import { HomeButton } from './Main'
import { go } from './hooks'
import { PickDetail, saveDetail, usualDetail } from './Length'
import { howOfPick, ModelSelect } from './Which'
import { Button, Check, Icon, IconButton, Meter, Notice } from './kit'

const TYPES: [Category, string][] = [['lecture', 'Lecture'], ['exercise', 'Exercise sheet'], ['exam', 'Past exam'], ['solution', 'Solution'], ['hint', 'Solution hints'], ['supplement', 'Handout'], ['other', 'Other']]
const mb = (n: number) => (n < 1024 ** 2 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 ** 2).toFixed(1)} MB`)

/** Creates a course by hand: a name, a few words about it, and single files. */
export function NewCourse({ onAccount }: { onAccount: () => void }) {
  const [name, setName] = useState(''), [info, setInfo] = useState(''), [lang, setLang] = useState<'' | 'de' | 'en'>('')
  const [files, setFiles] = useState<{ file: File; type: '' | Category }[]>([])
  const [write, setWrite] = useState(true), [detail, setDetail] = useState(usualDetail), [model, setModel] = useState(''), [over, setOver] = useState(false), [error, setError] = useState('')
  const [step, setStep] = useState<{ label: string; part: number } | null>(null)
  const [room, setRoom] = useState<Awaited<ReturnType<typeof backend.limits>> | null>(null)
  const pick = useRef<HTMLInputElement>(null), signedIn = backend.signedIn()
  useEffect(() => { if (signedIn) backend.limits().then(setRoom, () => {}) }, [signedIn])
  // Copied first: the browser empties this list as soon as the field is reset.
  const add = (list: FileList | null) => { const chosen = [...(list ?? [])]; setFiles(old => [...old, ...chosen.filter(f => !old.some(o => o.file.name === f.name && o.file.size === f.size)).map(file => ({ file, type: '' as const }))]) }
  const size = files.reduce((n, f) => n + f.file.size, 0), free = room ? Math.max(0, room.limit.bytes - room.used.bytes) : Infinity
  const full = !!room && room.used.courses >= room.limit.courses

  async function create() {
    setError('')
    try {
      const title = name.trim()
      const have = (await db.list('course')).filter(c => !c.deleted).length
      if (room && have >= room.limit.courses) { setError(`Your account has room for ${room.limit.courses} ${room.limit.courses === 1 ? 'course' : 'courses'}. Delete one first.`); return }
      if (!files.length) { const id = await emptyCourse(title, info.trim(), lang || 'en'); if (signedIn) await saveDetail(id, detail); syncSoon(200); go(`/c/${id}`, true); return }
      setStep({ label: 'Opening the files', part: 0 })
      const types = new Map(files.filter(f => f.type).map(f => [f.file.name.normalize('NFC').replace(/[/\\]/g, '_').replace(/\.[a-z0-9]+$/i, ''), f.type as Category]))
      const r = await awakeFor(() => importFiles(files.map(f => f.file), null, (label, part) => setStep({ label, part }), new Set(), title, write, { info: info.trim(), lang: lang || undefined, types }))
      if (signedIn) await saveDetail(r.courseId, detail)
      if (write && signedIn) await startWriting(r.courseId, howOfPick(model))
      syncSoon(200)
      go(`/c/${r.courseId}${r.byName ? '/sort' : ''}`, true)
    } catch (e) { setStep(null); setError(e instanceof Error && e.name === 'QuotaExceededError' ? 'This device has too little free space for these files.' : e instanceof Error ? e.message : String(e)) }
  }

  return <main className="course" onDragOver={e => { e.preventDefault(); setOver(true) }} onDrop={e => { e.preventDefault(); setOver(false); add(e.dataTransfer.files) }}>
    <header className="bar"><HomeButton disabled={!!step} /></header>
    <form className="course-in narrow new" onSubmit={e => { e.preventDefault(); void create() }}>
      <h1>New course</h1>
      {step ? <div role="status"><Meter working percent={step.part * 100} /><p className="clip">{step.label}</p><p>Keep akademiq open until this finishes.</p></div> : <>
        <label>Course name<input required autoFocus value={name} onChange={e => setName(e.target.value)} placeholder="For example Linear Algebra" /></label>
        <label>About this course<textarea rows={3} value={info} onChange={e => setInfo(e.target.value)} placeholder="Optional: topics, what the exam is like, what you find hard" /><small>AI takes this into account when it writes the course.</small></label>
        <label>Language<select value={lang} onChange={e => setLang(e.target.value as '')}><option value="">Same as the files</option><option value="de">German</option><option value="en">English</option></select></label>
        <section><h2>Files</h2>
          <div className={'drop' + (over ? ' over' : '')} onDragLeave={() => setOver(false)}><p>Lectures, exercise sheets, solutions, past exams. PDFs and photos work best.</p><Button type="button" onClick={() => pick.current?.click()}><Icon name="plus" size={18} />Choose files</Button></div>
          {files.length > 0 && <ul className="picked">{files.map((f, i) => <li key={f.file.name + f.file.size}><span>{f.file.name}<small>{mb(f.file.size)}</small></span>
            <select aria-label={`Type of ${f.file.name}`} value={f.type} onChange={e => setFiles(files.map((x, n) => (n === i ? { ...x, type: e.target.value as Category } : x)))}><option value="">{signedIn ? 'AI finds the type' : 'Type from the name'}</option>{TYPES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
            <IconButton label={`Remove ${f.file.name}`} icon="close" type="button" onClick={() => setFiles(files.filter((_, n) => n !== i))} /></li>)}</ul>}
          {files.length > 0 && <p className={size > free ? 'bad' : 'fine'}>{files.length} {files.length === 1 ? 'file' : 'files'}, {mb(size)}{room && room.limit.courses < 1000 ? `. You have ${mb(free)} left` : ''}.</p>}
          {!files.length && <p className="fine">You can also add files later.</p>}
        </section>
        {signedIn ? <Check checked={write} onChange={e => setWrite(e.target.checked)}><span>Write the course with AI: explain every topic and typeset all problems. The files are sent to the free AI models for this.</span></Check> : <p>Sign in if you want AI to sort the files and write the course. <Button variant="text" type="button" onClick={onAccount}>Sign in</Button></p>}
        {signedIn && write && <><PickDetail value={detail} onChange={setDetail} /><ModelSelect value={model} onChange={setModel} kind="writes" /></>}
        {full && <Notice as="p">Your account has room for {room!.limit.courses} {room!.limit.courses === 1 ? 'course' : 'courses'}. Delete one to create another.</Notice>}
        {error && <p className="bad" role="alert">{error}</p>}
        <Button variant="primary" disabled={full || size > free}>Create course</Button></>}
    </form>
    <input ref={pick} type="file" multiple accept={ACCEPT} hidden onChange={e => { add(e.target.files); e.target.value = '' }} />
  </main>
}
