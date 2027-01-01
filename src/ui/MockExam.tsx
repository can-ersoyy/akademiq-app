import { useMemo, useState, useSyncExternalStore } from 'react'
import { backend } from '../lib/backend'
import { aiError } from '../lib/check'
import * as db from '../lib/db'
import { pastExams } from '../lib/forensics'
import { localState, onLocal, route } from '../lib/local'
import { buildMock } from '../lib/mock'
import { ownFor } from '../lib/own'
import { PASTE } from '../lib/paste'
import { COUNTS, poolOf, reuseExam, writeExam, type Made } from '../lib/topicExam'
import type { Shown } from '../lib/translate'
import type { CourseRec, FileRec, PlanRec } from '../lib/types'
import { useLive } from './hooks'
import { useOwn } from './OwnAi'
import { Left } from './Quota'
import { LEVELS, USUAL_LEVEL } from '../lib/level'
import { PickLevel } from './Level'
import { howOfPick, ModelSelect } from './Which'
import { Button, Check, Icon, Notice, Radio, Row, Stack } from './kit'

const ERRORS: Record<string, string> = {
  notext: 'None of these problems has readable text yet. Typeset a past exam below, or let AI write new questions.',
  'no problems': 'AI did not write enough problems for an exam, so nothing was saved. Try again.',
}
const some = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`

/** Makes an exam-like sheet about the topics that the person chooses, from problems that exist or with new ones from AI. */
export function MockExam({ course, files, plan, shown }: { course: CourseRec; files: FileRec[]; plan: PlanRec | undefined; shown: Shown }) {
  const [open, setOpen] = useState(false)
  const topics = plan?.topics ?? []
  return <section className="part more-practice"><h2>Mock exam</h2>
    <p className="fine">{topics.length ? 'Choose the topics, then reuse questions that the course already has or let AI write new ones.' : 'Puts problems from your past exams and the AI practice sets together into one sheet, like the exam will be. No AI request.'}</p>
    {!topics.length ? <Whole course={course} /> : open ? <Setup course={course} files={files} plan={plan!} shown={shown} onClose={() => setOpen(false)} /> : <Row><Button onClick={() => setOpen(true)}>Make a mock exam</Button></Row>}</section>
}

/** A course without topics has nothing to choose from. */
function Whole({ course }: { course: CourseRec }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const make = () => { setBusy(true); setError(''); buildMock(course).catch(e => setError(e.message === 'notext' ? 'No problem of the course has readable text yet. Open one and let it be shown as text first.' : aiError(e))).finally(() => setBusy(false)) }
  return <><Row><Button disabled={busy} onClick={make}>{busy ? 'Putting together' : 'Make a mock exam'}</Button></Row>{error && <p className="bad" role="alert">{error}</p>}</>
}

function Setup({ course, files, plan, shown, onClose }: { course: CourseRec; files: FileRec[]; plan: PlanRec; shown: Shown; onClose: () => void }) {
  const here = useSyncExternalStore(onLocal, localState), [picked, setPicked] = useState<string[]>([]), [count, setCount] = useState(6), [like, setLike] = useState(true), [level, setLevel] = useState(USUAL_LEVEL)
  useOwn()
  const own = ownFor('practice'), signedIn = backend.signedIn()
  const [how, setHow] = useState<'reuse' | 'new'>('reuse')
  const [model, setModel] = useState<string>(() => (route('practice') === 'device' && here.size ? 'device' : own ? `own:${own}` : signedIn ? '' : here.size ? 'device' : PASTE))
  const [busy, setBusy] = useState(''), [error, setError] = useState(''), [made, setMade] = useState<(Made & { wanted: number }) | null>(null)
  const typeset = useLive(async () => new Map((await db.list('typeset', course.id)).map(t => [t.id, t])), ['typeset'], [course.id])
  const pool = useMemo(() => (typeset ? poolOf(files, plan.topics, typeset) : null), [files, plan, typeset])
  if (!pool) return null
  const names = new Map(shown.plan(course, plan).topics.map(t => [t.id, t.title])), chosen = plan.topics.filter(t => picked.includes(t.id)), ids = chosen.map(t => t.id), reuse = how === 'reuse'
  const ready = new Set(ids.flatMap(id => (pool.ready.get(id) ?? []).map(r => r.problem.key))).size, waiting = ids.reduce((n, id) => n + (pool.waiting.get(id) ?? 0), 0)
  const exams = pastExams(files).length > 0, free = model === PASTE || model.startsWith('own:') || model === 'device'
  const toggle = (id: string) => setPicked(l => (l.includes(id) ? l.filter(x => x !== id) : [...l, id]))
  const make = async () => {
    setBusy(reuse ? 'Putting together' : 'Getting ready'); setError(''); setMade(null)
    const pick = howOfPick(model)
    try { setMade({ ...await (reuse ? reuseExam(course, ids, count) : writeExam(course, { ids, count, like: like && exams, level }, pick.by, setBusy, pick.model)), wanted: count }) } catch (e) { console.warn('akademiq mock exam', e); setError(ERRORS[(e as Error).message] ?? aiError(e)) }
    setBusy('')
  }
  return <Stack className="detail">
    <fieldset className="choice" disabled={!!busy}><legend>Questions</legend>
      <Radio name="mock-how" checked={reuse} onChange={() => setHow('reuse')}><span><b>Reuse existing questions</b> from past exams first, then from the practice sets. No AI request.</span></Radio>
      <Radio name="mock-how" checked={!reuse} onChange={() => setHow('new')}><span><b>New questions written by AI</b>, with solutions.</span></Radio></fieldset>
    <fieldset className="choice" disabled={!!busy}><legend>Topics</legend>
      <Row><Button variant="text" onClick={() => setPicked(plan.topics.map(t => t.id))}>Select all</Button><Button variant="text" onClick={() => setPicked([])}>Select none</Button></Row>
      <ul className="ai-parts">{plan.topics.map(t => { const n = pool.ready.get(t.id)?.length ?? 0; return <li key={t.id}><Check checked={picked.includes(t.id)} onChange={() => toggle(t.id)}><span>{names.get(t.id) ?? t.title}{reuse && <span className="fine"> {n ? some(n, 'question') : 'no questions yet'}</span>}</span></Check></li> })}</ul></fieldset>
    <label>Number of questions<select value={count} disabled={!!busy} onChange={e => setCount(Number(e.target.value))}>{COUNTS.map(n => <option key={n} value={n}>{n}</option>)}</select></label>
    {!reuse && <><PickLevel value={level} onChange={setLevel} disabled={!!busy} /><p className="fine">{level === 'medium' ? exams ? 'As hard as your past exams' : 'Like a usual written exam' : LEVELS[level].about}.</p></>}
    {!reuse && exams && <Check checked={like} disabled={!!busy} onChange={e => setLike(e.target.checked)}><span><b>Similar to the past exams</b>: AI reads their problems and follows their style, without copying them.</span></Check>}
    {!reuse && <ModelSelect value={model} onChange={setModel} kind="writes" />}
    {reuse && waiting > 0 && <p className="fine">{some(waiting, 'more exam question')} about {chosen.length === 1 ? 'this topic has' : 'these topics have'} no text yet. Typeset the past exams below to use {waiting === 1 ? 'it' : 'them'}.</p>}
    {reuse && chosen.length > 0 && ready < count && <p className="fine">{ready ? `The course has only ${some(ready, 'question')} about ${chosen.length === 1 ? 'this topic' : 'these topics'}, so the exam gets shorter.` : 'The course has no questions about this that can be used yet. AI can write new ones.'}</p>}
    {chosen.length > count && <p className="fine">You chose {chosen.length} topics for {count} questions, so not every topic will come up.</p>}
    <Row><Button variant="primary" disabled={!!busy || !chosen.length || (reuse && !ready)} onClick={() => void make()}>{!reuse && <Icon name="spark" size={18} />}{busy || (reuse ? 'Make the exam' : 'Write the exam')}</Button><Button variant="text" disabled={!!busy} onClick={onClose}>Close</Button></Row>
    <p className="fine" role="status">{busy && !reuse ? 'This can take a few minutes. Stay on this page.' : !chosen.length ? 'Choose at least one topic.' : reuse ? '' : free ? 'The questions and solutions can contain mistakes.' : <>Uses one AI request<Left kind="writes" before=", " />. The questions and solutions can contain mistakes.</>}</p>
    {made && <Notice as="p" role="status"><span>The mock exam is ready, with {some(made.count, 'question')}{!reuse && made.count < made.wanted ? ` instead of ${made.wanted}` : ''}.</span><a href={`#/c/${course.id}/p/${made.id}/1`}>Open it</a></Notice>}
    {error && <p className="bad" role="alert">{error}</p>}
  </Stack>
}
