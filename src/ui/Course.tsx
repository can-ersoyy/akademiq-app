import { useEffect, useMemo, useRef, useState } from 'react'
import * as db from '../lib/db'
import { isNote } from '../lib/notes'
import { isPractice, pretty, problemsOf } from '../lib/course'
import { deleteCourse, keepOffline, syncSoon } from '../lib/sync'
import type { Category, CheckRec, CourseRec, FileRec, ProgressRec } from '../lib/types'
import { continueImport, matchAll, splitFile } from '../lib/importer'
import { HomeButton } from './Main'
import { Icon, Sheet } from './bits'
import { ACCEPT, ImportDialog, Loading, useFirstSync } from './Home'
import { go, useLive } from './hooks'
import { ankiFile, cards } from '../lib/anki'
import { makeShare } from '../lib/share'
import { inPoints, link } from './steps'
import { MakeGroup, MakePart, useParts } from './Generate'
import { AllLonger } from './Length'
import { AllExtras, TopicList, WriterPanel } from './Topics'
import { ExamPlan } from './Plan'
import { buildMock } from '../lib/mock'
import { aiError } from '../lib/check'
import { ExamLink } from './Exam'
import { Review } from './Review'
import { archive } from '../lib/archive'
import { shownOf, type Shown } from '../lib/translate'
import { LanguageButton } from './Languages'
import { autoStart, repairTexts, separateMissing, writeSheet } from '../lib/writer'

const TABS = [['', 'Topics'], ['review', 'Review'], ['exercises', 'Exercises'], ['exams', 'Past exams'], ['files', 'Source files'], ['sort', 'Sorting']] as const

export function Course({ courseId, tab }: { courseId: string; tab: string }) {
  const data = useLive(async () => {
    const [course, files, progress, checks, plan, lessons, attempts, terms] = await Promise.all([db.get('course', courseId), db.list('file', courseId), db.list('progress', courseId), db.list('check', courseId), db.get('plan', courseId), db.list('lesson', courseId), db.list('attempt', courseId), db.list('term', courseId)])
    const best = new Map<string, CheckRec>()
    for (const c of checks) if ((best.get(c.problemId)?.at ?? 0) < c.at) best.set(c.problemId, c)
    // The points of an exam are known exactly. The check only holds them on the scale to 5.
    const exact = new Map([...best.values()].flatMap(c => { const a = c.exam ? attempts.find(a => a.id === c.exam && !a.deleted) : undefined, k = c.problemId.slice(c.problemId.lastIndexOf('/') + 1), n = a?.own?.[k] ?? a?.marks[k]?.points; return n != null ? [[c.problemId, n] as const] : [] }))
    return { shown: await shownOf(course), course, files: files.filter(f => !f.deleted && !isNote(f)).sort((a, b) => a.order - b.order), progress: new Map(progress.map(p => [p.id, p])), checks: best, exact, plan, lessons: new Set(lessons.map(l => l.id)), reviewable: lessons.some(l => l.cards.length) || terms.length > 0 }
  }, ['course', 'file', 'progress', 'check', 'plan', 'lesson', 'translation', 'attempt', 'term', 'review'], [courseId])
  const [menu, setMenu] = useState(false)
  const [zip, setZip] = useState<File[] | null>(null)
  const [drop, setDrop] = useState(false)
  const pick = useRef<HTMLInputElement>(null)
  const ready = !!data?.course && !data.course.deleted
  useEffect(() => { if (ready) void continueImport(courseId).catch(e => console.warn('akademiq import', e)).then(() => autoStart(courseId)).then(() => separateMissing(courseId)).then(() => repairTexts(courseId)).catch(() => {}) }, [ready, courseId])
  const first = useFirstSync()
  if (!data) return null
  if (!data.course && first === 'loading') return <main className="home"><div className="home-in"><Loading /></div></main>
  if (!data.course || data.course.deleted) return <main className="home"><div className="home-in"><h1>This course is not on this device.</h1><button onClick={() => go('/')}>Back to courses</button></div></main>
  const { course, files, progress, checks, exact, plan, lessons, shown } = data
  const live = files.filter(f => !f.replacedBy), real = live.filter(f => !isPractice(f))
  const loose = live.filter(f => f.category === 'other' || (f.category === 'supplement' && !f.forId)), lectures = live.filter(f => f.category === 'lecture')
  const has = (t: string) => t === '' ? !!plan : t === 'review' ? data.reviewable : t === 'exercises' ? live.some(f => f.category === 'exercise') : t === 'exams' ? live.some(f => f.category === 'exam') : t === 'files' ? !!(loose.length + lectures.length) : !!real.length || !plan
  const active = has(tab) ? tab : ['exercises', 'exams', 'files', 'sort'].find(has)!
  return <main className={'course' + (drop ? ' dropping' : '')} onDragOver={e => { e.preventDefault(); setDrop(true) }} onDragLeave={e => { if (e.currentTarget === e.target) setDrop(false) }} onDrop={e => { e.preventDefault(); setDrop(false); if (e.dataTransfer.files.length) setZip([...e.dataTransfer.files]) }}>
    <header className="bar"><HomeButton /><button className="icon" aria-label="Find in the course" onClick={() => go(`/c/${courseId}/search`)}><Icon name="find" /></button><span className="grow" />{!course.archived && <a className="button" href={`#/c/${courseId}/link`}><Icon name="link" size={18} />Add link</a>}<button onClick={() => pick.current?.click()}><Icon name="plus" size={18} />Add files</button><button className="icon" aria-label="Course options" onClick={() => setMenu(true)}><Icon name="more" /></button></header>
    <div className="course-in">
      <div className="title-row"><h1>{shown.title(course, plan)}</h1>{(plan || live.length > 0) && <LanguageButton course={course} />}</div>
      {!!course.archived && <section className="note"><span>This course is in the archive.</span><button onClick={() => void archive(courseId, false)}>Bring back</button></section>}
      {!live.length && !plan && <section className="note"><span>This course has no files yet.</span><button className="main" onClick={() => pick.current?.click()}>Add files</button></section>}
      <nav className="tabs" aria-label="Parts of the course">{TABS.filter(([t]) => has(t)).map(([t, name]) => <a key={t} href={`#/c/${courseId}${t ? '/' + t : ''}`} aria-current={active === t ? 'page' : undefined}>{name}</a>)}</nav>
      {(live.length > 0 || plan) && active !== 'sort' && active !== 'files' && !course.archived && <WriterPanel course={course} tab={active} />}
      {active === 'review' && <Review courseId={courseId} />}
      {active === '' && plan && !course.archived && <AllLonger course={course} />}
      {active === '' && plan && !course.archived && <AllExtras course={course} plan={plan} />}
      {active === '' && plan && !course.archived && <ExamPlan course={course} plan={plan} done={new Set([...progress].filter(([, p]) => p.status === 'done').map(([k]) => k))} />}
      {active === '' && plan && <TopicList course={course} plan={shown.plan(course, plan)} files={live} lessons={lessons} done={new Set([...progress].filter(([, p]) => p.status === 'done').map(([k]) => k))} />}
      {active === '' && course.from === 'book' && <a className="button" href={`#/c/${courseId}/chapters`}><Icon name="plus" size={18} />Add chapters</a>}
      {(active === 'exercises' || active === 'exams') && <>{active === 'exams' && <MockExam course={course} />}{!course.archived && <MakeGroup courseId={courseId} kind={active} />}<SheetList files={files} make={!course.archived} kind={active === 'exams' ? 'exam' : 'exercise'} progress={progress} checks={checks} exact={exact} shown={shown} /></>}
      {active === 'files' && <>{lectures.length > 0 && <><h2>Lectures</h2><FileList files={lectures} /></>}{loose.length > 0 && <><h2>Other files</h2><FileList files={loose} /></>}</>}
      {active === 'sort' && real.length > 0 && <Sorting files={real} />}
    </div>
    <input ref={pick} type="file" multiple accept={ACCEPT} hidden onChange={e => { if (e.target.files?.length) setZip([...e.target.files]); setMenu(false); e.target.value = '' }} />
    {menu && <Options course={course} onClose={() => setMenu(false)} />}
    {zip && <ImportDialog files={zip} into={course} onClose={() => setZip(null)} />}
  </main>
}

/** Puts problems of the course together into one exam-like sheet. */
function MockExam({ course }: { course: CourseRec }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const make = () => { setBusy(true); setError(''); buildMock(course).catch(e => setError(e.message === 'notext' ? 'No problem of the course has readable text yet. Open one and let it be shown as text first.' : aiError(e))).finally(() => setBusy(false)) }
  return <section className="part more-practice"><h2>Mock exam</h2><p className="fine">Puts problems from your past exams and the AI practice sets together into one sheet, like the exam will be. No AI request.</p>
    <div className="row"><button disabled={busy} onClick={make}>{busy ? 'Putting together' : 'Make a mock exam'}</button></div>{error && <p className="bad" role="alert">{error}</p>}</section>
}

function SheetList({ files, kind, progress, checks, exact, shown, make }: { /** Sheets can be typeset one by one. */ make: boolean; exact: Map<string, number>; shown: Shown; files: FileRec[]; kind: Category; progress: Map<string, ProgressRec>; checks: Map<string, CheckRec> }) {
  const sheets = files.filter(f => f.category === kind && !f.replacedBy)
  const parts = useParts(files[0]?.courseId ?? ''), state = new Map([...(parts?.list.exercises ?? []), ...(parts?.list.exams ?? [])].map(p => [p.id, p]))
  const groups = useMemo(() => { const m = new Map<string, FileRec[]>(); for (const f of sheets) { const g = f.folder.split('/')[0] || 'Course'; m.set(g, [...(m.get(g) ?? []), f]) } return [...m] }, [sheets])
  return <>{groups.map(([group, list]) => <section key={group}>
    {groups.length > 1 && <h2>{group}</h2>}
    <ul className={'sheets' + (kind === 'exam' ? ' with-exam' : '')}>{list.map(f => {
      const ps = problemsOf(f), solved = files.some(x => x.forId === f.id && x.category === 'solution')
      const total = ps.reduce((n, p) => n + (p.marker.points ?? 0), 0)
      const done = ps.filter(p => progress.get(p.key)?.status === 'done').length
      const last = ps.find(p => progress.get(p.key)?.status !== 'done') ?? ps[0]
      return <li key={f.id}>
        <a className="sheet-name" href={'#' + link(last)}><b>{shown.name(f)}</b><span>{done} of {ps.length} done{total ? `, ${total} points` : ''}{isPractice(f) ? ', made by AI' : solved ? '' : ', no official solution'}</span></a>
        <div className="chips">{ps.map(p => {
          const st = progress.get(p.key)?.status ?? 'open', c = checks.get(p.key), r = c && inPoints(c.score, p.marker.points), got = r && r.of === p.marker.points ? exact.get(p.key) ?? r.got : r?.got, name = `${p.marker.label} ${shown.marker(f, p.marker)}`.trim()
          return <a key={p.key} className={'chip ' + st} href={'#' + link(p)} title={name} aria-label={`${name}${st === 'done' ? ', done' : st === 'started' ? ', started' : ''}${r ? `, ${got} of ${r.of} points` : ''}`}>{p.marker.label || 'All'}{r && <i>{got}/{r.of}</i>}</a>
        })}</div>
        {ps.length === 1 && ps[0].index < 0 && f.mime === 'application/pdf' && <a className="apart" href={`#/c/${f.courseId}/split/${f.id}`}>Separate the problems</a>}
        {kind === 'exam' && f.mime === 'application/pdf' && <ExamLink file={f} />}
        {make && state.get(f.id) && <MakePart part={state.get(f.id)} name={shown.name(f)} verb="Typeset" onMake={() => void writeSheet(f)} />}
      </li>
    })}</ul>
  </section>)}</>
}

function FileList({ files }: { files: FileRec[] }) {
  const groups = new Map<string, FileRec[]>()
  for (const f of files) groups.set(f.folder, [...(groups.get(f.folder) ?? []), f])
  return <>{[...groups].map(([g, list]) => <section key={g}>{groups.size > 1 && <h3>{g.replace(/\//g, ' / ') || 'Course'}</h3>}
    <ul className="files">{list.map(f => <li key={f.id}><a href={`#/c/${f.courseId}/f/${f.id}`}><Icon name="file" />{pretty(f.name)}<span>{/\.([a-z0-9]+)$/i.exec(f.name)?.[1].toLowerCase()}</span></a></li>)}</ul></section>)}</>
}

const NAMES: Record<Category, string> = { lecture: 'Lecture', exercise: 'Exercise sheet', exam: 'Past exam', solution: 'Solution', hint: 'Solution hints', supplement: 'Handout', other: 'Other', note: 'Own note' }
const LINKED: Category[] = ['solution', 'hint', 'supplement']

function Sorting({ files }: { files: FileRec[] }) {
  const [find, setFind] = useState('')
  const [only, setOnly] = useState(false)
  const sheets = files.filter(f => f.category === 'exercise' || f.category === 'exam')
  const loose = (f: FileRec) => (f.category === 'solution' || f.category === 'hint') && !sheets.some(s => s.id === f.forId)
  const shown = files.filter(f => (!only || loose(f)) && f.path.toLowerCase().includes(find.toLowerCase()))
  const missing = files.filter(loose).length
  async function setCategory(f: FileRec, category: Category) {
    let next: FileRec = { ...f, category, sortedByHand: true, forId: LINKED.includes(category) ? f.forId : null }
    if (['exercise', 'exam', 'solution', 'hint'].includes(category) && !f.markers.length && f.mime === 'application/pdf') {
      try { const { openFile } = await import('../lib/sync'); const s = await splitFile(await openFile(f.sha)); next = { ...next, markers: s.markers, bands: s.bands, intro: s.intro } } catch { /* stays whole */ }
    }
    if (LINKED.includes(category) && !next.forId) { const probe = files.map(x => (x.id === f.id ? { ...next, sortedByHand: false } : { ...x })); matchAll(probe); next.forId = probe.find(x => x.id === f.id)!.forId }
    await db.put('file', next); syncSoon()
  }
  return <section className="sorting">
    <p>{missing ? `${missing} ${missing === 1 ? 'solution has' : 'solutions have'} no sheet yet.` : 'Every solution belongs to a sheet.'} Anything you change here stays when you add more files or a newer zip.</p>
    <div className="row"><input type="search" placeholder="Find a file" aria-label="Find a file" value={find} onChange={e => setFind(e.target.value)} />{missing > 0 && <label className="tick"><input type="checkbox" checked={only} onChange={e => setOnly(e.target.checked)} />Only without a sheet</label>}</div>
    <ul>{shown.map(f => <li key={f.id} className={loose(f) ? 'loose' : ''}>
      <div className="sort-name"><a href={`#/c/${f.courseId}/f/${f.id}`}>{f.name}</a><span>{f.folder}</span></div>
      <select aria-label={`Type of ${f.name}`} value={f.category} onChange={e => void setCategory(f, e.target.value as Category)}>{Object.entries(NAMES).filter(([k]) => k !== 'note').map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      {LINKED.includes(f.category)
        ? <SheetChoice file={f} sheets={sheets} />
        : f.category === 'exercise' || f.category === 'exam' ? <button onClick={() => go(`/c/${f.courseId}/split/${f.id}`)}>{f.markers.filter(m => !m.skip).length || 'No'} problems, edit</button> : <span />}
    </li>)}</ul>
  </section>
}

/** Which sheet a file belongs to. With many files and sheets, all these lists together are thousands of lines, so each one is filled when it is about to open. */
function SheetChoice({ file: f, sheets }: { file: FileRec; sheets: FileRec[] }) {
  const [open, setOpen] = useState(false), mine = sheets.find(s => s.id === f.forId), list = open ? sheets : mine ? [mine] : [], fill = () => setOpen(true)
  return <select aria-label={`Sheet for ${f.name}`} value={mine?.id ?? ''} onPointerDown={fill} onTouchStart={fill} onFocus={fill} onChange={e => { void db.put('file', { ...f, forId: e.target.value || null, sortedByHand: true }); syncSoon() }}><option value="">Belongs to no sheet</option>{list.map(s => <option key={s.id} value={s.id}>{pretty(s.name)}</option>)}</select>
}

function Options({ course, onClose }: { course: CourseRec; onClose: () => void }) {
  const [title, setTitle] = useState(course.title)
  const [info, setInfo] = useState(course.info ?? '')
  const [sure, setSure] = useState(false)
  const [keep, setKeep] = useState('')
  const [note, setNote] = useState('')
  const [link, setLink] = useState('')
  const share = async () => {
    setNote(''); setLink('')
    try { setLink(`${location.origin}/#/join/${await makeShare(course.id)}`) } catch (e) { setNote((e as Error).message === 'nocourse' ? 'This course is empty.' : 'The course could not be shared. Check your connection.') }
  }
  const anki = async () => {
    setNote('')
    const [lessons, terms] = await Promise.all([db.list('lesson', course.id), db.list('term', course.id)])
    const rows = cards(lessons, terms)
    if (!rows.length) { setNote('No questions yet: read a chapter or explain a term first.'); return }
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([rows.join('\n')], { type: 'text/tab-separated-values' }))
    a.download = ankiFile(course.title); a.click()
    setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
  }
  return <Sheet title="Course options" onClose={onClose}>
    <form onSubmit={e => { e.preventDefault(); void db.put('course', { ...course, title: title.trim() || course.title, info: info.trim() }); syncSoon(); onClose() }}><label>Name<input value={title} onChange={e => setTitle(e.target.value)} /></label><label>About this course<textarea rows={3} value={info} onChange={e => setInfo(e.target.value)} /></label><button>Save</button></form>
    <label>Day of the exam<input type="date" value={course.exam ?? ''} onChange={e => { void db.put('course', { ...course, exam: e.target.value || undefined }); syncSoon() }} /></label>
    <p className="fine">With a day of the exam, the topics get a plan for each day.</p>
    <label>Language in which AI writes this course<select value={course.lang} onChange={e => { void db.put('course', { ...course, lang: e.target.value as 'de' | 'en' }); syncSoon() }}><option value="de">German</option><option value="en">English</option></select></label>
    <button onClick={() => go(`/c/${course.id}/sheet`)}>Formula sheet to print</button>
    <button onClick={() => void anki()}>Questions for Anki</button>{note && <p className="fine">{note}</p>}
    <button onClick={() => void share()}>Share with a friend</button>
    {link && <><input readOnly aria-label="Share link" value={link} onFocus={e => e.target.select()} /><div className="row"><button onClick={() => void navigator.clipboard.writeText(link)}>Copy link</button></div><p className="fine">Whoever opens the link can add the course, with texts and files, without your handwriting and results.</p></>}
    <button disabled={!!keep && !keep.startsWith('Could')} onClick={() => { setKeep('Checking'); keepOffline(course.id, (d, a) => setKeep(a === d ? 'All files are on this device' : `${d} of ${a} files`)).catch(e => setKeep('Could not finish: ' + e.message)) }}>{keep || 'Save all files on this device'}</button>
    <button onClick={() => void archive(course.id, !course.archived).then(() => { onClose(); if (!course.archived) go('/') })}>{course.archived ? 'Bring back from the archive' : 'Move to the archive'}</button>
    {!course.archived && <p className="fine">Archived courses move out of the way, into a section below your courses. Everything in them stays.</p>}
    {!sure ? <button className="danger" onClick={() => setSure(true)}>Delete course</button>
      : <div className="note">This removes the course and its files from all your devices. If you add the same Moodle course again, your handwriting comes back.<button className="danger" onClick={() => void deleteCourse(course.id).then(() => go('/'), e => alert(e.message))}>Delete {course.title}</button></div>}
  </Sheet>
}
