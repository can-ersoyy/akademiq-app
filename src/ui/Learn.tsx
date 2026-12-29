import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { backend } from '../lib/backend'
import { aiError } from '../lib/check'
import * as db from '../lib/db'
import { isRight, type Pick } from '../lib/quiz'
import { makeAllSteps, makeSteps, makingAllOf, makingOf, makingVersion, NOWHERE, onMaking, openPart, partsOf, prepare, readSteps, savePlace, screensOf, stepsId, stopAllSteps, type Making, type Part } from '../lib/steps'
import { PASTE, PASTE_NAME } from '../lib/paste'
import { readStepsBatch, stepsBatchFile, stepsBatchPrompt } from '../lib/pasteBatch'
import { syncSoon } from '../lib/sync'
import type { CourseRec, LessonRec, StepQuestion, StepsRec, Topic } from '../lib/types'
import { ownFor } from '../lib/own'
import { Rich } from './bits'
import { Explain } from './Explain'
import { go, useLive } from './hooks'
import { HomeButton } from './Main'
import { back } from './nav'
import { Left } from './Quota'
import { Content } from './Reader'
import { modelName, PickModel } from './Which'
import './learn.css'
import './quiz.css'
import { Button, ButtonLink, Dialog, Icon, IconButton, Meter, Missing, Notice, Row } from './kit'

const useMaking = (id: string): Making | undefined => { useSyncExternalStore(onMaking, makingVersion); return makingOf(id) }
const useMakingAll = (courseId: string, topicId: string) => { useSyncExternalStore(onMaking, makingVersion); return makingAllOf(courseId, topicId) }
const canMake = () => backend.signedIn() || !!ownFor('steps')?.startsWith('ollama:')
const linkOf = (courseId: string, topicId: string, n?: number) => `/c/${courseId}/learn/${encodeURIComponent(topicId)}${n === undefined ? '' : `/${n + 1}`}`

/** The way from the text of a topic to learning it step by step. */
export function LearnCard({ course, topic }: { course: CourseRec; topic: Topic }) {
  const d = useLive(async () => { const lesson = await db.get('lesson', `${course.id}/${topic.id}`); return { parts: lesson && !lesson.missing?.length ? partsOf(lesson, topic) : [], made: (await db.list('steps', course.id)).filter(s => s.topicId === topic.id) } }, ['lesson', 'steps'], [course.id, topic])
  if (!d?.parts.length || (!d.made.length && (!canMake() || course.archived))) return null
  const done = d.made.filter(s => s.place?.done).length
  return <a className="learn-card" href={'#' + linkOf(course.id, topic.id)}><Icon name="layers" /><span><b>Learn step by step</b><span>{done ? `${done} of ${d.parts.length} ${d.parts.length === 1 ? 'lesson' : 'lessons'} finished` : 'Short explanations, each followed by a few questions'}</span></span><Icon name="next" size={18} /></a>
}

function saveBlob(blob: Blob, name: string) { const a = document.createElement('a'), url = URL.createObjectURL(blob); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000) }

function BatchStepsDialog({ course, topic, lesson, parts, onClose }: { course: CourseRec; topic: Topic; lesson: LessonRec; parts: Part[]; onClose: () => void }) {
  const [pasted, setPasted] = useState(''), [copied, setCopied] = useState(''), [error, setError] = useState(''), [busy, setBusy] = useState(false)
  const promptText = stepsBatchPrompt(course, topic.title, parts)
  const reading = pasted.trim() ? readStepsBatch(pasted, parts.map(p => p.n), course.lang) : null
  const matched = reading?.lessons.length ?? 0
  const download = () => { setError(''); saveBlob(stepsBatchFile(course, topic.title, parts), stepsBatchFile(course, topic.title, parts).name); setCopied('file') }
  const copy = async () => { setError(''); try { await navigator.clipboard.writeText(promptText); setCopied('prompt') } catch { setError('This browser did not allow copying. Save the file instead.') } }
  const apply = async () => {
    if (!reading?.lessons.length) return
    setBusy(true); setError('')
    try {
      let saved = 0
      for (const l of reading.lessons) {
        const part = parts.find(p => p.n === l.part)
        if (!part) continue
        const got = readSteps(l.text, l.cut)
        if (!got.steps.length) continue
        await db.put('steps', { id: stepsId(course.id, topic.id, part.n), courseId: course.id, topicId: topic.id, title: part.title, sig: part.sig, steps: got.steps, takeaway: got.takeaway, images: lesson.images, checked: false, model: PASTE_NAME, at: Date.now() })
        saved++
      }
      if (!saved) { setError('No usable lessons were found in this JSON.'); return }
      syncSoon(); onClose()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save the lessons.') } finally { setBusy(false) }
  }
  return <Dialog title={`Create ${parts.length} ${parts.length === 1 ? 'lesson' : 'lessons'} with your chatbot`} wide onClose={onClose}>
    <div className="paste">
      <p className="fine">One prompt creates all {parts.length} lessons — and tells your chatbot to spawn one subagent per lesson if it supports subagents. Answers from your own chatbot are not double-checked automatically.</p>
      <ol className="paste-steps">
        <li><h3>Send the task to your chatbot</h3>
          <Row><Button variant="primary" onClick={download}>Save as a file</Button><Button onClick={() => void copy()}>{copied === 'prompt' ? 'Copied' : 'Copy prompt'}</Button></Row>
          {copied === 'file' && <p className="fine" role="status">Attach the file in your chatbot and send it.</p>}</li>
        <li><h3>Paste the combined JSON answer</h3>
          <label>Answer of the chatbot<textarea rows={5} value={pasted} spellCheck={false} placeholder="Paste the ```json block containing all lessons" onChange={e => setPasted(e.target.value)} /></label></li>
      </ol>
      {error && <p className="bad" role="alert">{error}</p>}
      {reading && reading.is === 'none' && <Notice error role="alert">Could not find any matching lessons in this JSON yet. Make sure it includes a <code>lessons</code> array with each exact <code>part</code> number.</Notice>}
      {reading && matched > 0 && <Notice role="status">Found {matched} of {parts.length} lessons{reading.is === 'cut' ? ' (partial — you can save what is here now)' : ''}.</Notice>}
      <Row><Button variant="primary" disabled={busy || !matched} onClick={() => void apply()}>{busy ? 'Saving…' : matched ? `Save ${matched} ${matched === 1 ? 'lesson' : 'lessons'}` : 'Save lessons'}</Button><Button variant="text" onClick={onClose}>Cancel</Button></Row>
    </div>
  </Dialog>
}

export function Learn({ courseId, topicId, part, onAccount }: { courseId: string; topicId: string; /** Counts from 1. Missing: the list of lessons. */ part?: string; onAccount: () => void }) {
  const [pickAll, setPickAll] = useState(false), [batchPaste, setBatchPaste] = useState(false), batch = useMakingAll(courseId, topicId)
  const d = useLive(async () => {
    const [course, plan, lesson, all] = await Promise.all([db.get('course', courseId), db.get('plan', courseId), db.get('lesson', `${courseId}/${topicId}`), db.list('steps', courseId)])
    return { course, topic: plan?.topics.find(t => t.id === topicId), lesson, made: new Map(all.filter(s => s.topicId === topicId).map(s => [s.id, s])) }
  }, ['course', 'plan', 'lesson', 'steps'], [courseId, topicId])
  if (!d) return null
  const { course, topic, lesson, made } = d, home = `/c/${courseId}/t/${encodeURIComponent(topicId)}`
  if (!course || !topic || !lesson) return <Missing title="There is no text for this topic yet."><Button onClick={() => go(topic ? home : `/c/${courseId}`)}>Back</Button></Missing>
  const parts = partsOf(lesson, topic), at = part ? parts[Number(part) - 1] : undefined
  if (at) return <Lesson key={at.n} course={course} topic={topic} lesson={lesson} parts={parts} part={at} rec={made.get(stepsId(courseId, topicId, at.n))} onAccount={onAccount} />
  const missing = parts.filter(p => { const r = made.get(stepsId(courseId, topicId, p.n)); return !r || r.sig !== p.sig })
  const allLabel = missing.length === parts.length ? 'Create all lessons' : `Create remaining ${missing.length === 1 ? 'lesson' : `${missing.length} lessons`}`
  const startAll = (model?: string) => {
    setPickAll(false)
    if (model === PASTE || ownFor('steps', model) === PASTE) { setBatchPaste(true); return }
    if (!canMake() && !model) onAccount(); else void makeAllSteps(course, topic, lesson, missing, model)
  }
  return <main className="course"><header className="bar"><HomeButton /><IconButton label="Back to the topic" icon="back" onClick={() => back(home)} /><span className="grow" /></header>
    <div className="lesson"><h1>{topic.title}</h1><p className="lead">Learn this topic in short lessons. Each one explains a little and then asks about it.</p>
      {batch && <Notice as="p" role="status"><span>Creating lessons: {batch.done + 1} of {batch.total}. You can leave this page, it goes on.</span><Button onClick={() => stopAllSteps(courseId, topicId)}>Stop</Button></Notice>}
      <ol className="learn-list">{parts.map(p => { const id = stepsId(courseId, topicId, p.n), r = made.get(id), m = makingOf(id), n = r ? screensOf(r, []).length : 0, pl = r?.place; const status = m && 'at' in m ? (m.at === 'write' ? 'Being made…' : 'Checking questions…') : m && 'error' in m ? 'Could not be made' : pl?.done ? 'Finished' : pl?.i ? `Continue at ${Math.min(pl.i + 1, n)} of ${n}` : r ? `${n} short screens` : 'Is made when you open it'; return <li key={p.n}><a href={'#' + linkOf(courseId, topicId, p.n)}><span className={'learn-dot' + (pl?.done ? ' done' : '')}>{pl?.done ? <Icon name="check" size={18} /> : p.n + 1}</span><span><b><Rich text={p.title} inline /></b><span className="fine">{status}</span></span></a></li> })}</ol>
      <p className="fine">AI makes each lesson once from the text of the topic, with two requests<Left kind="writes" before=", " />. The answers are checked on this device, without AI.</p>
      <Row>{canMake() && !course.archived && missing.length > 0 && !batch && <Button variant="primary" onClick={() => setPickAll(true)}>{allLabel}</Button>}<ButtonLink href={'#' + home}>Read the whole text instead</ButtonLink></Row></div>
    {pickAll && <Dialog title={allLabel} onClose={() => setPickAll(false)}><PickModel verb={allLabel} kind="writes" cloudOnly note={`Creates ${missing.length} ${missing.length === 1 ? 'lesson' : 'lessons'} with this model. Uses two requests per lesson for cloud models, or one combined prompt (with subagent instructions) for your own chatbot.`} onPick={how => startAll(how.model)} /></Dialog>}
    {batchPaste && <BatchStepsDialog course={course} topic={topic} lesson={lesson} parts={missing} onClose={() => setBatchPaste(false)} />}</main>
}

function Lesson({ course, topic, lesson, parts, part, rec, onAccount }: { course: CourseRec; topic: Topic; lesson: LessonRec; parts: Part[]; part: Part; rec?: StepsRec; onAccount: () => void }) {
  const id = stepsId(course.id, topic.id, part.n), making = useMaking(id), [pick, setPick] = useState(false), busy = !!making && 'at' in making, list = linkOf(course.id, topic.id)
  const make = (model?: string) => { setPick(false); if (!canMake() && !model) onAccount(); else void makeSteps(course, topic, lesson, part, model) }
  // Opening a lesson makes it. After a mistake the person decides.
  const begun = useRef(false)
  useEffect(() => { if (!begun.current && !rec && !making && canMake() && !course.archived && navigator.onLine) { begun.current = true; void openPart(course, topic, lesson, part) } })
  const old = !!rec && rec.sig !== part.sig
  return <main className="course"><header className="bar"><HomeButton /><IconButton label="Back to the lessons" icon="back" onClick={() => back(list)} /><div className="where"><h1><Rich text={part.title} inline /></h1><span>{topic.title}</span></div></header>
    <div className="lesson quiz learn">
      {busy && <Notice as="p" role="status">{making.at === 'write' ? 'AI is making this lesson from your text.' : 'AI solves all questions again to find mistakes.'} {rec ? 'You can go on with the old one meanwhile.' : 'This takes a minute or two. You can leave this page, it goes on.'}</Notice>}
      {making && 'error' in making && <Notice error role="alert">{aiError(making.error)}</Notice>}
      {old && !busy && <Notice as="p"><span>The text of this topic has changed since this lesson was made.</span>{canMake() && !course.archived && <Button onClick={() => make()}>Make it anew</Button>}</Notice>}
      {rec ? <Run key={rec.at} rec={rec} last={part.n === parts.length - 1} onNear={() => { const next = parts[part.n + 1]; if (next && !course.archived) prepare(course, topic, lesson, next) }} next={parts[part.n + 1] && linkOf(course.id, topic.id, part.n + 1)} home={list} topic={topic} edit={!course.archived} />
        : !busy && (canMake() ? <Row><Button variant="primary" onClick={() => make()}>{making ? 'Try again' : 'Make this lesson'}</Button><Button onClick={() => setPick(true)}>Choose a model</Button></Row> : <><p>Sign in to let AI make this lesson.</p><Row><Button variant="primary" onClick={onAccount}>Sign in</Button></Row></>)}
      {rec && <p className="fine">Made by AI from your text ({modelName(rec.model)}){rec.checked ? ', which solved every question a second time' : ', not checked a second time'}. It can still contain mistakes.{canMake() && !course.archived && !busy && <> <Button variant="text" onClick={() => setPick(true)}>Make a new version</Button></>}</p>}
    </div>
    {pick && <Dialog title={rec ? 'Make a new version' : 'Choose a model'} onClose={() => setPick(false)}><PickModel verb="Make lesson" kind="writes" cloudOnly note={rec ? 'The new version replaces this one, and you start it from the beginning. Uses two requests.' : 'Uses two requests.'} onPick={how => make(how.model)} /></Dialog>}
  </main>
}

function Run({ rec, last, onNear, next, home, topic, edit }: { rec: StepsRec; edit: boolean; last: boolean; /** The end is near: the next lesson can be prepared. */ onNear: () => void; next?: string; home: string; topic: Topic }) {
  const [place, setPlace] = useState(rec.place ?? { ...NOWHERE, at: 0 }), box = useRef<HTMLDivElement>(null), moved = useRef(false)
  const list = screensOf(rec, place.missed), i = Math.min(place.i, list.length), at = list[i]
  const move = (i: number, missed = place.missed) => { const p = { i, missed, ...(place.done ? { done: place.done } : i >= screensOf(rec, missed).length ? { done: Date.now() } : {}) }; moved.current = true; setPlace({ ...p, at: Date.now() }); void savePlace(rec.id, rec.at, p) }
  useEffect(() => { if (moved.current) { box.current?.focus({ preventScroll: true }); scrollTo(0, 0) } }, [i])
  const near = i * 2 >= list.length
  useEffect(() => { if (near) onNear() /* eslint-disable-next-line */ }, [near])
  const step = at && rec.steps[at.s], text = (s: number) => <Explain place={`${rec.id}/step${s}`} where={{ courseId: rec.courseId, title: topic.title }}><Content text={rec.steps[s].text} images={rec.images} course={rec.courseId} edit={edit} /></Explain>
  return <><div className="quiz-top"><IconButton label="Back one screen" icon="back" disabled={i < 1} onClick={() => move(i - 1)} /><Meter percent={(100 * i) / list.length} /><span className="pos">{at ? `${i + 1} / ${list.length}` : 'Finished'}</span></div>
    <div ref={box} tabIndex={-1} className="learn-box">
      {!at ? <><h2>To remember</h2><p className="learn-end"><Rich text={rec.takeaway || topic.summary} inline /></p><Row>{next && <ButtonLink className="main-link" href={'#' + next}>Next lesson</ButtonLink>}{last && <ButtonLink className="main-link" href={'#' + home}>All lessons</ButtonLink>}<Button onClick={() => move(0, [])}>Start again</Button></Row></>
        : at.q < 0 ? <><h2><Rich text={step!.title} inline /></h2>{text(at.s)}<Row><Button variant="primary" onClick={() => move(i + 1)}>{step!.questions.length ? 'Continue to the questions' : 'Continue'}</Button></Row></>
          : <Question key={i} q={step!.questions[at.q]} again={at.again} onMiss={() => { const k = `${at.s}.${at.q}`; if (!at.again && !place.missed.includes(k)) { const missed = [...place.missed, k]; setPlace({ ...place, missed }); void savePlace(rec.id, rec.at, { i, missed, done: place.done }) } }} onNext={() => move(i + 1)}>
            <details className="learn-text"><summary>Read again: {step!.title || 'the explanation'}</summary>{text(at.s)}</details></Question>}
    </div></>
}

function Question({ q, again, onMiss, onNext, children }: { q: StepQuestion; again?: boolean; onMiss: () => void; onNext: () => void; children: React.ReactNode }) {
  const [pick, setPick] = useState<Pick | undefined>(), [tries, setTries] = useState(0), [out, setOut] = useState<number[]>([]), [hint, setHint] = useState(false), [end, setEnd] = useState<'' | 'right' | 'shown'>('')
  const list = Array.isArray(pick) ? pick : [], many = q.type === 'many', options = q.type === 'true' ? ['True', 'False'] : q.options, typed = q.type === 'number' || q.type === 'word', ready = isRight(q, pick) !== null
  const show = () => { setEnd('shown'); onMiss() }
  const check = () => {
    if (end) { onNext(); return }
    if (!ready) return
    if (isRight(q, pick)) { setEnd('right'); return }
    onMiss()
    // Of two possible answers, the second try would be no question any more.
    if (tries || q.type === 'true') { setEnd('shown'); return }
    setTries(1); if (!many && !typed) { setOut([...out, ...list]); setPick(undefined) }
  }
  return <form onSubmit={e => { e.preventDefault(); check() }}>
    {again && <p className="fine">Once more, because it did not work the first time.</p>}
    <div className="quiz-q"><Rich text={q.q} />{many && !end && <p className="fine">Several answers can be right.</p>}</div>
    {typed ? <label>{q.type === 'number' ? 'Your result, such as 2.5 or 3/4' : 'Your answer'}<input autoComplete="off" autoCapitalize="off" spellCheck={false} readOnly={!!end} value={typeof pick === 'string' ? pick : ''} onChange={e => setPick(e.target.value)} /></label>
      : <div className="quiz-options" role={many ? 'group' : 'radiogroup'} aria-label="Answers">{options!.map((o, k) => { const on = list.includes(k), right = q.right!.includes(k), gone = out.includes(k), said = (end || gone) && q.each?.[k]; return <label key={k} className={'quiz-option' + (on ? ' on' : '') + (end ? (right ? ' right' : on || gone ? ' wrong' : '') : gone ? ' wrong' : '')}><input type={many ? 'checkbox' : 'radio'} name="answer" checked={on} disabled={!!end || gone} onChange={() => setPick(many ? (on ? list.filter(x => x !== k) : [...list, k]) : [k])} /><span><Rich text={o} inline />{said && <small><Rich text={said} inline /></small>}</span>{end && right && <Icon name="check" size={18} />}</label> })}</div>}
    <div role="status">{end ? <div className={'quiz-why ' + (end === 'right' ? 'right' : 'learn-shown')}><p><b>{end === 'right' ? 'Right' : 'This is how it goes'}</b></p>{q.answer && <p>{q.type === 'number' ? 'Result' : 'Answer'}: <Rich text={q.answer[0]} inline /></p>}{q.why && <Rich text={q.why} />}</div>
      : (tries > 0 || hint) && <div className="learn-hint">{tries > 0 && <b>Not yet. </b>}{q.hint ? <Rich text={q.hint} inline /> : 'Look at the explanation again, then try once more.'}</div>}</div>
    <Row className="quiz-go"><Button variant="primary" disabled={!end && !ready}>{end ? 'Continue' : tries ? 'Check again' : 'Check'}</Button>{!end && !tries && !hint && q.hint && <Button type="button" onClick={() => setHint(true)}>Hint</Button>}<span className="grow" />{!end && <Button type="button" variant="text" onClick={show}>Show the solution</Button>}
      {end === 'shown' && q.type === 'word' && ready && <Button type="button" variant="text" onClick={() => setEnd('right')}>I meant the same</Button>}</Row>
    {children}
  </form>
}
