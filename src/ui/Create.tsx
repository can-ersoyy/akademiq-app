import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { canRun, localState, MODELS, onLocal } from '../lib/local'
import { backend } from '../lib/backend'
import { chaptersFromText, outlineOf, toChapters, topicsOf, type Chapter } from '../lib/book'
import { aiError } from '../lib/check'
import { guessLang } from '../lib/classify'
import { addChapters, chapterExercises, createCourse, LEVELS, suggestForPapers, suggestHere, suggestTopics, type Level, type PaperFile, type Room, type SIZES } from '../lib/create'
import * as db from '../lib/db'
import type { DraftTopic } from '../lib/parse'
import { loadPdf, type Pdf } from '../lib/pdf'
import { readText } from '../lib/pdftext'
import type { DocText } from '../lib/split'
import { openFile } from '../lib/sync'
import type { CourseRec, FileRec, PlanRec } from '../lib/types'
import { Icon } from './bits'
import { go, useLive } from './hooks'
import { HomeButton } from './Main'

const mb = (n: number) => `${Math.max(1, Math.round(n / 1024 ** 2))} MB`
const plainName = (s: string) => s.replace(/\.pdf$/i, '').replace(/_+/g, ' ').trim()
type Lang = 'de' | 'en'

function Page({ title, busy, back, children }: { title: string; busy?: string; back?: string; children: ReactNode }) {
  return <main className="course">
    <header className="bar"><HomeButton disabled={!!busy} />{back && <button className="icon" aria-label="Back to the course" disabled={!!busy} onClick={() => go(back)}><Icon name="back" /></button>}</header>
    <div className="course-in narrow new"><h1>{title}</h1>{busy ? <div role="status" className="working"><div className="meter"><i /></div><p>{busy}</p><p className="fine">Keep akademiq open until this finishes.</p></div> : children}</div>
  </main>
}
/** These courses need AI, so an account comes first. Also says if there is room for one more course. */
function useRoom() {
  const [room, setRoom] = useState<Room | null>(null)
  useEffect(() => { if (backend.signedIn()) backend.limits().then(setRoom, () => {}) }, [])
  const have = useLive(async () => (await db.list('course')).filter(c => !c.deleted).length, ['course'], []) ?? 0
  return { room, full: !!room && Math.max(have, room.used.courses) >= room.limit.courses, free: room ? Math.max(0, room.limit.bytes - room.used.bytes) : Infinity }
}
const Full = ({ room }: { room: Room | null }) => <p className="note">Your account has room for {room!.limit.courses} {room!.limit.courses === 1 ? 'course' : 'courses'}. Delete one to create another.</p>
const NeedAccount = ({ onAccount }: { onAccount: () => void }) => <section className="note"><span>AI writes this course, so you need an account.</span><button className="main" onClick={onAccount}>Sign in</button></section>

function LevelAndLang({ level, onLevel, lang, onLang }: { level: Level; onLevel: (l: Level) => void; lang: Lang; onLang: (l: Lang) => void }) {
  return <div className="pair"><label>Your level<select value={level} onChange={e => onLevel(e.target.value as Level)}>{LEVELS.map(l => <option key={l}>{l}</option>)}</select></label>
    <label>Language of the course<select value={lang} onChange={e => onLang(e.target.value as Lang)}><option value="en">English</option><option value="de">German</option></select></label></div>
}

/** The suggested topics. Nothing is written before the person agrees with them. */
function Outline({ topics, onChange, places }: { topics: DraftTopic[]; onChange: (t: DraftTopic[]) => void; places?: string[] }) {
  const set = (i: number, t: Partial<DraftTopic>) => onChange(topics.map((x, n) => (n === i ? { ...x, ...t } : x)))
  const move = (i: number, d: number) => { const t = [...topics]; t.splice(i + d, 0, ...t.splice(i, 1)); onChange(t) }
  return <section><h2>Topics</h2><p className="fine">Rename, remove or reorder them. AI only writes what is on this list.</p>
    <ol className="outline">{topics.map((t, i) => <li key={i}><span className="no">{i + 1}</span>
      <div><input aria-label={`Topic ${i + 1}`} value={t.title} onChange={e => set(i, { title: e.target.value })} />{(t.summary || t.pages.length > 0) && <p className="fine">{t.summary}{t.pages.map((p, n) => <span key={n}>{n || t.summary ? ' ' : ''}{places && places.length > 1 ? `${places[p.file]}, ` : ''}{p.from === p.to ? `Page ${p.from}.` : `Pages ${p.from} to ${p.to}.`}</span>)}</p>}</div>
      <span className="moves"><button type="button" className="icon" aria-label="Move up" disabled={!i} onClick={() => move(i, -1)}><Icon name="up" size={18} /></button><button type="button" className="icon" aria-label="Move down" disabled={i === topics.length - 1} onClick={() => move(i, 1)}><Icon name="down" size={18} /></button><button type="button" className="icon" aria-label={`Remove ${t.title || 'topic'}`} onClick={() => onChange(topics.filter((_, n) => n !== i))}><Icon name="close" size={18} /></button></span></li>)}</ol>
    {!places && <button type="button" onClick={() => onChange([...topics, { title: '', summary: '', pages: [] }])}><Icon name="plus" size={18} />Add topic</button>}
  </section>
}
function Finish({ device, topics, practice, onPractice, extra = 0, blocked, error, label = 'Create course', onGo }: { topics: number; practice: boolean; onPractice?: (v: boolean) => void; device?: boolean; extra?: number; blocked: boolean; error: string; label?: string; onGo: () => void }) {
  const n = topics * (practice ? 2 : 1) + extra
  return <>
    {onPractice && <label className="tick"><input type="checkbox" checked={practice} onChange={e => onPractice(e.target.checked)} /><span>Add 5 practice problems with solutions to every topic. AI makes them, and they are marked as such.</span></label>}
    <p className="fine">{device ? 'Uses none of your AI requests. The AI on this device writes while akademiq is open and the screen is on, one topic after the other.' : <>Needs about {n} AI {n === 1 ? 'request' : 'requests'}. AI writes while akademiq is open, and you can start with the first topic as soon as it is there.</>}</p>
    {error && <p className="bad" role="alert">{error}</p>}
    <button className="main" disabled={blocked || !topics} onClick={onGo}>{label}</button>
  </>
}
const problemOf = (e: unknown) => (e instanceof Error && e.name === 'QuotaExceededError' ? 'This device has too little free space for these files.' : e instanceof Error && e.message === 'no topics' ? 'AI did not find a good list of topics. Try again, or describe it differently.' : aiError(e))
const named = (t: DraftTopic[]) => t.filter(x => x.title.trim()).map(x => ({ ...x, title: x.title.trim() }))

export function TopicCourse({ onAccount }: { onAccount: () => void }) {
  const [what, setWhat] = useState(''), [syllabus, setSyllabus] = useState(''), [level, setLevel] = useState<Level>('Bachelor'), [size, setSize] = useState<keyof typeof SIZES>('normal'), [lang, setLang] = useState<Lang>('en')
  const [plan, setPlan] = useState<{ title: string; topics: DraftTopic[] } | null>(null), [practice, setPractice] = useState(true), [busy, setBusy] = useState(''), [error, setError] = useState('')
  const { room, full } = useRoom(), here = useSyncExternalStore(onLocal, localState), [device, setDevice] = useState(false), [can, setCan] = useState(false), by = device && !!here.size
  useEffect(() => { canRun().then(setCan, () => {}) }, [])
  const suggest = async () => { setBusy(by ? 'The AI on this device is planning the topics' : 'AI is planning the topics'); setError(''); try { setPlan(await (by ? suggestHere : suggestTopics)(what, syllabus, level, size, lang)) } catch (e) { setError(problemOf(e)) } setBusy('') }
  const create = async () => { setBusy('Creating the course'); try { go(`/c/${await createCourse({ title: plan!.title, lang, level, notes: syllabus.trim().slice(0, 4000), from: 'topic', practice: practice && !by, ...(by ? { by: 'device' as const } : {}), topics: named(plan!.topics), files: [] })}`, true) } catch (e) { setError(problemOf(e)); setBusy('') } }
  return <Page title="Course from a topic" busy={busy}>{!backend.signedIn() ? <NeedAccount onAccount={onAccount} /> : full ? <Full room={room} /> : !plan ? <form className="stack" onSubmit={e => { e.preventDefault(); void suggest() }}>
    <label>What do you want to learn?<input autoFocus required={!syllabus.trim()} maxLength={200} value={what} onChange={e => setWhat(e.target.value)} placeholder="For example Kalman filters" /></label>
    <label>Syllabus or list of topics<textarea rows={5} value={syllabus} onChange={e => setSyllabus(e.target.value)} placeholder="Optional: paste a module description or what the exam covers" /><small>If you paste one, the course covers exactly that.</small></label>
    <LevelAndLang level={level} onLevel={setLevel} lang={lang} onLang={setLang} />
    {!syllabus.trim() && <label>Length<select value={size} onChange={e => setSize(e.target.value as keyof typeof SIZES)}><option value="short">Short, about 4 topics</option><option value="normal">Normal, about 8 topics</option>{!by && <option value="deep">In depth, about 14 topics</option>}</select></label>}
    {here.size ? <fieldset className="choice"><legend>Who writes it?</legend><label className="tick"><input type="radio" name="by" checked={!device} onChange={() => setDevice(false)} /><span><b>Cloud</b>, more reliable and with practice problems.</span></label><label className="tick"><input type="radio" name="by" checked={device} onChange={() => { setDevice(true); if (size === 'deep') setSize('normal') }} /><span><b>This device ({MODELS[here.size].name})</b>, an experiment. Uses no AI requests. Shorter, and makes more mistakes.</span></label></fieldset>
      : can && <p className="fine">A small AI on this device can write courses too, without using your requests. <a href="#/settings">Turn one on in the settings</a></p>}
    <p className="fine">The text is based on Wikipedia{by ? '' : ' and arXiv'} where {by ? 'it fits' : 'they fit'}, with links to check. You see the topics before anything is written.</p>
    {error && <p className="bad" role="alert">{error}</p>}
    <button className="main">Suggest topics</button></form>
    : <><label>Course name<input value={plan.title} onChange={e => setPlan({ ...plan, title: e.target.value })} /></label><Outline topics={plan.topics} onChange={topics => setPlan({ ...plan, topics })} />
      <Finish device={by} topics={named(plan.topics).length} practice={practice && !by} onPractice={by ? undefined : setPractice} blocked={false} error={error} onGo={() => void create()} /><button className="text start" onClick={() => setPlan(null)}>Change what I entered</button></>}</Page>
}

const ARXIV = /(?:arxiv\.org\/(?:abs|pdf|html)\/|arxiv:\s*)?((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d{1,2})?)/i
export function PaperCourse({ onAccount }: { onAccount: () => void }) {
  const [papers, setPapers] = useState<PaperFile[]>([]), [link, setLink] = useState(''), [level, setLevel] = useState<Level>('Bachelor'), [lang, setLang] = useState<Lang>('en')
  const [plan, setPlan] = useState<{ title: string; topics: DraftTopic[] } | null>(null), [practice, setPractice] = useState(false), [busy, setBusy] = useState(''), [error, setError] = useState('')
  const pick = useRef<HTMLInputElement>(null), { room, full, free } = useRoom()
  const size = papers.reduce((n, p) => n + p.blob.size, 0)
  async function add(name: string, blob: Blob) {
    const pdf = await loadPdf(blob)
    try { const doc = await readText(pdf, 120); setPapers(l => [...l, { name, blob, doc }]) } finally { void pdf.loadingTask.destroy() }
  }
  const files = async (list: FileList | null) => { setError(''); for (const f of [...(list ?? [])]) { setBusy(`Reading ${f.name}`); try { await add(plainName(f.name), new Blob([await f.arrayBuffer()], { type: 'application/pdf' })) } catch { setError(`${f.name} is not a readable PDF.`) } } setBusy('') }
  const fetchIt = async () => {
    const id = ARXIV.exec(link.trim())?.[1]
    if (!id) { setError('This is not an arXiv address. It looks like arxiv.org/abs/1706.03762.'); return }
    setError(''); setBusy('Getting the paper from arXiv')
    try { const r = await backend.arxiv(id); await add(r.title || `arXiv ${id}`, r.blob); setLink('') } catch { setError('This paper could not be loaded from arXiv. Download the PDF there and add it as a file.') }
    setBusy('')
  }
  const suggest = async () => { setBusy('AI is reading the papers'); setError(''); try { setPlan(await suggestForPapers(papers, level, lang)) } catch (e) { setError(problemOf(e)) } setBusy('') }
  const create = async () => { setBusy('Creating the course'); try { go(`/c/${await createCourse({ title: plan!.title, lang, level, from: 'paper', practice, topics: named(plan!.topics), files: papers })}`, true) } catch (e) { setError(problemOf(e)); setBusy('') } }
  return <Page title="Course from papers" busy={busy}>{!backend.signedIn() ? <NeedAccount onAccount={onAccount} /> : full ? <Full room={room} /> : !plan ? <>
    <section><div className="drop"><p>PDFs of one or more papers. With several, the course also compares them.</p><button type="button" onClick={() => pick.current?.click()}>Choose PDFs</button></div>
      <form className="row join" onSubmit={e => { e.preventDefault(); void fetchIt() }}><input aria-label="arXiv address" value={link} onChange={e => setLink(e.target.value)} placeholder="Or paste an arXiv link" /><button disabled={!link.trim()}>Add</button></form>
      {papers.length > 0 && <ul className="picked papers">{papers.map((p, i) => <li key={i}><span>{p.name}<small>{p.doc.pages} pages, {mb(p.blob.size)}{p.doc.lines.length < 20 ? '. No text found, so this looks like a scan' : ''}</small></span><button className="icon" aria-label={`Remove ${p.name}`} onClick={() => setPapers(papers.filter((_, n) => n !== i))}><Icon name="close" /></button></li>)}</ul>}</section>
    <LevelAndLang level={level} onLevel={setLevel} lang={lang} onLang={setLang} />
    <p className="fine">You first get the background you need, then the idea, the method, and what the results show.</p>
    {size > free && <p className="bad">These papers need {mb(size)}, and {mb(free)} are free.</p>}{error && <p className="bad" role="alert">{error}</p>}
    <button className="main" disabled={!papers.length || size > free} onClick={() => void suggest()}>Suggest topics</button></>
    : <><label>Course name<input value={plan.title} onChange={e => setPlan({ ...plan, title: e.target.value })} /></label><Outline topics={plan.topics} onChange={topics => setPlan({ ...plan, topics })} places={papers.map(p => p.name)} />
      <Finish topics={named(plan.topics).length} practice={practice} onPractice={setPractice} blocked={false} error={error} onGo={() => void create()} /><button className="text start" onClick={() => setPlan(null)}>Back to the papers</button></>}
    <input ref={pick} type="file" multiple accept=".pdf,application/pdf" hidden onChange={e => { void files(e.target.files); e.target.value = '' }} /></Page>
}

/** Creates a course from chapters of a book, or adds more chapters to such a course. */
export function BookCourse({ onAccount, courseId }: { onAccount: () => void; courseId?: string }) {
  const [book, setBook] = useState<{ name: string; blob: Blob; pages: number; chapters: Chapter[]; own?: { course: CourseRec; file: FileRec; plan: PlanRec } } | null>(null)
  const [on, setOn] = useState<Set<number>>(new Set()), [title, setTitle] = useState(''), [level, setLevel] = useState<Level>('Bachelor'), [lang, setLang] = useState<Lang>('en')
  const [plan, setPlan] = useState<{ topics: DraftTopic[]; found: ReturnType<typeof chapterExercises> } | null>(null), [practice, setPractice] = useState(false), [busy, setBusy] = useState(courseId ? 'Opening the book' : ''), [error, setError] = useState('')
  const [row, setRow] = useState({ title: '', from: '', to: '' })
  const pick = useRef<HTMLInputElement>(null), pdf = useRef<Pdf | null>(null), { room, full, free } = useRoom()
  useEffect(() => () => { void pdf.current?.loadingTask.destroy() }, [])
  async function open(name: string, blob: Blob, own?: { course: CourseRec; file: FileRec; plan: PlanRec }) {
    void pdf.current?.loadingTask.destroy()
    pdf.current = await loadPdf(blob)
    let chapters = await outlineOf(pdf.current).catch(() => [] as Chapter[])
    const probe = await readText(pdf.current, 40, Math.min(20, pdf.current.numPages))
    if (chapters.length < 2) { setBusy('Looking for the chapters'); chapters = chaptersFromText(await readText(pdf.current, 1500)) }
    if (!own) setLang(guessLang(probe.lines.map(l => l.text).join(' ')))
    setOn(new Set()); setTitle(name); setBook({ name, blob, pages: pdf.current.numPages, chapters, own })
  }
  useEffect(() => { if (courseId) void (async () => {
    try {
      const [course, files, plan] = await Promise.all([db.get('course', courseId), db.list('file', courseId), db.get('plan', courseId)]), file = files.find(f => !f.deleted && f.category === 'lecture' && f.folder === 'Book')
      if (!course || !file || !plan) throw new Error('This course has no book.')
      await open(plainName(file.name), await openFile(file.sha), { course, file, plan })
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    setBusy('')
  })() }, [courseId])
  const own = book?.own
  const there = useMemo(() => new Set((own?.plan.topics ?? []).flatMap(t => t.sources.filter(s => s.fileId === own!.file.id).flatMap(s => Array.from({ length: s.to - s.from + 1 }, (_, i) => s.from + i)))), [own])
  const taken = (c: Chapter) => there.has(c.from) && there.has(c.to)
  const file = async (f?: File) => { if (!f) return; setError(''); setBusy('Reading the book'); try { await open(plainName(f.name), new Blob([await f.arrayBuffer()], { type: 'application/pdf' })) } catch { setError('This file is not a readable PDF.') } setBusy('') }
  const addRow = () => {
    const from = Number(row.from), to = Number(row.to)
    if (!book || !(from >= 1 && to >= from && to <= book.pages)) { setError(`Enter pages between 1 and ${book?.pages}.`); return }
    const c: Chapter = { ...toChapters([{ title: row.title.trim() || `Pages ${from} to ${to}`, page: from, items: [] }], to)[0] }, chapters = [...book.chapters, c]
    setError(''); setBook({ ...book, chapters }); setOn(new Set([...on, chapters.length - 1])); setRow({ title: '', from: '', to: '' })
  }
  async function prepare() {
    const chosen = book!.chapters.filter((_, i) => on.has(i)).sort((a, b) => a.from - b.from)
    setBusy('Looking for exercises'); setError('')
    try {
      const found: ReturnType<typeof chapterExercises> = []
      for (const c of chosen) { const doc: DocText = await readText(pdf.current, c.to - c.from + 1, c.from); found.push(...chapterExercises(doc, [c])) }
      setPlan({ topics: chosen.flatMap(c => topicsOf(c)), found }); setPractice(own ? !!own.course.practice : !found.length)
    } catch { setError('These pages could not be read.') }
    setBusy('')
  }
  const create = async () => {
    setBusy(own ? 'Adding the chapters' : 'Creating the course')
    try {
      if (own) { await addChapters(own.course, own.file, named(plan!.topics), plan!.found); go(`/c/${own.course.id}`, true) }
      else go(`/c/${await createCourse({ title, lang, level, from: 'book', practice, topics: named(plan!.topics), files: [{ name: book!.name, blob: book!.blob }], exercises: plan!.found })}`, true)
    } catch (e) { setError(problemOf(e)); setBusy('') }
  }
  const count = plan?.found.reduce((n, x) => n + x.markers.filter(m => !m.skip).length, 0) ?? 0, tooBig = !own && !!book && book.blob.size > free
  return <Page title={courseId ? 'Add chapters' : 'Course from a book'} busy={busy} back={courseId && `/c/${courseId}`}>{!backend.signedIn() ? <NeedAccount onAccount={onAccount} /> : full && !courseId ? <Full room={room} /> : !book ? <>
    {!courseId && <div className="drop"><p>The PDF of a textbook or script. You then choose the chapters.</p><button className="main" onClick={() => pick.current?.click()}>Choose PDF</button></div>}{error && <p className="bad" role="alert">{error}</p>}</>
    : !plan ? <>
      <p className="big-line">{book.name}<small className="fine"> {book.pages} pages, {mb(book.blob.size)}</small></p>
      <section><h2>Chapters</h2>{!book.chapters.length && <p>This PDF has no list of chapters. Enter the pages you want.</p>}
        <ul className="chapters">{book.chapters.map((c, i) => <li key={i}><label className="tick"><input type="checkbox" disabled={taken(c)} checked={on.has(i) || taken(c)} onChange={() => { const s = new Set(on); if (!s.delete(i)) s.add(i); setOn(s) }} /><span>{c.title}<small className="fine"> {taken(c) ? 'In the course' : `Pages ${c.from} to ${c.to}`}</small></span></label></li>)}</ul>
        <details open={!book.chapters.length}><summary>Add pages by hand</summary><form className="row byhand" onSubmit={e => { e.preventDefault(); addRow() }}><input aria-label="Name" placeholder="Name" value={row.title} onChange={e => setRow({ ...row, title: e.target.value })} /><input type="number" required min={1} max={book.pages} aria-label="First page" placeholder="From" value={row.from} onChange={e => setRow({ ...row, from: e.target.value })} /><input type="number" required min={1} max={book.pages} aria-label="Last page" placeholder="To" value={row.to} onChange={e => setRow({ ...row, to: e.target.value })} /><button>Add</button></form><p className="fine">Page numbers of the PDF, not the ones printed in the book.</p></details></section>
      {!own && <LevelAndLang level={level} onLevel={setLevel} lang={lang} onLang={setLang} />}
      {tooBig && <p className="bad">This book needs {mb(book.blob.size)}, and {mb(free)} are free.</p>}{error && <p className="bad" role="alert">{error}</p>}
      <button className="main" disabled={!on.size || tooBig} onClick={() => void prepare()}>Continue with {on.size} {on.size === 1 ? 'chapter' : 'chapters'}</button></>
    : <>{!own && <label>Course name<input value={title} onChange={e => setTitle(e.target.value)} /></label>}<Outline topics={plan.topics} onChange={topics => setPlan({ ...plan, topics })} places={[book.name]} />
      <p>{count ? `Found ${count} exercises in the book. AI typesets them, and you can solve them like any other problem.` : 'No exercises were found in these pages.'}</p>
      <Finish topics={named(plan.topics).length} practice={practice} onPractice={own ? undefined : setPractice} extra={plan.found.reduce((n, x) => n + Math.ceil(x.markers.length / 12), 0)} blocked={false} error={error} label={own ? 'Add to the course' : 'Create course'} onGo={() => void create()} /><button className="text start" onClick={() => setPlan(null)}>Back to the chapters</button></>}
    <input ref={pick} type="file" accept=".pdf,application/pdf" hidden onChange={e => { void file(e.target.files?.[0]); e.target.value = '' }} /></Page>
}
