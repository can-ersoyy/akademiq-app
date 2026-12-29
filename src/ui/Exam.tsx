import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import * as db from '../lib/db'
import { backend } from '../lib/backend'
import { areaOf } from '../lib/match'
import { answerOf, pretty, problemsOf, regionOf, wholeFile, type Problem } from '../lib/course'
import { begin, clockText, drop, elapsed, emptyProblems, fresh, grade, grading, guessMinutes, handIn, left, maxOf, onGrading, PAPER, paperOf, pause, resume, setOwn, timeUp, totalOf, workKey, workPages, writeOn } from '../lib/exam'
import { countUse } from '../lib/clock'
import { note as evidence } from '../lib/log'
import type { AttemptRec, ExamMark, FileRec } from '../lib/types'
import type { PageSpec, Surface } from '../pen/surface'
import { Rich } from './bits'
import { go, useLive } from './hooks'
import { AkaButton } from './Chat'
import { HomeButton } from './Main'
import { SavedMark } from './Saved'
import { TypedAnswer, useTyped, WorkHead } from './TypedAnswer'
import { examTyped } from '../lib/typed'
import { back } from './nav'
import { Looks, ThemeButton } from './Theme'
import { shownOf } from '../lib/translate'
import { Content } from './Reader'
import { Explain } from './Explain'
import { Board, useSplitPane } from './Study'
import { PhoneBottom, PhoneTools, usePhone, type View } from './Phone'
import { Toolbar } from './Toolbar'
import { Button, Dialog, Icon, IconButton, Missing, Notice, Row, Segmented, Stack } from './kit'

const num = (n: number) => n.toLocaleString([], { maximumFractionDigits: 1 })
const day = (t: number) => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })
const mins = (ms: number) => `${Math.max(0, Math.round(ms / 60_000))} min`
const useAttempts = (courseId: string, fileId: string) => useLive(async () => (await db.list('attempt', courseId)).filter(a => !a.deleted && a.file.id === fileId).sort((a, b) => b.startedAt - a.startedAt), ['attempt'], [courseId, fileId])
const status = (a: AttemptRec) => { const l = left(a); return a.state === 'done' ? '' : a.state === 'running' && l > 0 ? `${mins(l)} left${a.since === null ? ', paused' : ''}` : 'Time is up' }

/** Next to an exam in the list of the course. */
export function ExamLink({ file }: { file: FileRec }) {
  const list = useAttempts(file.courseId, file.id), open = list?.find(a => a.state !== 'done'), last = list?.find(a => a.state === 'done')
  const t = last && totalOf(last)
  return <div className="exam-link">{t && !t.open && <span className="fine">Last time {t.percent} %</span>}<a className={'button' + (open ? ' running' : '')} href={open ? `#/c/${file.courseId}/a/${open.id}` : `#/c/${file.courseId}/x/${file.id}`}><Icon name="clock" size={18} />{open ? status(open) : 'Exam mode'}</a></div>
}

export function ExamStart({ courseId, fileId }: { courseId: string; fileId: string }) {
  const file = useLive(() => db.get('file', fileId), ['file'], [fileId])
  const solved = useLive(async () => (await db.list('file', courseId)).some(f => !f.deleted && f.forId === fileId && f.category === 'solution'), ['file'], [courseId, fileId])
  const list = useAttempts(courseId, fileId)
  const [minutes, setMinutes] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  if (!file || !list) return null
  const ps = problemsOf(paperOf(file)), points = ps.reduce((n, p) => n + (p.marker.points ?? 0), 0), open = list.find(a => a.state !== 'done')
  const value = minutes ?? String(guessMinutes(file, list[0])), good = Number(value) >= 1 && Number(value) <= 600
  const start = async () => { setBusy(true); try { const id = await begin(file, Math.round(Number(value))); go(`/c/${courseId}/a/${id}/${encodeURIComponent(ps[0].marker.id)}`, true) } catch { setBusy(false) } }
  return <main className="course">
    <header className="bar"><HomeButton /><IconButton label="Back to the course" icon="back" onClick={() => back(`/c/${courseId}/exams`)} /></header>
    <div className="course-in narrow">
      <h1>{pretty(file.name)}</h1>
      <p>{ps.length} {ps.length === 1 ? 'problem' : 'problems'}{points ? `, ${num(points)} points` : ''}{solved === false ? ', no official solution' : ''}</p>
      {ps.length === 1 && ps[0].index < 0 && <Notice as="p">akademiq did not find the single problems of this exam, so it counts as one.<a href={`#/c/${courseId}/split/${file.id}`}>Mark the problems</a></Notice>}
      {open ? <Notice as="section"><span>You are already writing this exam. {status(open)}.</span><Button variant="primary" onClick={() => go(`/c/${courseId}/a/${open.id}`)}>Continue</Button></Notice>
        : <Stack as="form" onSubmit={e => { e.preventDefault(); if (good && !busy) void start() }}>
          <label className="minutes">Time in minutes<input type="number" inputMode="numeric" min={1} max={600} required value={value} onChange={e => setMinutes(e.target.value)} /></label>
          <ul className="rules"><li>You get fresh paper. Solutions, hints and checks stay hidden until you hand in.</li><li>You can pause. If you leave the exam without pausing, the clock keeps running.</li><li>After the time is up you can write on. That part is orange and counted separately.</li><li>{backend.signedIn() ? 'Then AI gives points for each problem, with one request per problem, and a second one where you wrote on.' : 'Without an account you give yourself the points. Sign in to let AI do it.'}</li></ul>
          <Row><Button variant="primary" disabled={!good || busy}><Icon name="clock" size={18} />Start exam</Button></Row></Stack>}
      {list.some(a => a.state === 'done') && <section><h2>Earlier tries</h2><ul className="files">{list.filter(a => a.state === 'done').map(a => { const t = totalOf(a); return <li key={a.id}><a href={`#/c/${courseId}/a/${a.id}`}>{day(a.startedAt)}<span>{t.open ? `${t.open} not checked yet` : `${num(t.points)} of ${num(t.max)} points, ${t.percent} %`}</span></a></li> })}</ul></section>}
    </div>
  </main>
}

export function ExamPage({ courseId, attemptId, markerId, onAccount }: { courseId: string; attemptId: string; markerId?: string; onAccount: () => void }) {
  const d = useLive(async () => ({ a: await db.get('attempt', attemptId) }), ['attempt'], [attemptId])
  const problems = useMemo(() => (d?.a ? problemsOf(d.a.file) : []), [d?.a?.id, d?.a?.file.sha])
  if (!d) return null
  if (!d.a || d.a.deleted || !problems.length) return <Missing title="This exam is not on this device."><Button onClick={() => go(`/c/${courseId}/exams`)}>Back to the course</Button></Missing>
  if (d.a.state === 'done' && !markerId) return <Result a={d.a} problems={problems} onAccount={onAccount} />
  return <Desk a={d.a} problems={problems} problem={problems.find(p => p.marker.id === markerId) ?? problems[0]} />
}

function Clock({ a, onOver }: { a: AttemptRec; onOver: () => void }) {
  const [, tick] = useState(0)
  const over = useRef(onOver); over.current = onOver
  useEffect(() => {
    if (a.since === null) return
    const look = () => { tick(n => n + 1); if (a.state === 'running' && left(a) <= 0) over.current() }
    look()
    const t = setInterval(look, 500)
    return () => clearInterval(t)
  }, [a.since, a.state, a.used, a.minutes])
  const l = left(a)
  return <span className={'clock' + (a.state === 'late' ? ' late' : l < 5 * 60_000 ? ' soon' : '')} role="timer" aria-label={a.state === 'late' ? 'Time over the limit' : 'Time left'}>{clockText(a.state === 'late' ? Math.min(l, -1000) : Math.max(0, l))}</span>
}

function Desk({ a, problems, problem }: { a: AttemptRec; problems: Problem[]; problem: Problem }) {
  const review = a.state === 'done', { marker } = problem, at = problems.indexOf(problem), id = a.id
  const to = (p: Problem) => `/c/${a.courseId}/a/${id}/${encodeURIComponent(p.marker.id)}`
  const [tab, setTab] = useState(review ? 'mark' : 'problem')
  const phone = usePhone(), [view, setView] = useState<View>('problem'), [menu, setMenu] = useState(false)
  const [over, setOver] = useState(() => a.state === 'running' && left(a) <= 0)
  const [ask, setAsk] = useState<'' | 'list' | 'hand'>('')
  const [empty, setEmpty] = useState<Set<string> | null>(null)
  const [ref, setRef] = useState<{ key: string; pages: PageSpec[] | null; note?: string }>({ key: '', pages: null })
  const [surfaces, setSurfaces] = useState<{ left: Surface | null; right: Surface | null }>({ left: null, right: null })
  const [focus, setFocus] = useState<'left' | 'right'>('right')
  const [hist, setHist] = useState({ left: { undo: false, redo: false }, right: { undo: false, redo: false } })
  const [original, setOriginal] = useState<boolean | null>(null)
  const { part, box, grip } = useSplitPane()
  const extra = useLive(async () => {
    const [t, files] = await Promise.all([db.get('typeset', problem.key), db.list('file', a.courseId)])
    const shown = await shownOf(await db.get('course', a.courseId))
    return { shown, typeset: t?.sha === a.file.sha && (!t.area || t.area === areaOf(a.file, problem.index)) ? shown.typeset(t) : undefined, solution: files.find(f => !f.deleted && f.forId === a.file.id && f.category === 'solution' && f.mime === 'application/pdf') }
  }, ['typeset', 'file', 'course', 'translation'], [problem.key, a.file.sha])
  const typed = useTyped(examTyped(id, marker.id), `e:${id}:${marker.id}:w:`), { typing } = typed
  const covered = !review && (over || a.state === 'up' || a.since === null)
  // For the study coach, as on the study page.
  useEffect(() => { if (!covered && !review) return countUse(s => evidence(a.courseId, problem.key, 'sec', s)) }, [covered, review, a.courseId, problem.key])
  const solved = review && tab === 'solution'
  useEffect(() => { if (solved) evidence(a.courseId, problem.key, 'see') }, [solved, a.courseId, problem.key])
  // The paper is gone from the screen by now, so its last stroke is already saved.
  useEffect(() => { if (over && a.state === 'running') void timeUp(id) }, [over, a.state, id])
  useEffect(() => { if (a.state !== 'running') setOver(false) }, [a.state])
  useEffect(() => { setOriginal(null); setView('problem') }, [problem.key])
  useEffect(() => { if (ask) { setEmpty(null); void emptyProblems(a).then(l => setEmpty(new Set(l.map(p => p.marker.id))), () => {}) } }, [ask])

  const solution = review ? extra?.solution : undefined
  useEffect(() => {
    let live = true
    const key = `${id}|${problem.key}|${tab}|${solution?.sha}`
    const load = async (): Promise<{ pages: PageSpec[] | null; note?: string }> => {
      if (tab === 'problem') return { pages: fresh(a, await regionOf(a.file, problem.index)) }
      if (tab === 'sheet') return { pages: fresh(a, await wholeFile(a.file)) }
      if (tab === 'solution' && solution) { const own = await answerOf(problem, solution); return own ? { pages: own } : { pages: await wholeFile(solution), note: 'This problem was not found in the solution. Here is the whole file.' } }
      return { pages: null }
    }
    load().then(r => { if (live) setRef({ key, ...r }) }, e => { if (live) setRef({ key, pages: null, note: e.message }) })
    return () => { live = false }
  }, [tab, problem.key, solution?.sha, id])

  const [count, setCount] = useState({ key: problem.key, n: 1 })
  const n = count.key === problem.key ? count.n : 1
  const grow = useCallback((want: number) => setCount(c => ({ key: problem.key, n: Math.max(c.key === problem.key ? c.n : 1, want) })), [problem.key])
  useEffect(() => { let live = true; const run = () => void workPages(a, marker.id).then(u => { if (live) grow(review ? u : u + 1) }); run(); const off = db.onChange((k, i) => { if (k === 'ink' && i.startsWith(`e:${id}:${marker.id}:w:`)) run() }); return () => { live = false; off() } }, [id, marker.id, grow, review])
  const work = useMemo<PageSpec[]>(() => Array.from({ length: n }, (_, i) => ({ ...PAPER, key: workKey(a, marker.id, i) })), [n, id, marker.id])
  const wrote = (key: string) => { if (key.includes(':w:')) grow(Number(key.split(':').pop()) + 2) }

  const side = (phone ? view === 'problem' : focus === 'left') && surfaces.left ? 'left' : 'right', target = side === 'right' && typing ? null : surfaces[side]
  const t = extra?.typeset, text = tab === 'problem' ? t?.text : tab === 'solution' && solution && t?.solutionSha === solution.sha ? t.solution : ''
  const reading = !!text && !(original ?? t!.doubt), max = maxOf(a).get(marker.id)!
  const tabs = [...(review ? [['mark', 'Result']] : []), ['problem', 'Problem'], ['sheet', 'Whole exam'], ...(solution ? [['solution', 'Solution']] : [])]
  const finish = async () => { await handIn(id); setAsk(''); go(`/c/${a.courseId}/a/${id}`, true); if (backend.signedIn()) void grade(id) }
  const undoing = { canUndo: !!target && hist[side].undo, canRedo: !!target && hist[side].redo, onUndo: () => target?.undo(), onRedo: () => target?.redo() }
  // After the last problem of a result there is always a way on.
  const end = review && at === problems.length - 1 && <button className="end" onClick={() => back(`/c/${a.courseId}/a/${id}`)}>Back to the result</button>
  const list = <button className="pos" disabled={covered || (review && !phone)} aria-label={`Problem ${at + 1} of ${problems.length}. Show all`} onClick={() => setAsk('list')}>{at + 1} / {problems.length}</button>
  return <main className={'study exam' + (phone ? ' phone' : '')}>
    <header className="bar">
      <HomeButton alone />
      <IconButton label={review ? 'Back to the result' : 'Back to the course'} icon="back" onClick={() => back(review ? `/c/${a.courseId}/a/${id}` : `/c/${a.courseId}/exams`)} />
      <div className="where"><h1>{covered ? pretty(a.file.name) : `${marker.label} ${extra?.shown.marker(a.file, marker) ?? marker.title}`}</h1><span>{covered ? 'Exam mode' : `${pretty(a.file.name)}, ${num(max)} points`}</span>{!review && <SavedMark />}</div>
      {!phone && <><IconButton label="Previous problem" icon="back" disabled={at < 1 || covered} onClick={() => go(to(problems[at - 1]), true)} />
      {list}
      {end || <IconButton label="Next problem" icon="next" disabled={at >= problems.length - 1 || covered} onClick={() => go(to(problems[at + 1]), true)} />}<ThemeButton /></>}
      {review && <AkaButton courseId={a.courseId} />}
      {!review && <><Clock a={a} onOver={() => setOver(true)} />
        <IconButton className="pause" label="Pause" icon="pause" disabled={covered} onClick={() => void pause(id)} />
        {!phone && !over && a.state !== 'up' && <Button variant="primary" onClick={() => setAsk('hand')}>Hand in</Button>}</>}
      {phone && !covered && <IconButton label="More" icon="more" onClick={() => setMenu(true)} />}
    </header>
    {covered ? <div className="cover">{over || a.state === 'up' ? <><h2>Time is up</h2><p>What you wrote until now is saved as your result in time. You can write on: that part turns orange and gets its own total.</p><Row><Button variant="primary" disabled={over} onClick={() => void finish()}>Hand in</Button><Button disabled={over} onClick={() => void writeOn(id)}>Write on</Button></Row></>
      : <><h2>Paused</h2><p>{left(a) > 0 ? `${clockText(left(a))} left. The exam is hidden until you go on.` : 'The exam is hidden until you go on.'}</p><Row><Button variant="primary" onClick={() => void resume(id)}>Go on</Button></Row></>}</div>
      : <>
        {!review && !phone && <Toolbar {...undoing} onFit={() => { surfaces.left?.fit(); surfaces.right?.fit() }} />}
        <div className="panes" ref={box}>
          <section className={'pane' + (phone && view === 'work' ? ' off' : '')} style={{ flexBasis: `${part}%` }}>
            <nav className="pane-tabs" aria-label="What to show next to the paper">{tabs.map(([k, name]) => <Button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{name}</Button>)}</nav>
            {text && (!phone || t!.doubt) && <div className="pane-tools"><Segmented><Button aria-pressed={reading} onClick={() => setOriginal(false)}>Text</Button><Button aria-pressed={!reading} onClick={() => setOriginal(true)}>Original</Button></Segmented>{t!.doubt && <span className="fine">The text may be incomplete. Compare it with the original.</span>}</div>}
            {reading && <div className="read"><Explain key={tab} place={`${problem.key}/${tab}`} where={{ courseId: a.courseId, title: `${marker.label} ${marker.title}`.trim(), problem: tab === 'problem' }} edit={{ kind: 'typeset', part: tab === 'problem' ? 'text' : 'solution', id: problem.key, courseId: a.courseId, title: `${marker.label} ${marker.title}`.trim(), exact: true }}><Content text={text} images={t!.images} course={a.courseId} /></Explain></div>}
            {tab === 'mark' && <div className="read"><Mark mark={a.marks[marker.id]} max={max} own={a.own?.[marker.id]} /></div>}
            {ref.note && !reading && tab !== 'mark' && <p className="pane-note">{ref.note}</p>}
            {!reading && tab !== 'mark' && <Board label={tab === 'solution' ? 'Pages of the solution' : 'Pages of the exam'} locked={review} late={a.state === 'late'} pages={ref.pages} resetKey={ref.key} courseId={a.courseId} onReady={s => setSurfaces(x => ({ ...x, left: s }))} onFocus={() => setFocus('left')} onHistory={v => setHist(x => ({ ...x, left: v }))} onWrote={wrote} />}
          </section>
          {!phone && grip}
          <section className={'pane work' + (phone && view === 'problem' ? ' off' : '')}>{(!review || typed.text.trim()) && <WorkHead answer={typed} inked={review ? typed.paper : n > 1} locked={review} />}{review && a.frozen && !typing && <p className="pane-note">Orange was written after the time was up.</p>}<div className={'work-body' + (typing ? ' typing' : '')}><Board label="Your paper" locked={review} late={a.state === 'late'} pages={work} resetKey={problem.key} courseId={a.courseId} onReady={s => setSurfaces(x => ({ ...x, right: s }))} onFocus={() => setFocus('right')} onHistory={v => setHist(x => ({ ...x, right: v }))} onWrote={wrote} />{typing && <TypedAnswer key={typed.id} answer={typed} courseId={a.courseId} locked={review} frozen={a.frozen} />}</div></section>
        </div>
        {phone && <PhoneBottom view={view} onView={setView} tools={!review && (view === 'work' ? !typing : !reading && tab !== 'mark') && <PhoneTools paper={view === 'work'} {...undoing} onFit={() => target?.fit()} />}>{list}{!review && <Button variant="primary" onClick={() => setAsk('hand')}>Hand in</Button>}</PhoneBottom>}
        {menu && <Dialog title={`${marker.label} ${marker.title}`} onClose={() => setMenu(false)}>
          <div className="menu-step"><Button disabled={at < 1} onClick={() => { setMenu(false); go(to(problems[at - 1]), true) }}><Icon name="back" size={18} />Previous</Button><span className="pos">{at + 1} of {problems.length}</span>{end || <Button disabled={at >= problems.length - 1} onClick={() => { setMenu(false); go(to(problems[at + 1]), true) }}>Next<Icon name="next" size={18} /></Button>}</div>
          {text && <Button onClick={() => { setOriginal(reading); setView('problem'); setMenu(false) }}>{reading ? 'Show the original page' : 'Show as text'}</Button>}
          <Looks />
        </Dialog>}</>}
    {ask && <Dialog title={ask === 'hand' ? 'Hand in the exam?' : 'All problems'} onClose={() => setAsk('')}>
      {ask === 'hand' && a.state === 'running' && <p>{clockText(Math.max(0, left(a)))} left.</p>}
      <div className="chips">{problems.map(p => <button key={p.key} className={'chip ' + (empty && !empty.has(p.marker.id) ? 'started' : '')} title={p.marker.title} onClick={() => { setAsk(''); go(to(p), true) }}>{p.marker.label || 'All'}</button>)}</div>
      <p className="fine">{!empty ? 'Looking at your work' : empty.size ? `Blue: you wrote something. ${empty.size} still empty.` : 'You wrote something for every problem.'}</p>
      {ask === 'hand' && <Row><Button variant="primary" onClick={() => void finish()}>Hand in</Button><Button onClick={() => setAsk('')}>Keep writing</Button></Row>}
    </Dialog>}
  </main>
}

function Mark({ mark, max, own }: { mark?: ExamMark; max: number; own?: number | null }) {
  if (!mark) return <><p>{own != null ? `You gave yourself ${num(own)} of ${num(max)} points.` : 'Not checked yet.'}</p></>
  const m = mark.late ?? mark
  return <>
    <p className="score">{num(own ?? mark.points)} of {num(max)} points{own != null && ' (your own)'}</p>
    {own != null && <p>The AI gave {num(mark.points)}.</p>}
    {mark.late && <p>{num(mark.late.points)} points with what you wrote after the time was up. The feedback is about everything you wrote.</p>}
    {m.empty ? <p>You wrote nothing for this problem.</p> : <Rich text={m.summary} />}
    {m.good.length > 0 && <section><h3>What is good</h3><ul className="goods">{m.good.map((g, i) => <li key={i}><Rich inline text={g} /></li>)}</ul></section>}
    {m.wrong.length > 0 && <section><h3>What to fix</h3><ol className="wrongs">{m.wrong.map((w, i) => <li key={i}><Rich text={w.what} />{w.fix && <div className="fix"><Rich text={w.fix} /></div>}</li>)}</ol></section>}
    {!m.empty && <p className="fine">{m.official ? 'Compared with the official solution.' : 'There is no official solution, so the AI judged on its own.'} AI points are an estimate. Model: {m.model}</p>}
  </>
}

function Result({ a, problems, onAccount }: { a: AttemptRec; problems: Problem[]; onAccount: () => void }) {
  const g = useSyncExternalStore(onGrading, grading), t = totalOf(a), max = maxOf(a), mine = g.id === a.id
  const [sure, setSure] = useState(false)
  const unchecked = problems.filter(p => !a.marks[p.marker.id]).length, guessed = problems.some(p => !p.marker.points), late = t.late !== t.points || problems.some(p => a.marks[p.marker.id]?.late)
  const over = elapsed(a) - a.minutes * 60_000
  return <main className="course">
    <header className="bar"><HomeButton /><IconButton label="Back to the course" icon="back" onClick={() => back(`/c/${a.courseId}/exams`)} /><span className="grow" /><AkaButton courseId={a.courseId} /></header>
    <div className="course-in stats">
      <h1>{pretty(a.file.name)}</h1>
      <dl className="tiles">
        <div><dt>{t.open ? 'Points so far' : 'Your result in time'}</dt><dd><b>{num(t.points)} of {num(t.max)}</b><span>{t.open ? `${t.open} of ${problems.length} problems not checked yet` : `${t.percent} %`}</span></dd></div>
        {late && <div><dt>With the extra time</dt><dd><b>{num(t.late)} of {num(t.max)}</b><span>{Math.round((100 * t.late) / t.max)} %</span></dd></div>}
        <div><dt>Time used</dt><dd><b>{mins(Math.min(elapsed(a), a.minutes * 60_000))}</b><span>of {a.minutes} min{over >= 30_000 ? `, then ${mins(over)} more` : ''}{a.pauses ? `, ${a.pauses} ${a.pauses === 1 ? 'pause' : 'pauses'}` : ''}</span></dd></div>
      </dl>
      {unchecked > 0 && <section className="writer"><div><h2>{mine ? 'AI is checking your exam' : 'Not everything is checked yet'}</h2>
        {mine ? <p role="status">{g.until ? `The AI models are busy. Continues at ${new Date(g.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : `${g.label}.`} Keep akademiq open until this finishes.</p> : g.id ? <p>Another exam is being checked right now.</p> : backend.signedIn() ? <p className={g.note ? 'bad' : ''}>{g.note || 'AI can give points for the rest, or you enter your own below.'}</p> : <p>Sign in to let AI give points, or enter your own below.</p>}</div>
        {!g.id && (backend.signedIn() ? <Button variant="primary" onClick={() => void grade(a.id)}>Check with AI</Button> : <Button variant="primary" onClick={onAccount}>Sign in</Button>)}</section>}
      <section><h2>Problems</h2><p className="fine">AI points are an estimate. Compare with the solution and enter your own points where you disagree.{guessed && ' Some problems have no points in the exam, so they count like the average of the others.'}</p>
        <ul className="marks">{problems.map(p => { const id = p.marker.id, m = a.marks[id], own = a.own?.[id]; return <li key={id}>
          <a href={`#/c/${a.courseId}/a/${a.id}/${encodeURIComponent(id)}`}><b>{p.marker.label} {p.marker.title}</b><span>{m?.empty ? 'Nothing written' : m ? <Rich inline text={(m.late ?? m).summary} /> : own != null ? 'Your own points' : 'Not checked yet'}</span></a>
          <span className="given">{m ? num(m.points) : '–'}{m?.late && <small> then {num(m.late.points)}</small>} <small>of {num(max.get(id)!)}</small></span>
          <OwnPoints key={String(own)} value={own} max={max.get(id)!} name={`Your points for ${p.marker.label || 'this exam'}`} onSet={v => void setOwn(a.id, id, v)} /></li> })}</ul></section>
      <p className="fine">Written on {day(a.startedAt)}. Open a problem to see your pages next to the solution.</p>
      <Row><Button onClick={() => go(`/c/${a.courseId}/x/${a.file.id}`)}>Write it again</Button>{!sure ? <Button variant="danger" disabled={mine} onClick={() => setSure(true)}>Delete this try</Button> : <><Button variant="danger" onClick={() => void drop(a.id).then(() => go(`/c/${a.courseId}/exams`, true))}>Really delete it</Button><Button onClick={() => setSure(false)}>Keep it</Button></>}</Row>
    </div>
  </main>
}

function OwnPoints({ value, max, name, onSet }: { value?: number | null; max: number; name: string; onSet: (v: number | null) => void }) {
  const [v, setV] = useState(value == null ? '' : String(value))
  const save = () => { const n = v.trim() === '' ? null : Math.min(max, Math.max(0, Number(v))); if (n !== null && !Number.isFinite(n)) return setV(value == null ? '' : String(value)); if (n !== (value ?? null)) onSet(n); else setV(n === null ? '' : String(n)) }
  return <input type="number" inputMode="decimal" min={0} max={max} step={0.5} placeholder="Own" aria-label={name} value={v} onChange={e => setV(e.target.value)} onBlur={save} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur() }} />
}
