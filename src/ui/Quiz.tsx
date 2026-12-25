import { useEffect, useRef, useState } from 'react'
import * as db from '../lib/db'
import { newId } from '../pen/ink'
import { dropQuiz, going, isRight, keepGoing, orderOf, saveTry, type Going, type Pick } from '../lib/quiz'
import type { QuizQuestion, QuizRec } from '../lib/types'
import { modelName } from './Which'
import { HomeButton } from './Main'
import { Rich } from './bits'
import { Explain } from './Explain'
import { go, useLive } from './hooks'
import { back } from './nav'
import './quiz.css'
import { Button, Icon, IconButton, Meter, Missing, Radio, Row } from './kit'
import { useFolio } from './folio/look'
import { QuizKeys, QuizRegister } from './folio/pages'

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.max(0, Math.floor(s % 60))).padStart(2, '0')}`
/** Seconds for each question. */
const PACE = { choice: 60, true: 30, number: 120 }
const fair = (qs: QuizQuestion[]) => Math.max(60, Math.ceil(qs.reduce((n, q) => n + (q.type === 'true' ? PACE.true : q.type === 'number' ? PACE.number : PACE.choice), 0) / 60) * 60)

export function QuizPage({ courseId, quizId }: { courseId: string; quizId: string }) {
  const d = useLive(async () => ({ quiz: await db.get('quiz', quizId), topic: (await db.get('plan', courseId))?.topics }), ['quiz', 'plan'], [quizId, courseId])
  const [run, setRun] = useState<Going | null>(() => going(quizId)), [over, setOver] = useState<Going | null>(null)
  if (!d) return null
  const quiz = d.quiz, topic = d.topic?.find(t => t.id === quiz?.topicId), home = topic ? `/c/${courseId}/t/${encodeURIComponent(topic.id)}` : `/c/${courseId}`
  if (!quiz || quiz.deleted) return <Missing title="This quiz is no longer in the course."><Button onClick={() => go(`/c/${courseId}`)}>Back to the course</Button></Missing>
  const keep = (g: Going | null) => { setRun(g); keepGoing(quizId, g) }
  const begin = (order: number[], limit: number) => { setOver(null); keep({ at: Date.now(), order, i: 0, picks: {}, own: [], seen: [], limit }) }
  const finish = (g: Going) => { keep(null); setOver(g) }
  return <main className="course"><header className="bar"><HomeButton /><IconButton label="Back to the topic" icon="back" onClick={() => back(home)} /><div className="where"><h1>{quiz.title}</h1><span>{topic?.title}</span></div></header>
    <div className="lesson quiz">{run ? <Asking quiz={quiz} run={run} onChange={keep} onEnd={finish} onLeave={() => keep(null)} /> : over ? <Result key={over.at} quiz={quiz} run={over} onAgain={begin} home={home} /> : <Start quiz={quiz} onStart={begin} onDrop={() => { void dropQuiz(quiz.id); back(home) }} />}</div></main>
}

const all = (q: QuizRec) => q.questions.map((_, i) => i)
const mixed = (list: number[]) => orderOf(list.length).map(i => list[i])
function Start({ quiz, onStart, onDrop }: { quiz: QuizRec; onStart: (order: number[], limit: number) => void; onDrop: () => void }) {
  const usual = fair(quiz.questions), [limit, setLimit] = useState(0), [sure, setSure] = useState(false), last = quiz.tries.at(-1), n = quiz.questions.length
  return <><p className="lead">{n} {n === 1 ? 'question' : 'questions'}. They are graded on this device, without AI.</p>
    <fieldset className="choice"><legend>How do you want to take it?</legend>
      {[[0, 'Without a clock', 'You see after each question if it was right, and why.'], [usual, `Timed, ${usual / 60} ${usual === 60 ? 'minute' : 'minutes'}`, 'The answers come at the end. When the time is up, it is handed in.'], [Math.ceil(usual / 2 / 30) * 30, `Fast, ${clock(Math.ceil(usual / 2 / 30) * 30)} minutes`, 'Half the time.']].map(([s, name, about]) =>
        <Radio key={s} name="limit" checked={limit === s} onChange={() => setLimit(s as number)}><span className="tick-text"><b>{name}</b><small>{about}</small></span></Radio>)}</fieldset>
    <Row><Button variant="primary" onClick={() => onStart(mixed(all(quiz)), limit)}>{limit > 0 && <Icon name="clock" size={18} />}Start</Button>{sure ? <Button variant="danger" onClick={onDrop}>Really delete</Button> : <Button variant="text" onClick={() => setSure(true)}>Delete this quiz</Button>}</Row>
    {last && <section className="part"><h2>Earlier tries</h2><ul className="plain">{quiz.tries.slice(-8).reverse().map(t => <li key={t.id}><b>{t.right} of {t.of}</b> on {new Date(t.at).toLocaleDateString()}, {clock(t.seconds)} min{t.limit > 0 && ', timed'}</li>)}</ul></section>}
    <p className="fine">Written by AI ({modelName(quiz.model)}). It can contain mistakes.</p></>
}

function Asking({ quiz, run, onChange, onEnd, onLeave }: { quiz: QuizRec; run: Going; onChange: (g: Going) => void; onEnd: (g: Going) => void; onLeave: () => void }) {
  const [now, setNow] = useState(Date.now()), box = useRef<HTMLDivElement>(null), done = useRef(false), folio = useFolio()
  const order = run.order.filter(i => quiz.questions[i]), i = Math.min(run.i, order.length - 1), n = order[i], q = quiz.questions[n], pick = run.picks[n], seen = run.seen.includes(n), left = run.limit - (now - run.at) / 1000
  const end = (g: Going) => { if (!done.current) { done.current = true; onEnd(g) } }
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 500); return () => clearInterval(t) }, [])
  useEffect(() => { if (run.limit > 0 && left <= 0) end(run) })
  useEffect(() => { box.current?.focus({ preventScroll: true }); scrollTo(0, 0) }, [i])
  if (!q) return null
  const last = i === order.length - 1, open = order.filter(x => isRight(quiz.questions[x], run.picks[x]) === null).length
  const set = (p: Pick) => onChange({ ...run, picks: { ...run.picks, [n]: p } })
  const next = () => { if (!run.limit && !seen) onChange({ ...run, seen: [...run.seen, n] }); else if (last) end(run); else onChange({ ...run, i: i + 1 }) }
  return <><div className="quiz-top"><span className="pos">{i + 1} / {order.length}</span>{folio ? <QuizRegister quiz={quiz} run={run} order={order} at={i} onPick={k => onChange({ ...run, i: k })} /> : <Meter percent={(100 * (i + (seen ? 1 : 0))) / order.length} />}{run.limit > 0 && <span className={'clock' + (left < 30 ? ' soon' : '')} role="timer" aria-label="Time left">{clock(Math.max(0, left))}</span>}</div>
    <form onSubmit={e => { e.preventDefault(); next() }}><div ref={box} tabIndex={-1} className="quiz-q" aria-live="polite"><Explain place={`quiz/${quiz.id}/${n}/q`} where={{ courseId: quiz.courseId, title: quiz.title }} edit={{ kind: 'quiz', id: quiz.id, q: n, field: 'q', courseId: quiz.courseId, title: quiz.title }}><Rich text={q.q} /></Explain>{q.type === 'many' && <p className="fine">Several answers can be right.</p>}</div>
      <Answer key={n} quiz={quiz} n={n} q={q} pick={pick} onPick={set} shown={seen} />
      {folio && !seen && (q.type === 'true' || q.options) && <QuizKeys count={q.type === 'true' ? 2 : q.options!.length} onPick={k => { const on = Array.isArray(pick) ? pick : []; set(q.type !== 'many' ? [k] : on.includes(k) ? on.filter(x => x !== k) : [...on, k]) }} />}
      {seen && <Verdict quiz={quiz} n={n} q={q} pick={pick} own={run.own.includes(n)} onOwn={() => onChange({ ...run, own: [...run.own, n] })} />}
      <Row className="quiz-go">{run.limit > 0 && <IconButton label="Question before" icon="back" type="button" disabled={i === 0} onClick={() => onChange({ ...run, i: i - 1 })} />}
        <Button variant="primary" disabled={!run.limit && !seen && isRight(q, pick) === null}>{!run.limit && !seen ? 'Check' : last ? 'Finish' : 'Next'}</Button>
        {!run.limit && !seen && <Button type="button" onClick={() => onChange({ ...run, picks: { ...run.picks, [n]: [] }, seen: [...run.seen, n] })}>I do not know</Button>}
        <span className="grow" /><Button variant="text" type="button" onClick={onLeave}>Stop the quiz</Button></Row>
      {run.limit > 0 && last && open > 0 && <p className="fine">{open} {open === 1 ? 'question is' : 'questions are'} still without an answer.</p>}</form></>
}

function Answer({ quiz, n, q, pick, onPick, shown }: { quiz: QuizRec; n: number; q: QuizQuestion; pick: Pick | undefined; onPick: (p: Pick) => void; shown: boolean }) {
  if (q.type === 'number' || q.type === 'word') return <label>{q.type === 'number' ? 'Your result, such as 2.5 or 3/4' : 'Your answer'}<input autoComplete="off" autoCapitalize="off" spellCheck={false} readOnly={shown} value={typeof pick === 'string' ? pick : ''} onChange={e => onPick(e.target.value)} /></label>
  const list = Array.isArray(pick) ? pick : [], many = q.type === 'many', options = q.type === 'true' ? ['True', 'False'] : q.options!
  return <div className="quiz-options" role={many ? 'group' : 'radiogroup'} aria-label="Answers">{options.map((o, k) => {
    const on = list.includes(k), right = q.right!.includes(k)
    return <label key={k} className={'quiz-option' + (on ? ' on' : '') + (shown ? right ? ' right' : on ? ' wrong' : '' : '')}><input type={many ? 'checkbox' : 'radio'} name="answer" checked={on} disabled={shown} onChange={() => onPick(many ? on ? list.filter(x => x !== k) : [...list, k] : [k])} /><span>{q.type === 'true' ? <Rich text={o} inline /> : <Explain place={`quiz/${quiz.id}/${n}/o${k}`} where={{ courseId: quiz.courseId, title: quiz.title }} edit={{ kind: 'quiz', id: quiz.id, q: n, field: 'option', opt: k, courseId: quiz.courseId, title: quiz.title }}><Rich text={o} inline /></Explain>}</span>{shown && (right || on) && <Icon name={right ? 'check' : 'close'} size={18} />}{shown && (right || on) && <span className="unseen">{right ? 'Right answer' : 'Not right'}</span>}</label>
  })}</div>
}

function Verdict({ quiz, n, q, pick, own, onOwn }: { quiz: QuizRec; n: number; q: QuizQuestion; pick: Pick | undefined; own: boolean; onOwn?: () => void }) {
  const r = own || isRight(q, pick)
  return <div className={'quiz-why ' + (r ? 'right' : 'wrong')} role="status"><p><b>{r ? 'Right' : r === null ? 'No answer' : 'Not right'}</b></p>
    {q.answer && <p>{q.type === 'number' ? 'Result' : 'Answer'}: <Rich text={q.answer[0]} inline /></p>}{q.why && <Explain place={`quiz/${quiz.id}/${n}/why`} where={{ courseId: quiz.courseId, title: quiz.title }} edit={{ kind: 'quiz', id: quiz.id, q: n, field: 'why', courseId: quiz.courseId, title: quiz.title }}><Rich text={q.why} /></Explain>}
    {!r && q.type === 'word' && isRight(q, pick) === false && onOwn && <Button type="button" onClick={onOwn}>I meant the same</Button>}</div>
}

function Result({ quiz, run, onAgain, home }: { quiz: QuizRec; run: Going; onAgain: (order: number[], limit: number) => void; home: string }) {
  const [own, setOwn] = useState(run.own), saved = useRef(''), order = run.order.filter(i => quiz.questions[i]), ok = (i: number) => own.includes(i) || isRight(quiz.questions[i], run.picks[i]) === true
  const [seconds] = useState(() => Math.round(Math.min((Date.now() - run.at) / 1000, run.limit || Infinity))), right = order.filter(ok).length, wrong = order.filter(i => !ok(i))
  // Saved once. If the person corrects a verdict, the same try is changed.
  useEffect(() => {
    if (!saved.current) { saved.current = newId(); void saveTry(quiz.id, { id: saved.current, at: Date.now(), seconds, limit: run.limit, right, of: order.length, wrong }) }
    else void db.update('quiz', quiz.id, q => ({ ...q!, tries: q!.tries.map(t => (t.id === saved.current ? { ...t, right, wrong } : t)) }))
    // eslint-disable-next-line
  }, [right])
  return <><div className="quiz-score"><b>{right} of {order.length}</b><span>{clock(seconds)} min{run.limit > 0 && seconds >= run.limit ? ', the time was up' : ''}</span></div>
    <Row>{wrong.length > 0 && <Button variant="primary" onClick={() => onAgain(mixed(wrong), 0)}>{wrong.length === 1 ? 'Practise the wrong one' : `Practise the ${wrong.length} wrong ones`}</Button>}<Button onClick={() => onAgain(mixed(all(quiz)), run.limit)}>Take it again</Button><Button onClick={() => back(home)}>Back to the topic</Button></Row>
    <ol className="quiz-review">{order.map(i => { const q = quiz.questions[i]; return <li key={i}><Explain place={`quiz/${quiz.id}/${i}/q`} where={{ courseId: quiz.courseId, title: quiz.title }} edit={{ kind: 'quiz', id: quiz.id, q: i, field: 'q', courseId: quiz.courseId, title: quiz.title }}><Rich text={q.q} /></Explain><Answer quiz={quiz} n={i} q={q} pick={run.picks[i]} shown onPick={() => {}} /><Verdict quiz={quiz} n={i} q={q} pick={run.picks[i]} own={own.includes(i)} onOwn={() => setOwn([...own, i])} /></li> })}</ol></>
}
