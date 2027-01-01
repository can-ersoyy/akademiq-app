import { useMemo, useState, useSyncExternalStore } from 'react'
import { backend } from '../lib/backend'
import { aiError } from '../lib/check'
import * as db from '../lib/db'
import { analyse, makeBoss, pastExams, radar, reportOf, sigOf, STYLES, type Report } from '../lib/forensics'
import { localState, onLocal, route, type By } from '../lib/local'
import { ownFor } from '../lib/own'
import { PASTE } from '../lib/paste'
import type { Shown } from '../lib/translate'
import type { CourseRec, ExamStyle, FileRec, Fingerprint, PlanRec, TopicRef } from '../lib/types'
import { Icon, Rich } from './bits'
import { useLive } from './hooks'
import { useOwn } from './OwnAi'
import { Left } from './Quota'
import { LEVELS, USUAL_LEVEL } from '../lib/level'
import { PickLevel } from './Level'
import { howOfPick, modelName, ModelSelect } from './Which'
import './forensics.css'

const ERRORS: Record<string, string> = {
  scans: 'The past exams are scans, so there is no text to read yet. Typeset at least one of them under “Past exams” first.',
  'no fingerprint': 'AI found nothing useful in these exams. Try again, or add more of them.',
  'no problems': 'AI did not write enough problems for an exam, so nothing was saved. Try again.',
}
const say = (e: unknown) => ERRORS[e instanceof Error ? e.message : ''] ?? aiError(e)
const percent = (n: number) => `${Math.round(n)} %`
const some = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString([], { maximumFractionDigits: 1 })} ${n === 1 ? one : more}`

/** The way from the list of past exams to what they have in common. */
export function ForensicsLink({ files }: { files: FileRec[] }) {
  const exams = pastExams(files)
  if (!exams.length) return null
  return <p className="extras"><a className="button" href={`#/c/${exams[0].courseId}/forensics`}><Icon name="find" size={18} />Exam forensics</a><span className="fine">What these exams have in common, and what is likely to come.</span></p>
}

/** What the past exams of a course say about the next one. */
export function Forensics({ course, files, plan, shown, onAdd }: { course: CourseRec; files: FileRec[]; plan: PlanRec | undefined; shown: Shown; onAdd: () => void }) {
  const texts = useLive(async () => new Map((await db.list('typeset', course.id)).map(t => [t.id, t.text])), ['typeset'], [course.id])
  const topics = useMemo(() => (plan ? shown.plan(course, plan)?.topics ?? [] : []), [shown, course, plan])
  const report = useMemo(() => (texts ? reportOf(files, topics, texts) : null), [files, topics, texts])
  if (!report) return null
  if (!report.exams.length) return <section className="part forensics"><h2>No past exams yet</h2>
    <p>Add past exams of this course, and akademiq shows which topics bring the most points, how the problems are asked, and what is likely to come next. Then it can write a boss exam in the same style.</p>
    {!course.archived && <div className="row"><button className="main" onClick={onAdd}><Icon name="plus" size={18} />Add past exams</button>{files.some(f => !f.replacedBy) && <a className="button" href={`#/c/${course.id}/sort`}>Check the sorting</a>}</div>}
    <p className="fine">Two or more exams show patterns.{files.some(f => !f.replacedBy) && ' Is an exam already here? Then set its type to “Past exam” under “Sorting”.'}</p></section>
  return <div className="forensics"><Numbers course={course} report={report} /><Print course={course} files={files} report={report} /></div>
}

function Numbers({ course, report }: { course: CourseRec; report: Report }) {
  const tested = report.topics.filter(t => t.exams > 0), never = report.topics.filter(t => !t.exams), n = report.exams.length, most = Math.max(...tested.map(t => t.share), 0.01), whole = report.exams.filter(e => e.whole)
  return <section><h2>Topics by points</h2>
    <p>{some(n, 'past exam')}, {some(report.problems, 'problem')}{report.points > 0 && `, ${some(report.points, 'point')}`}.{n === 1 && ' One exam alone shows no pattern yet, so add more if you have them.'}</p>
    {whole.length > 0 && <p className="note"><span>{whole.length === 1 ? 'One exam is' : `${whole.length} exams are`} not separated into problems, so {whole.length === 1 ? 'it counts' : 'each counts'} as one.</span>{whole[0].file.mime === 'application/pdf' && !course.archived && <a href={`#/c/${course.id}/split/${whole[0].file.id}`}>Separate the problems</a>}</p>}
    {tested.length ? <ul className="bars">{tested.map(t => <li key={t.id}>
      <b><a href={`#/c/${course.id}/t/${encodeURIComponent(t.id)}`}>{t.title}</a></b>
      <span className="meter" aria-hidden><i style={{ width: `${(100 * t.share) / most}%` }} /></span>
      <span className="of">{percent(100 * t.share)}</span>
      <span className="fine">In {t.exams} of {some(n, 'exam')}, {some(t.problems, 'problem')}{t.points > 0 && `, ${some(t.points, 'point')}`}</span>
    </li>)}</ul> : <p className="fine">{report.topics.length ? 'None of the exam problems belongs to a topic yet.' : 'The course has no topics yet. Once it does, their share of the points stands here.'}</p>}
    {tested.length > 0 && <p className="fine">The share is the average over all exams, so that a longer exam does not count more.{report.guessed > 0 && ` For ${some(report.guessed, 'problem')} the topic was guessed from its name.`}{report.loose > 0 && ` ${some(report.loose, 'problem')} without a topic ${report.loose === 1 ? 'is' : 'are'} left out here.`}</p>}
    {tested.length > 0 && never.length > 0 && <p className="fine">In none of these exams: {never.map(t => t.title).join(', ')}.</p>}
  </section>
}

const Names = ({ topics, courseId }: { topics: TopicRef[]; courseId: string }) => <>{topics.map((t, i) => <span key={i}>{i > 0 && ' + '}{t.id ? <a href={`#/c/${courseId}/t/${encodeURIComponent(t.id)}`}>{t.title}</a> : t.title}</span>)}</>

function Print({ course, files, report }: { course: CourseRec; files: FileRec[]; report: Report }) {
  const [busy, setBusy] = useState<'' | 'read' | 'boss'>(''), [step, setStep] = useState(''), [error, setError] = useState(''), [made, setMade] = useState('')
  const here = useSyncExternalStore(onLocal, localState)
  useOwn()
  const own = ownFor('fingerprint'), signedIn = backend.signedIn()
  const [model, setModel] = useState<string>(() => {
    if (route('forensics') === 'device' && here.size) return 'device'
    if (own) return `own:${own}`
    return signedIn ? '' : here.size ? 'device' : PASTE
  })
  const [level, setLevel] = useState(USUAL_LEVEL)
  const free = model === PASTE || model.startsWith('own:') || model === 'device'
  const print = course.fingerprint, fresh = print?.sig === sigOf(files), titles = new Map(report.topics.map(t => [t.id, t.title])), likely = radar(report, print)
  const named = (l: TopicRef[]) => l.map(t => (t.id ? { id: titles.has(t.id) ? t.id : undefined, title: titles.get(t.id) ?? t.title } : t))
  const run = async (what: 'read' | 'boss', by?: By, m?: string) => {
    const how = by ? { by, ...(m ? { model: m } : {}) } : howOfPick(model)
    setBusy(what); setError(''); setStep(''); setMade('')
    try { if (what === 'read') await analyse(course, how.by, how.model); else setMade(await makeBoss(course, how.by, level, setStep, how.model)) } catch (e) { console.warn('akademiq forensics', e); setError(say(e)) }
    setBusy('')
  }
  const combos = [...(print?.combos ?? []).map(c => ({ topics: named(c.topics), text: c.text })), ...report.pairs.filter(p => !print?.combos.some(c => [p.a, p.b].every(id => c.topics.some(t => t.id === id)))).map(p => ({ topics: named([{ id: p.a, title: '' }, { id: p.b, title: '' }]), text: p.problems ? `Together in ${some(p.problems, 'problem')}.` : `Both in ${p.exams} of ${report.exams.length} exams, in separate problems.` }))]
  return <>
    <section className="part"><h2>Boss exam</h2><p className="fine">AI writes a new exam with solutions, with the usual number of problems and points, the weight of the topics, the style and the traps of the past exams. It can contain mistakes.</p>
      {course.archived ? <p className="fine">Bring the course back from the archive to use this.</p> : <>
        <div className="quiz-make"><PickLevel value={level} onChange={setLevel} disabled={!!busy} /></div><p className="fine">{level === 'medium' ? 'As hard as your past exams' : LEVELS[level].about}.</p>
        <ModelSelect value={model} onChange={setModel} kind="writes" />
        <div className="row"><button className="main" disabled={!!busy} onClick={() => void run('boss')}><Icon name="spark" size={18} />{busy === 'boss' ? step || 'Getting ready' : 'Write a boss exam'}</button></div>
        <p className="fine" role="status">{busy === 'boss' ? 'This can take a few minutes. Stay on this page.' : free ? '' : <>Uses {fresh ? 'one AI request' : 'two AI requests, because the past exams are read first'}{!own && <Left kind="writes" before=", " />}.</>}</p></>}
      {made && <p className="note" role="status"><span>The boss exam is ready.</span><a href={`#/c/${course.id}/p/${made}/1`}>Open it</a></p>}
      {error && <p className="bad" role="alert">{error}</p>}
    </section>
    <section><h2>Likely to appear</h2>
      {likely.length ? <ul className="radar">{likely.map((l, i) => <li key={i} className={l.level}><span className="head"><b><Names topics={named([l.topic])} courseId={course.id} /></b><span className="fine">{l.level === 'high' ? 'Very likely' : 'Likely'}</span></span><span><Rich text={l.why} inline /></span></li>)}</ul>
        : <p className="fine">{report.exams.length < 2 ? 'This needs at least two past exams.' : 'No topic comes back often enough to say so.'}</p>}
      <p className="fine">An estimate from the past, not a promise. Do not leave a topic out because of it.{!report.dated && report.exams.length > 1 && ' Some exams do not say when they were written, so nothing can be marked as overdue. A year or semester in the file name helps.'}</p>
    </section>
    <Styles report={report} print={print} />
    {combos.length > 0 && <section><h2>Topics that come together</h2><ul className="plain">{combos.map((c, i) => <li key={i}><b><Names topics={c.topics} courseId={course.id} /></b>: <Rich text={c.text} inline /></li>)}</ul></section>}
    <section><h2>Habits and traps</h2>
      {print ? <>
        {!fresh && <p className="note"><span>The past exams have changed since AI read them.</span></p>}
        {print.habits.length > 0 && <ul className="plain">{print.habits.map((h, i) => <li key={i}><Rich text={h} inline /></li>)}</ul>}
        {print.traps.length > 0 && <><h3>Typical traps</h3><ul className="plain">{print.traps.map((t, i) => <li key={i}>{t.title && <b><Rich text={t.title} inline />: </b>}<Rich text={t.text} inline /></li>)}</ul></>}
        {print.phrases.length > 0 && <><h3>Wordings that come back</h3>{print.phrases.map((p, i) => <blockquote key={i}><Rich text={p} inline /></blockquote>)}</>}
        <p className="fine">Written by AI ({modelName(print.model)}) from {some(print.exams, 'exam')} on {new Date(print.at).toLocaleDateString()}. It can contain mistakes.</p>
      </> : <p className="fine">AI can read the problems and describe how they are built, which traps come back and which wordings to know.</p>}
      {!course.archived && <>
        <ModelSelect value={model} onChange={setModel} kind="writes" />
        <div className="row"><button disabled={!!busy} onClick={() => void run('read')}>{busy === 'read' ? 'Reading the exams' : print ? 'Read the exams again' : 'Let AI read the exams'}</button></div>
        <p className="fine" role="status">{busy === 'read' ? 'This can take a minute or two.' : free ? 'The result is kept.' : <>Uses one AI request{!own && <Left kind="writes" before=", " />}. The result is kept.</>}</p></>}
    </section>
  </>
}

function Styles({ report, print }: { report: Report; print: Fingerprint | undefined }) {
  const styles = print?.styles ?? (report.styles && Object.fromEntries(Object.entries(report.styles).map(([k, v]) => [k, v * 100])) as Record<ExamStyle, number>)
  if (!styles) return null
  return <section><h2>How it is asked</h2>
    <ul className="bars short">{(Object.keys(STYLES) as ExamStyle[]).sort((a, b) => styles[b] - styles[a]).map(k => <li key={k}><b>{STYLES[k]}</b><span className="meter" aria-hidden><i style={{ width: `${styles[k]}%` }} /></span><span className="of">{percent(styles[k])}</span></li>)}</ul>
    <p className="fine">{print?.styles ? 'Share of the points, estimated by AI.' : `Counted from words like “prove” or “calculate” in ${report.read} of ${some(report.problems, 'problem')}. AI can tell it more exactly.`}</p>
  </section>
}
