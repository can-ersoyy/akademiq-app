import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { backend } from '../lib/backend'
import { aiError } from '../lib/check'
import * as db from '../lib/db'
import { isRight, type Pick } from '../lib/quiz'
import { keyOf, makeAllSteps, makeSteps, makingAllOf, makingOf, makingVersion, NOWHERE, onMaking, openPart, partsOf, prepare, readSteps, savePlace, screensOf, stepsId, stopAllSteps, type Making, type Part } from '../lib/steps'
import { PASTE, PASTE_NAME } from '../lib/paste'
import { readStepsBatch, stepsBatchFile, stepsBatchPrompt } from '../lib/pasteBatch'
import { syncSoon } from '../lib/sync'
import type { CourseRec, LessonRec, StepQuestion, StepsRec, Topic } from '../lib/types'
import { ownFor } from '../lib/own'
import { dismissals, isDismissed, isOutdated, onDismiss, VERSIONS } from '../lib/versions'
import { UpdateBanner } from './UpdateBanner'
import { Rich } from './bits'
import { Explain } from './Explain'
import { go, useLive } from './hooks'
import { HomeButton } from './Main'
import { back } from './nav'
import { usePhone } from './Phone'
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

/** On phones the actions of a lesson stay at the bottom of the screen. The page learns how high they are, and they stay above the keyboard. */
function useBar() {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const el = ref.current, root = document.documentElement, v = visualViewport
    if (!el) return
    const size = new ResizeObserver(() => root.style.setProperty('--learn-bar', `${el.offsetHeight}px`))
    const fit = () => { if (v) el.style.setProperty('--keys', `${v.scale > 1.01 ? 0 : Math.max(0, innerHeight - v.height - v.offsetTop)}px`) }
    size.observe(el); fit(); v?.addEventListener('resize', fit); v?.addEventListener('scroll', fit)
    return () => { size.disconnect(); root.style.removeProperty('--learn-bar'); v?.removeEventListener('resize', fit); v?.removeEventListener('scroll', fit) }
  }, [])
  return ref
}
/** The action under a piece to read. */
function ReadOn({ children }: { children: React.ReactNode }) { return <Row ref={useBar()} className="learn-bar">{children}</Row> }

/** Signs a number keypad lacks: what stands on the key, its name, what it writes, and how far the cursor goes into that. */
const SIGNS: [string, string, string, number?][] = [['-', 'minus', '-'], ['/', 'divided by', '/'], ['√', 'square root', 'sqrt()', 5], ['π', 'pi', 'π'], ['e', 'e', 'e'], ['^', 'to the power of', '^']]

function saveBlob(blob: Blob, name: string) { const a = document.createElement('a'), url = URL.createObjectURL(blob); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000) }

/** Lessons to be made together: ones that are missing, or ones that have a newer version. */
interface Job { verb: 'Create' | 'Update'; list: Part[] }

function BatchStepsDialog({ course, topic, lesson, parts, verb, onClose }: { course: CourseRec; topic: Topic; lesson: LessonRec; parts: Part[]; verb: 'Create' | 'Update'; onClose: () => void }) {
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
        await db.put('steps', { id: stepsId(course.id, topic.id, part.n), courseId: course.id, topicId: topic.id, title: part.title, sig: part.sig, v: VERSIONS.steps.v, steps: got.steps, ...(got.checkpoints ? { checkpoints: got.checkpoints } : {}), takeaway: got.takeaway, images: lesson.images, checked: false, model: PASTE_NAME, at: Date.now() })
        saved++
      }
      if (!saved) { setError('No usable lessons were found in this JSON.'); return }
      syncSoon(); onClose()
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save the lessons.') } finally { setBusy(false) }
  }
  return <Dialog title={`${verb} ${parts.length} ${parts.length === 1 ? 'lesson' : 'lessons'} with your chatbot`} wide onClose={onClose}>
    <div className="paste">
      <p className="fine">One prompt {verb === 'Update' ? 'makes new versions of' : 'creates'} all {parts.length} lessons — and tells your chatbot to spawn one subagent per lesson if it supports subagents.{verb === 'Update' && ' You start the new versions from the beginning.'} Answers from your own chatbot are not double-checked automatically.</p>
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
  // The parts are kept as they were chosen: saving them changes which ones are missing or outdated.
  const [pickAll, setPickAll] = useState<Job>(), [batchPaste, setBatchPaste] = useState<Job>(), batch = useMakingAll(courseId, topicId)
  useSyncExternalStore(onDismiss, dismissals)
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
  const outdated = parts.filter(p => { const r = made.get(stepsId(courseId, topicId, p.n)); return r && r.sig === p.sig && isOutdated('steps', r) && !isDismissed('steps', r.id) })
  const updateLabel = `Update ${outdated.length} ${outdated.length === 1 ? 'lesson' : 'lessons'} for checkpoints`
  const startAll = ({ verb, list }: Job, model?: string) => {
    setPickAll(undefined)
    if (model === PASTE || ownFor('steps', model) === PASTE) { setBatchPaste({ verb, list }); return }
    if (!canMake() && !model) onAccount(); else void makeAllSteps(course, topic, lesson, list, model)
  }
  return <main className="course"><header className="bar"><HomeButton /><IconButton label="Back to the topic" icon="back" onClick={() => back(home)} /><span className="grow" /></header>
    <div className="lesson"><h1>{topic.title}</h1><p className="lead">Learn this topic in short lessons. Each one explains a little and then asks about it.</p>
      {batch && <Notice as="p" role="status"><span>Creating lessons: {batch.done + 1} of {batch.total}. You can leave this page, it goes on.</span><Button onClick={() => stopAllSteps(courseId, topicId)}>Stop</Button></Notice>}
      {outdated.length > 0 && !batch && !course.archived && <UpdateBanner kind="steps" ids={outdated.map(p => stepsId(courseId, topicId, p.n))} action={updateLabel} onUpdate={() => setPickAll({ verb: 'Update', list: outdated })} />}
      <ol className="learn-list">{parts.map(p => { const id = stepsId(courseId, topicId, p.n), r = made.get(id), m = makingOf(id), n = r ? screensOf(r, []).length : 0, pl = r?.place; const status = m && 'at' in m ? (m.at === 'write' ? 'Being made…' : 'Checking questions…') : m && 'error' in m ? 'Could not be made' : pl?.done ? 'Finished' : pl?.i ? `Continue at ${Math.min(pl.i + 1, n)} of ${n}` : r ? `${n} short screens` : 'Is made when you open it'; return <li key={p.n}><a href={'#' + linkOf(courseId, topicId, p.n)}><span className={'learn-dot' + (pl?.done ? ' done' : '')}>{pl?.done ? <Icon name="check" size={18} /> : p.n + 1}</span><span><b><Rich text={p.title} inline /></b><span className="fine">{status}</span>{outdated.includes(p) && <span className="learn-badge">Update available</span>}</span></a></li> })}</ol>
      <p className="fine">AI makes each lesson once from the text of the topic, with two requests<Left kind="writes" before=", " />. The answers are checked on this device, without AI.</p>
      <Row>{canMake() && !course.archived && missing.length > 0 && !batch && <Button variant="primary" onClick={() => setPickAll({ verb: 'Create', list: missing })}>{allLabel}</Button>}<ButtonLink href={'#' + home}>Read the whole text instead</ButtonLink></Row></div>
    {pickAll && <Dialog title={pickAll.verb === 'Update' ? updateLabel : allLabel} onClose={() => setPickAll(undefined)}><PickModel verb={pickAll.verb === 'Update' ? updateLabel : allLabel} kind="writes" cloudOnly note={`${pickAll.verb === 'Update' ? 'Makes new versions of' : 'Creates'} ${pickAll.list.length} ${pickAll.list.length === 1 ? 'lesson' : 'lessons'} with this model.${pickAll.verb === 'Update' ? ' You start them from the beginning.' : ''} Uses two requests per lesson for cloud models, or one combined prompt (with subagent instructions) for your own chatbot.`} onPick={how => startAll(pickAll, how.model)} /></Dialog>}
    {batchPaste && <BatchStepsDialog course={course} topic={topic} lesson={lesson} verb={batchPaste.verb} parts={batchPaste.list.map(p => ({ ...p, before: parts.slice(0, p.n).map(x => x.title) }))} onClose={() => setBatchPaste(undefined)} />}</main>
}

function Lesson({ course, topic, lesson, parts, part, rec, onAccount }: { course: CourseRec; topic: Topic; lesson: LessonRec; parts: Part[]; part: Part; rec?: StepsRec; onAccount: () => void }) {
  const id = stepsId(course.id, topic.id, part.n), making = useMaking(id), [pick, setPick] = useState(false), busy = !!making && 'at' in making, list = linkOf(course.id, topic.id)
  const make = (model?: string) => { setPick(false); if (!canMake() && !model) onAccount(); else void makeSteps(course, topic, lesson, part, model) }
  // Opening a lesson makes it. After a mistake the person decides.
  const begun = useRef(false)
  useEffect(() => { if (!begun.current && !rec && !making && canMake() && !course.archived && navigator.onLine) { begun.current = true; void openPart(course, topic, lesson, part) } })
  const old = !!rec && rec.sig !== part.sig
  useSyncExternalStore(onDismiss, dismissals)
  return <main className="course"><header className="bar"><HomeButton /><IconButton label="Back to the lessons" icon="back" onClick={() => back(list)} /><div className="where"><h1><Rich text={part.title} inline /></h1><span>{topic.title}</span></div></header>
    <div className="lesson quiz learn">
      {busy && <Notice as="p" role="status">{making.at === 'write' ? 'AI is making this lesson from your text.' : 'AI solves all questions again to find mistakes.'} {rec ? 'You can go on with the old one meanwhile.' : 'This takes a minute or two. You can leave this page, it goes on.'}</Notice>}
      {making && 'error' in making && <Notice error role="alert">{aiError(making.error)}</Notice>}
      {old && !busy && <Notice as="p"><span>The text of this topic has changed since this lesson was made.</span>{canMake() && !course.archived && <Button onClick={() => make()}>Make it anew</Button>}</Notice>}
      {rec && !busy && !old && !course.archived && isOutdated('steps', rec) && !isDismissed('steps', rec.id) && <UpdateBanner kind="steps" ids={[rec.id]} onUpdate={() => setPick(true)} />}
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
  const move = (i: number, missed = place.missed, skipped = place.skipped) => { const p = { i, missed, ...(skipped?.length ? { skipped } : {}), ...(place.done ? { done: place.done } : i >= screensOf(rec, missed).length ? { done: Date.now() } : {}) }; moved.current = true; setPlace({ ...p, at: Date.now() }); void savePlace(rec.id, rec.at, p) }
  useEffect(() => { if (moved.current) { box.current?.focus({ preventScroll: true }); scrollTo(0, 0) } }, [i])
  const near = i * 2 >= list.length
  useEffect(() => { if (near) onNear() /* eslint-disable-next-line */ }, [near])
  const point = at?.c === undefined ? undefined : rec.checkpoints![at.c]
  const miss = () => { const k = keyOf(at); if (!at.again && !place.missed.includes(k)) { const missed = [...place.missed, k]; setPlace({ ...place, missed }); void savePlace(rec.id, rec.at, { ...place, i, missed }) } }
  // Answering a checkpoint after all takes it from the skipped ones.
  const onward = () => move(i + 1, place.missed, at?.c === undefined ? place.skipped : place.skipped?.filter(c => c !== at.c))
  // Skipping has no cost: nothing of this checkpoint comes back at the end.
  const skip = () => { const c = at.c!, missed = place.missed.filter(k => !k.startsWith(`c${c}.`)); move(screensOf(rec, missed).findLastIndex(x => x.c === c) + 1, missed, [...new Set([...(place.skipped ?? []), c])]) }
  const step = at && rec.steps[at.s], text = (s: number) => <Explain place={`${rec.id}/step${s}`} where={{ courseId: rec.courseId, title: topic.title }}><Content text={rec.steps[s].text} images={rec.images} course={rec.courseId} edit={edit} /></Explain>
  // Where each checkpoint begins, so that it can be seen coming.
  const marks = (rec.checkpoints ?? []).flatMap((_, c) => { const k = list.findIndex(x => x.c === c && !x.again); return k < 0 ? [] : [k] })
  return <><div className="quiz-top"><IconButton label="Back one screen" icon="back" disabled={i < 1} onClick={() => move(i - 1)} /><div className="learn-meter"><Meter percent={(100 * i) / list.length} />{marks.length > 0 && <span role="img" aria-label={`Checkpoints at screen ${marks.map(k => k + 1).join(', ')}`}>{marks.map(k => <i key={k} className={k <= i ? 'reached' : undefined} style={{ left: `${(100 * k) / list.length}%` }} />)}</span>}</div><span className="pos">{at ? `${i + 1} / ${list.length}` : 'Finished'}</span></div>
    <div ref={box} tabIndex={-1} className="learn-box">
      {!at ? <><h2>To remember</h2><p className="learn-end"><Rich text={rec.takeaway || topic.summary} inline /></p><Row>{next && <ButtonLink className="main-link" href={'#' + next}>Next lesson</ButtonLink>}{last && <ButtonLink className="main-link" href={'#' + home}>All lessons</ButtonLink>}<Button onClick={() => move(0, [], [])}>Start again</Button></Row></>
        : at.q < 0 ? <><h2><Rich text={step!.title} inline /></h2>{text(at.s)}<ReadOn><Button variant="primary" onClick={() => move(i + 1)}>{step!.questions.length ? 'Continue to the questions' : 'Continue'}</Button></ReadOn></>
          : point ? <><div className="learn-check"><span className="learn-badge">Optional checkpoint</span><h2><Rich text={point.title || 'Connect what you learned'} inline /></h2>
              <p className="fine">{point.covers?.length ? <>Connects <Rich text={point.covers.join(', ')} inline />. </> : 'Connects what you have learned so far. '}Question {at.q + 1} of {point.questions.length}.{!at.again && place.skipped?.includes(at.c!) && ' You skipped it before.'}</p></div>
              <Question key={i} q={point.questions[at.q]} again={at.again} onMiss={miss} onNext={onward} onSkip={at.again ? undefined : skip} last={at.q === point.questions.length - 1}>
                <details className="learn-text"><summary>Read again: the steps so far</summary>{rec.steps.slice(0, at.s + 1).map((x, s) => <section key={s}><h3><Rich text={x.title} inline /></h3>{text(s)}</section>)}</details></Question></>
          : <Question key={i} q={step!.questions[at.q]} again={at.again} onMiss={miss} onNext={onward}>
            <details className="learn-text"><summary>Read again: {step!.title || 'the explanation'}</summary>{text(at.s)}</details></Question>}
    </div></>
}

function Question({ q, again, onMiss, onNext, onSkip, last, children }: { q: StepQuestion; again?: boolean; onMiss: () => void; onNext: () => void; /** Only in a checkpoint. `last`: its last question. */ onSkip?: () => void; last?: boolean; children: React.ReactNode }) {
  const [pick, setPick] = useState<Pick | undefined>(), [tries, setTries] = useState(0), [out, setOut] = useState<number[]>([]), [hint, setHint] = useState(false), [end, setEnd] = useState<'' | 'right' | 'shown'>('')
  const list = Array.isArray(pick) ? pick : [], many = q.type === 'many', options = q.type === 'true' ? ['True', 'False'] : q.options, typed = q.type === 'number' || q.type === 'word', ready = isRight(q, pick) !== null
  const show = () => { setEnd('shown'); onMiss() }
  const phone = usePhone(), bar = useBar(), input = useRef<HTMLInputElement>(null)
  const insert = (text: string, into = text.length) => { const el = input.current!, a = el.selectionStart ?? el.value.length; el.setRangeText(text, a, el.selectionEnd ?? a, 'end'); el.focus(); el.setSelectionRange(a + into, a + into); setPick(el.value) }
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
    {typed ? <div className="learn-typed"><label>{q.type === 'number' ? 'Your result, such as 2.5 or 3/4' : 'Your answer'}<input ref={input} inputMode={q.type === 'number' ? 'decimal' : undefined} autoComplete="off" autoCapitalize="off" spellCheck={false} readOnly={!!end} value={typeof pick === 'string' ? pick : ''} onChange={e => setPick(e.target.value)} /></label>
        {phone && q.type === 'number' && !end && <div className="learn-signs" role="group" aria-label="Insert a sign">{SIGNS.map(([sign, name, text, into]) => <Button key={sign} type="button" aria-label={`Insert ${name}`} onPointerDown={e => e.preventDefault()} onClick={() => insert(text, into)}>{sign}</Button>)}</div>}</div>
      : <div className="quiz-options" role={many ? 'group' : 'radiogroup'} aria-label="Answers">{options!.map((o, k) => { const on = list.includes(k), right = q.right!.includes(k), gone = out.includes(k), said = (end || gone) && q.each?.[k]; return <label key={k} className={'quiz-option' + (on ? ' on' : '') + (end ? (right ? ' right' : on || gone ? ' wrong' : '') : gone ? ' wrong' : '')}><input type={many ? 'checkbox' : 'radio'} name="answer" checked={on} disabled={!!end || gone} onChange={() => setPick(many ? (on ? list.filter(x => x !== k) : [...list, k]) : [k])} /><span><Rich text={o} inline />{said && <small><Rich text={said} inline /></small>}</span>{end && right && <Icon name="check" size={18} />}</label> })}</div>}
    <div role="status">{end ? <div className={'quiz-why ' + (end === 'right' ? 'right' : 'learn-shown')}><p><b>{end === 'right' ? 'Right' : 'This is how it goes'}</b></p>{q.answer && <p>{q.type === 'number' ? 'Result' : 'Answer'}: <Rich text={q.answer[0]} inline /></p>}{q.why && <Rich text={q.why} />}</div>
      : (tries > 0 || hint) && <div className="learn-hint">{tries > 0 && <b>Not yet. </b>}{q.hint ? <Rich text={q.hint} inline /> : 'Look at the explanation again, then try once more.'}</div>}</div>
    <Row ref={bar} className="quiz-go learn-bar"><Button variant="primary" disabled={!end && !ready}>{end ? 'Continue' : tries ? 'Check again' : 'Check'}</Button>{!end && !tries && !hint && q.hint && <Button type="button" onClick={() => setHint(true)}>Hint</Button>}<span className="grow" />{onSkip && !(end && last) && <Button type="button" variant="text" onClick={onSkip}>Skip checkpoint</Button>}{!end && <Button type="button" variant="text" onClick={show}>Show the solution</Button>}
      {end === 'shown' && q.type === 'word' && ready && <Button type="button" variant="text" onClick={() => setEnd('right')}>I meant the same</Button>}</Row>
    {children}
  </form>
}
