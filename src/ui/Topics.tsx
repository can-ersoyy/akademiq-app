import { useEffect, useState, useSyncExternalStore } from 'react'
import { Places } from './Video'
import * as db from '../lib/db'
import { backend } from '../lib/backend'
import { isPractice, pretty, problemsOf, type Problem } from '../lib/course'
import type { CourseRec, FileRec, LessonRec, PlanRec } from '../lib/types'
import { addExtras, bringBack, earlierText, swapText, inScope, keepText, PARTS, partsOf, progressOf, resumeWriting, stopWriting, topicState, writeAgain, writeBy, writeParts, writeTopic } from '../lib/writer'
import { Generate, MakePart, UNITS, useParts, useWriter } from './Generate'
import { aiError, AI_ERRORS } from '../lib/check'
import { dropPractice, writePractice, writePracticeLocal } from '../lib/practice'
import { makeQuiz, QUIZZES, type QuizKind } from '../lib/quiz'
import { assignTo, homeOf } from '../lib/assign'
import { syncSoon } from '../lib/sync'
import { route, type By } from '../lib/local'
import { shownOf } from '../lib/translate'
import { HEADINGS, isRtl } from '../lib/languages'
import { LanguageButton } from './Languages'
import { HomeButton } from './Main'
import { Rich } from './bits'
import { PASTE } from '../lib/paste'
import { howOfPick, modelName, ModelSelect, PickModel, Which } from './Which'
import { LEVELS, levelOf, USUAL_LEVEL } from '../lib/level'
import { DepthTag, FirstLength, Longer } from './Length'
import { LevelTag, PickLevel } from './Level'
import { localState, onLocal } from '../lib/local'
import { Explain } from './Explain'
import { FormulaPlay } from './FormulaLab'
import { Content, Jump } from './Reader'
import { LearnCard } from './Learn'
import { AdaptCard } from './AdaptCard'
import { dismissals, isDismissed, isOutdated, onDismiss } from '../lib/versions'
import { partsOf as lessonParts, stepsId } from '../lib/steps'
import { go, useLive } from './hooks'
import { back } from './nav'
import './quiz.css'
import { link, topicProblems } from './steps'
import { Button, ButtonLink, Icon, IconButton, Meter, Missing, Notice, Row, Segmented } from './kit'

const clock = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** Shows how far the AI is with writing the course. Starts, pauses, and lets the person choose the parts. */
export function WriterPanel({ course, tab = '' }: { course: CourseRec; tab?: string }) {
  const w = useWriter(), here = useSyncExternalStore(onLocal, localState), device = course.by === 'device', [choose, setChoose] = useState(false)
  const d = useLive(async () => ({ p: await progressOf(course.id), parts: await partsOf(course.id) }), ['plan', 'lesson', 'typeset', 'file', 'course'], [course.id, w])
  if (!d) return null
  const { p, parts } = d, { on, scope } = parts, dialog = choose && <Generate course={course} tab={tab} onClose={() => setChoose(false)} />
  const total = p.topics + p.problems + p.sets + p.extras, ready = p.topicsDone + p.problemsDone + p.setsDone + p.extrasDone
  if (!on && !scope && p.planned && ready === total && (!p.added || p.failed)) return dialog || null
  // With a choice, only what was chosen counts.
  const kinds = PARTS.map(k => ({ k, list: parts.list[k].filter(x => (scope ? inScope(scope, k, x.id) : k === 'practice' ? !!course.practice : k === 'extras' ? !!course.extras : true)) }))
    .map(({ k, list }) => ({ k, done: list.reduce((n, x) => n + x.done, 0), all: list.reduce((n, x) => n + x.total, 0) })).filter(x => x.all)
  const all = kinds.reduce((n, x) => n + x.all, 0), done = kinds.reduce((n, x) => n + x.done, 0)
  const mine = w.courseId === course.id, started = p.planned || p.problemsDone > 0, error = !on && AI_ERRORS[w.note]
  return <section className="writer">
    <div><h2>{on ? scope ? 'AI is writing what you chose' : device ? 'The AI on this device is writing' : 'AI is writing this course' : scope ? 'Paused' : started ? 'This course is not finished yet' : 'Turn this into a full course'}</h2>
      {on ? <p className="clip">{mine ? w.until ? `${w.note}. Continues at ${clock(w.until)}.` : w.note || w.label || 'Starting' : w.unit ? 'Starts after the step that is running in another course' : 'Waiting for its turn'}</p>
        : mine && w.unit ? <p>Paused. The step that was running still finishes and is saved: {w.label}.</p>
        : scope ? <p>Continue with what you chose, or choose something else.</p>
        : started ? <p>{p.added ? 'There are new files that are not part of the topics yet. ' : ''}{p.failed ? `AI could not write ${p.failed} ${p.failed === 1 ? 'part' : 'parts'}, so you see the original pages there. ` : ''}Write everything that is missing, or only some of it.</p>
        : <p>AI explains every topic from your lectures and typesets all problems and solutions as clean text. Your files are sent to the free AI models for this.</p>}
      {error && <p className="bad">{error}</p>}
      {(started || on) && <><Meter percent={all ? (100 * done) / all : 0} /><p className="fine">{kinds.map(x => `${x.done} of ${x.all} ${UNITS[x.k]}`).join(', ')}{kinds.length > 0 && '.'}{p.waiting > 0 && ` ${p.waiting} ${p.waiting === 1 ? 'part is' : 'parts are'} waiting for another try.`}{on && ' You can study meanwhile. It goes on while akademiq is open' + (device ? ' and the screen is on.' : '.')}</p></>}
    </div>
    {backend.signedIn() ? <Row>{on ? <Button onClick={() => void stopWriting(course.id)}>Pause</Button>
      : device ? <>{here.size && <Button variant="primary" onClick={() => void resumeWriting(course.id)}>Continue on this device</Button>}<Button onClick={() => void writeBy(course.id, 'cloud')}>Let the cloud AI write the rest</Button></>
      : <Button variant="primary" onClick={() => void resumeWriting(course.id)}>{scope ? 'Continue' : started ? 'Write everything' : 'Write the course with AI'}</Button>}
      <Button onClick={() => setChoose(true)}>{on ? 'Change' : 'Choose parts'}</Button></Row> : <p>Sign in to use this.</p>}
    {dialog}
  </section>
}

/** How the topics of the list are opened: the whole text, or short lessons step by step. */
const MODE = 'akademiq-lecture-mode'
const savedSmall = () => { try { return localStorage.getItem(MODE) === 'steps' } catch { return false } }
export function TopicList({ course, plan, files, done, lessons }: { course: CourseRec; plan: PlanRec; files: FileRec[]; done: Set<string>; lessons: Set<string> }) {
  const [small, setSmall] = useState(savedSmall)
  useSyncExternalStore(onDismiss, dismissals)
  const choose = (on: boolean) => { setSmall(on); try { localStorage.setItem(MODE, on ? 'steps' : 'long') } catch { /* private mode */ } }
  const parts = useParts(course.id), state = new Map(parts?.list.topics.map(t => [t.id, t])), saved = useLive(async () => { const [texts, steps] = await Promise.all([db.list('lesson', course.id), db.list('steps', course.id)]); return { texts: new Map(texts.map(l => [l.id, l])), steps: new Map(steps.map(s => [s.id, s])) } }, ['lesson', 'steps'], [course.id])
  const known = new Set(files.filter(f => f.category === 'exercise' || f.category === 'exam').flatMap(problemsOf).map(p => p.key))
  return <><div className="row"><Segmented><Button type="button" aria-pressed={!small} onClick={() => choose(false)}>Long text</Button><Button type="button" aria-pressed={small} onClick={() => choose(true)}>Small bite</Button></Segmented></div>
  <ol className="topics">{plan.topics.map((t, i) => {
    const ps = [...t.problems.filter(k => known.has(k)), ...files.filter(f => f.topicId === t.id && isPractice(f)).flatMap(problemsOf).map(p => p.key)], n = ps.filter(k => done.has(k)).length, ready = lessons.has(`${course.id}/${t.id}`)
    const text = saved?.texts.get(`${course.id}/${t.id}`)
    // A text that is very short or not whole has no lessons, so it is only read.
    const pieces = small && ready && text ? (text.missing?.length ? [] : lessonParts(text, t)) : undefined, bite = small && ready && pieces?.length !== 0
    const records = pieces?.map(p => saved!.steps.get(stepsId(course.id, t.id, p.n))) ?? [], finished = records.filter(r => r?.place?.done).length
    const updates = records.filter((r, k) => r && r.sig === pieces![k].sig && isOutdated('steps', r) && !isDismissed('steps', r.id)).length
    const status = !ready ? 'Not written yet' : !small ? `${n} of ${ps.length} problems done` : !pieces ? '' : !pieces.length ? 'Only as long text' : records.some(Boolean) ? `${finished} of ${pieces.length} ${pieces.length === 1 ? 'lesson' : 'lessons'} finished` : `${pieces.length} step-by-step ${pieces.length === 1 ? 'lesson' : 'lessons'}`
    return <li key={t.id}><a href={bite ? `#/c/${course.id}/learn/${encodeURIComponent(t.id)}` : `#/c/${course.id}/t/${t.id}`} className={ready ? '' : 'waiting'}><span className="no">{i + 1}</span><span className="what"><b>{t.title}{ready && text && <> <DepthTag depth={text.depth} /></>}</b><span>{t.summary}</span></span><span className="how">{status}{updates > 0 && !course.archived && ` · ${updates} can be updated`}</span></a>
      {!ready && !course.archived && <MakePart part={state.get(t.id)} name={t.title} verb="Write" onMake={() => void writeTopic(course.id, t.id)} />}</li>
  })}</ol></>
}

export function TopicPage({ courseId, topicId }: { courseId: string; topicId: string }) {
  const d = useLive(async () => {
    const [course, plan, lesson, files, progress] = await Promise.all([db.get('course', courseId), db.get('plan', courseId), db.get('lesson', `${courseId}/${topicId}`), db.list('file', courseId), db.list('progress', courseId)])
    const shown = await shownOf(course), mine = lesson && shown.lesson(lesson), other = mine !== lesson
    return { shown, tongue: other ? shown.lang : '' as const, source: plan?.topics.find(t => t.id === topicId), course, plan: course && plan && shown.plan(course, plan), lesson: mine, files: files.filter(f => !f.deleted), progress: new Map(progress.map(p => [p.id, p.status])) }
  }, ['course', 'plan', 'lesson', 'file', 'progress', 'translation'], [courseId, topicId])
  // Links to a topic that was merged lead to the one that took it in.
  const home = d?.plan && homeOf(d.plan.removed, topicId), moved = home && home !== topicId ? home : ''
  useEffect(() => { if (moved) go(`/c/${courseId}/t/${moved}`, true) }, [courseId, moved])
  if (!d || moved) return null
  const at = d.plan?.topics.findIndex(t => t.id === topicId) ?? -1, topic = d.plan?.topics[at]
  if (!d.course || !topic || !d.plan) return <Missing title="This topic is no longer in the course."><Button onClick={() => go(`/c/${courseId}`)}>Back to the course</Button></Missing>
  const problems = topicProblems(d.files, topic)
  const bySheet = new Map<string, Problem[]>()
  for (const p of problems) bySheet.set(p.file.id, [...(bySheet.get(p.file.id) ?? []), p])
  const lang = d.tongue || d.course.lang, name = HEADINGS[lang], topicHere = d.source!, next = d.plan.topics[at + 1]
  return <main className="course" lang={lang} dir={isRtl(lang) ? 'rtl' : undefined}>
    <header className="bar"><HomeButton /><IconButton label="Back to the course" icon="back" onClick={() => back(`/c/${courseId}`)} /><span className="grow" /><LanguageButton course={d.course} small /><IconButton label="Previous topic" icon="back" disabled={at < 1} onClick={() => go(`/c/${courseId}/t/${d.plan!.topics[at - 1].id}`, true)} /><span className="pos">{at + 1} / {d.plan.topics.length}</span><IconButton label="Next topic" icon="next" disabled={!next} onClick={() => go(`/c/${courseId}/t/${next!.id}`, true)} /></header>
    <article className="lesson" key={topicId}>
      <h1>{topic.title}</h1>{d.lesson && <p className="depth-line"><DepthTag depth={d.lesson.depth} /></p>}<p className="lead">{topic.summary}</p>
      {d.lesson && d.shown.lang && !d.tongue && <Notice as="p">This topic is not translated yet, so you see the original.</Notice>}
      <Rewriting course={d.course} topicId={topicId} />
      {!d.lesson && <Unwritten course={d.course} topicId={topicId} problems={problems.length > 0} />}
      {d.lesson && !d.lesson.extras && backend.signedIn() && <Extras course={d.course} topic={topicHere} />}
      {d.lesson && <LearnCard course={d.course} topic={topicHere} />}
      {d.lesson && <AdaptCard course={d.course} topic={topicHere} lesson={d.lesson} />}
      {d.lesson?.sections.map(s => <section key={s.kind} className={'part ' + s.kind}><h2>{name[s.kind]}</h2>{s.kind === 'explanation' && <Jump text={s.text} />}<Explain place={`${courseId}/${topicId}/${s.kind}${d.tongue && '@' + d.tongue}`} where={{ courseId, title: topic.title }} edit={d.course!.archived || d.lesson!.missing?.length ? undefined : { kind: 'lesson', part: s.kind, id: d.lesson!.id, courseId, lang: d.tongue || undefined, title: topic.title }}><FormulaPlay all={s.kind === 'formulas'}><Content text={s.text} images={d.lesson!.images} lang={lang} course={courseId} edit={!d.course!.archived} /></FormulaPlay></Explain></section>)}
      {!!d.lesson?.cards.length && <section className="part"><h2>{name.cards}</h2><Cards lesson={d.lesson} courseId={courseId} title={topic.title} lang={d.tongue || undefined} archived={!!d.course.archived} /></section>}
      {problems.length > 0 && <section className="part"><h2>{name.practise}</h2><ul className="sheets">{[...bySheet].map(([id, ps]) => <li key={id}><a className="sheet-name" href={'#' + link(ps[0], topic.id)}><b>{d.shown.name(ps[0].file)} <LevelTag level={levelOf(ps[0].file)} /></b><span>{isPractice(ps[0].file) ? 'Made by AI, with solutions' : ps[0].file.category === 'exam' ? 'Past exam' : ps[0].file.part ? 'From the book' : 'Exercise sheet'}</span></a><div className="chips">{ps.map(p => <a key={p.key} className={'chip ' + (d.progress.get(p.key) ?? 'open')} href={'#' + link(p, topic.id)} title={d.shown.marker(p.file, p.marker)} aria-label={`${p.marker.label} ${d.shown.marker(p.file, p.marker)}${d.progress.get(p.key) === 'done' ? ', done' : d.progress.get(p.key) === 'started' ? ', started' : ''}`.trim()}>{p.marker.label || 'All'}</a>)}{isPractice(ps[0].file) ? <DropSet file={ps[0].file} /> : ps[0].file.mime === 'application/pdf' && <a className="apart" href={`#/c/${courseId}/split/${ps[0].file.id}`}>Split or change topics</a>}</div></li>)}</ul></section>}
      <Quizzes courseId={courseId} topicId={topicId} />
      <FromSheet courseId={courseId} topic={topicHere} files={d.files} name={d.shown.name} />
      {d.lesson && backend.signedIn() && <MorePractice course={d.course} topic={topicHere} first={!problems.length} />}
      {!!d.lesson?.web?.length && <section className="part web"><h2>{name.sources}</h2><ol>{d.lesson.web.map(s => <li key={s.url}><a href={s.url} target="_blank" rel="noopener noreferrer">{s.title}</a></li>)}</ol></section>}
      {d.lesson && <p className="fine">Written by AI ({modelName(d.lesson.model)}){topic.sources.length ? ` from your ${d.course.from === 'book' ? 'book' : d.course.from === 'paper' ? 'papers' : d.course.from === 'link' ? 'links' : 'lecture files'}: ` : d.lesson.web?.length ? ', partly from the sources above' : ' from general knowledge, without sources'}<Places topic={topic} files={d.files} />{topic.sources.length > 0 && !!d.lesson.web?.length && ', with more from the sources above'}. {d.lesson.model.startsWith('device:') ? 'A small AI makes mistakes more often, so check what matters.' : 'It can contain mistakes.'}</p>}
      {d.lesson && <WriteAgain course={d.course} topicId={topicId} />}
      {next && <ButtonLink className="main-link" href={`#/c/${courseId}/t/${next.id}`}>Next: {next.title}</ButtonLink>}
    </article>
  </main>
}
/** A topic without a text yet. It can be written alone, without the rest of the course. */
export function Unwritten({ course, topicId, problems }: { course: CourseRec; topicId: string; problems: boolean }) {
  const part = useParts(course.id)?.list.topics.find(t => t.id === topicId), w = useWriter(), [open, setOpen] = useState(false)
  return <><Notice as="p" role="status"><span>{part?.state === 'now' ? `AI is writing this topic now. ${w.label}.` : part?.state === 'line' ? `This topic is in line.${w.until ? ` ${w.note}. Continues at ${clock(w.until)}.` : ''}` : part?.state === 'failed' ? 'AI could not write this topic. You can try again.' : 'This topic is not written yet.'}{problems && ' The problems below are ready to use.'}</span>
    {backend.signedIn() && part?.state !== 'now' && <Button variant="primary" onClick={() => void writeTopic(course.id, topicId)}>{part?.state === 'line' ? 'Write it next' : part?.state === 'failed' ? 'Try again' : 'Write this topic'}</Button>}{backend.signedIn() && part?.state !== 'now' && course.by !== 'device' && !course.archived && <Button aria-expanded={open} onClick={() => setOpen(!open)}>Length and focus</Button>}</Notice>
    {open && part?.state !== 'now' && <FirstLength course={course} topicId={topicId} onDone={() => setOpen(false)} />}</>
}
/** The quizzes of a topic, with the best result of each. */
function Quizzes({ courseId, topicId }: { courseId: string; topicId: string }) {
  const list = useLive(async () => (await db.list('quiz', courseId)).filter(q => q.topicId === topicId && !q.deleted).sort((a, b) => a.at - b.at), ['quiz'], [courseId, topicId])
  if (!list?.length) return null
  return <section className="part"><h2>Quizzes</h2><ul className="files">{list.map(q => { const best = [...q.tries].filter(t => t.of === q.questions.length).sort((a, b) => b.right - a.right)[0]; return <li key={q.id}><a href={`#/c/${courseId}/quiz/${q.id}`}><Icon name="check" />{q.title}<LevelTag level={q.level} /><span>{best ? `Best: ${best.right} of ${best.of}` : `${q.questions.length} questions`}</span></a></li> })}</ul></section>
}
/** Takes problems of other sheets into the topic. A sheet can belong to more than one. */
function FromSheet({ courseId, topic, files, name }: { courseId: string; topic: PlanRec['topics'][number]; files: FileRec[]; name: (f: FileRec) => string }) {
  const sheets = files.filter(f => (f.category === 'exercise' || f.category === 'exam') && !isPractice(f) && !f.replacedBy).sort((a, b) => a.order - b.order)
  const left = sheets.map(f => ({ f, ps: problemsOf(f).filter(p => !(p.index < 0 && f.markers.length)) })).filter(({ ps }) => ps.some(p => !topic.problems.includes(p.key)))
  if (!left.length) return null
  const add = (f: FileRec, ids: string[]) => void db.update('plan', courseId, p => { const places = new Map<string, string[]>(); for (const t of p!.topics) for (const k of t.problems) if (k.startsWith(`${f.id}/`)) { const id = k.slice(f.id.length + 1); places.set(id, [...(places.get(id) ?? []), t.id]) } const order = [...new Set([...ids, ...places.keys()])]; for (const id of ids) places.set(id, [...new Set([...(places.get(id) ?? []), topic.id])]); return assignTo(p!, f.id, places, order) }).then(() => syncSoon())
  return <details className="from-sheet"><summary>Add problems from a sheet of the course</summary><ul className="sheets">{left.map(({ f, ps }) => <li key={f.id}><span className="sheet-name"><b>{name(f)}</b><span>{ps.length === 1 ? 'One piece' : `${ps.length} problems`}</span></span><Row as="span"><Button onClick={() => add(f, ps.map(p => p.marker.id))}>Add all</Button>{f.mime === 'application/pdf' && <ButtonLink href={`#/c/${courseId}/split/${f.id}`}>Choose parts</ButtonLink>}</Row></li>)}</ul></details>
}
function MorePractice({ course, topic, first }: { course: CourseRec; topic: PlanRec['topics'][number]; first: boolean }) {
  const [kind, setKind] = useState<QuizKind | 'written'>('written'), [count, setCount] = useState(10), [level, setLevel] = useState(USUAL_LEVEL), [model, setModel] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [ask, setAsk] = useState(false)
  const make = async (by?: By, picked?: string) => {
    const chosen = by || picked ? { by: by ?? route('practice'), model: picked } : model ? howOfPick(model) : { by: route('practice') }
    const who = chosen.by
    if (who === 'ask') { setAsk(true); return }
    setAsk(false); setBusy(true); setError('')
    try { if (kind === 'written') await (who === 'device' ? writePracticeLocal(course, topic, level) : writePractice(course, topic, level, undefined, chosen.model)); else { const here = location.hash, quiz = await makeQuiz(course, topic, kind, level, who === 'device' ? 4 : count, who, chosen.model); if (location.hash === here) go(`/c/${course.id}/quiz/${quiz.id}`) } } catch (e) { setError(aiError(e)) }
    setBusy(false)
  }
  return <section className="part more-practice"><h2>{first ? 'Practice' : 'More practice'}</h2><p className="fine">{kind === 'written' ? 'AI makes 5 new problems for this topic, to solve by hand, with solutions.' : 'AI makes a quiz for this topic. You can take it at your own pace or against the clock, as often as you like.'} They can contain mistakes. Uses one AI request.</p>
    {ask && <Which device="Makes a few without the internet. They are shorter and simpler." kind="writes" onPick={(by, picked) => void make(by, picked)} />}
    <div className="quiz-make"><label>Type<select value={kind} disabled={busy} onChange={e => setKind(e.target.value as QuizKind | 'written')}><option value="written">Written problems</option>{Object.entries(QUIZZES).map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select></label>
      <PickLevel value={level} onChange={setLevel} disabled={busy} />
      {kind !== 'written' && <label>Questions<select value={count} disabled={busy} onChange={e => setCount(Number(e.target.value))}>{[5, 10, 15, 20].map(n => <option key={n}>{n}</option>)}</select></label>}</div>
    <p className="fine">{LEVELS[level].about}.</p>
    <ModelSelect value={model} onChange={setModel} kind="writes" showNote={false} />
    <Row><Button disabled={busy} onClick={() => void make()}>{busy ? kind === 'written' ? 'Making problems' : 'Making the quiz' : kind === 'written' ? 'Make problems' : 'Make quiz'}</Button><Button disabled={busy} onClick={() => void make('cloud', PASTE)}>Use my own chatbot</Button></Row>{error && <p className="bad" role="alert">{error}</p>}</section>
}
/** For topics from before there were tips and visuals. */
function Extras({ course, topic }: { course: CourseRec; topic: PlanRec['topics'][number] }) {
  const [busy, setBusy] = useState(false), [error, setError] = useState('')
  const add = async () => { setBusy(true); setError(''); try { await addExtras(course, topic) } catch (e) { setError(aiError(e)) } setBusy(false) }
  return <p className="extras"><Button disabled={busy} onClick={() => void add()}><Icon name="bulb" size={18} />{busy ? 'Adding tips and visuals' : 'Add tips and visuals'}</Button>{error ? <span className="bad" role="alert">{error}</span> : <span className="fine">The text stays as it is. Uses one AI request.</span>}</p>
}
/** The same for all topics of a course at once. */
export function AllExtras({ course, plan }: { course: CourseRec; plan: PlanRec }) {
  const n = useLive(async () => (await db.list('lesson', course.id)).filter(l => !l.extras && plan.topics.some(t => l.id === `${course.id}/${t.id}`)).length, ['lesson'], [course.id, plan])
  if (!n || course.extras || !backend.signedIn()) return null
  return <p className="extras"><Button onClick={() => void db.update('course', course.id, c => ({ ...c!, extras: true })).then(() => writeParts(course.id, { extras: true }))}><Icon name="bulb" size={18} />Add tips and visuals to {n === 1 ? '1 topic' : `${n} topics`}</Button><span className="fine">Your texts stay as they are. Uses {n === 1 ? 'one AI request' : `${n} AI requests`}.</span></p>
}
function DropSet({ file }: { file: FileRec }) {
  const [sure, setSure] = useState(false)
  return <Button variant="text" onClick={() => { if (sure) void dropPractice(file); else setSure(true) }}>{sure ? 'Really remove?' : 'Remove'}</Button>
}

/** Has a topic written again, by an AI that the person can choose. The text stays until the new one is saved. */
export function WriteAgain({ course, topicId }: { course: CourseRec; topicId: string }) {
  const [open, setOpen] = useState(false), s = useLive(async () => ({ busy: (await topicState(course.id, topicId)).again === 'wanted', now: (await db.get('lesson', `${course.id}/${topicId}`))?.depth ?? 'short' as const, earlier: !!(await earlierText(course.id, topicId)) }), ['lesson'], [course.id, topicId, useWriter()])
  if (!s || (!backend.signedIn() && !localState().size) || course.archived) return null
  return <div className="write-again"><Row>{!s.busy && <Button aria-expanded={open} onClick={() => setOpen(!open)}>Make this longer or different</Button>}{s.earlier && !s.busy && <Button variant="text" onClick={() => void swapText(course.id, topicId)}>Switch to the version before</Button>}</Row>
    {open && !s.busy && <Longer key={s.now} course={course} topicId={topicId} now={s.now} onDone={() => setOpen(false)} />}</div>
}
/** Says what happens with the text of a topic that is written again, that broke off, or that an earlier version hid. */
export function Rewriting({ course, topicId }: { course: CourseRec; topicId: string }) {
  const courseId = course.id, w = useWriter(), s = useLive(() => topicState(courseId, topicId), ['lesson'], [courseId, topicId, w]), [choosing, setChoosing] = useState(false)
  if (!s) return null
  if (s.hidden) return <Notice as="p"><span>The earlier text of this topic is still saved.</span><Button onClick={() => void bringBack(courseId, topicId)}>Bring back the earlier text</Button></Notice>
  if (s.again === 'failed') return <><Notice as="p" error role="alert"><span>AI could not write this topic again, so you see the text you had before. The model may be busy: try again, or choose another one.</span><Button onClick={() => void writeAgain(courseId, topicId)}>Try again</Button><Button aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>Choose model</Button><Button onClick={() => void keepText(courseId, topicId)}>Keep this text</Button></Notice>{choosing && <PickModel verb="Try again" kind="writes" onPick={how => { setChoosing(false); void writeAgain(courseId, topicId, how) }} />}</>
  // The panel says why nothing is being written, and has the button to go on.
  if (s.again) return <><Notice as="p" role="status"><span>{s.now ? 'AI is writing this topic again.' : 'This topic waits to be written again.'}{s.steps && ` ${s.steps[0]} of ${s.steps[1]} steps are done.`} The text below stays until the new one is saved.</span><Button onClick={() => void keepText(courseId, topicId)}>Keep this text</Button></Notice>{!s.on && <WriterPanel course={course} />}</>
  if (s.cut && s.steps && !s.gaveUp) return <><Notice as="p" role="status"><span>{s.on ? 'More of this topic is on its way' : 'This topic is not finished yet'}: {s.steps[0]} of {s.steps[1]} steps are done. You can already read what is here.</span></Notice>{!s.on && <WriterPanel course={course} />}</>
  if (s.cut) return <><Notice as="p"><span>The AI stopped before the end of this topic, so something is missing.{s.on && !s.gaveUp && ' It will be asked for the rest.'}</span></Notice>{!s.on && <WriterPanel course={course} />}</>
  return null
}

function Cards({ lesson, courseId, title, lang, archived }: { lesson: LessonRec; courseId: string; title: string; lang?: string; archived?: boolean }) {
  const [i, setI] = useState(0), [open, setOpen] = useState(false)
  const c = lesson.cards[i], n = lesson.cards.length
  const move = (d: number) => { setI((i + d + n) % n); setOpen(false) }
  const edit = (side: 'q' | 'a') => archived || lesson.missing?.length ? undefined : { kind: 'card' as const, id: lesson.id, card: i, side, courseId, lang, title }
  return <div className="cards"><div className="card" aria-live="polite"><Explain place={`${lesson.id}/card/${i}/q${lang ? '@' + lang : ''}`} where={{ courseId, title }} edit={edit('q')}><Rich text={c.q} /></Explain>{open ? <div className="answer"><Explain place={`${lesson.id}/card/${i}/a${lang ? '@' + lang : ''}`} where={{ courseId, title }} edit={edit('a')}><Rich text={c.a} /></Explain></div> : <Button onClick={() => setOpen(true)}>Show answer</Button>}</div>
    <Row><IconButton label="Previous question" icon="back" onClick={() => move(-1)} /><span className="pos">{i + 1} / {n}</span><IconButton label="Next question" icon="next" onClick={() => move(1)} /></Row></div>
}
