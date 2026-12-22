import { useState, useSyncExternalStore } from 'react'
import * as db from '../lib/db'
import { backend } from '../lib/backend'
import { pretty, problemsOf, type Problem } from '../lib/course'
import type { CourseRec, FileRec, LessonRec, PlanRec, SectionKind } from '../lib/types'
import { isOn, onWriter, progressOf, startWriting, stopWriting, writerState } from '../lib/writer'
import { AI_ERRORS } from '../lib/check'
import { HomeButton } from './Main'
import { Rich, Icon } from './bits'
import { Content } from './Reader'
import { link } from './Course'
import { go, useLive } from './hooks'

export const useWriter = () => useSyncExternalStore(onWriter, writerState)
const NAMES: Record<'de' | 'en', Record<SectionKind | 'cards' | 'practise', string>> = {
  en: { idea: 'The idea', explanation: 'Explanation', formulas: 'Formulas to know', example: 'Example', mistakes: 'Typical mistakes', cards: 'Test yourself', practise: 'Practise' },
  de: { idea: 'Die Idee', explanation: 'Erklärung', formulas: 'Wichtige Formeln', example: 'Beispiel', mistakes: 'Typische Fehler', cards: 'Teste dich selbst', practise: 'Üben' },
}

/** Shows how far the AI is with writing the course, and starts or pauses it. */
export function WriterPanel({ course }: { course: CourseRec }) {
  const w = useWriter()
  const p = useLive(async () => ({ ...(await progressOf(course.id)), on: await isOn(course.id) }), ['plan', 'lesson', 'typeset', 'file'], [course.id, w.label, w.note, w.until])
  if (!p) return null
  const all = p.topics + p.problems, done = p.topicsDone + p.problemsDone
  if (p.planned && done === all && (!p.added || (p.failed && !p.on))) return null
  const mine = w.courseId === course.id
  const started = p.planned || p.problemsDone > 0
  const error = !p.on && AI_ERRORS[w.note]
  return <section className="writer">
    <div><h2>{p.on ? 'AI is writing this course' : started ? 'This course is not finished yet' : 'Turn this into a full course'}</h2>
      {p.on ? <p className="clip">{mine ? w.until ? `${w.note}. Continues at ${new Date(w.until).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : w.note || w.label : 'Waiting for its turn'}</p>
        : started ? <p>{p.added ? 'There are new files that are not part of the topics yet. ' : ''}{p.failed ? `AI could not write ${p.failed} ${p.failed === 1 ? 'part' : 'parts'}, so you see the original pages there. ` : ''}The rest can be written now.</p>
        : <p>AI explains every topic from your lectures and typesets all problems and solutions as clean text. Your files are sent to the free AI models for this.</p>}
      {error && <p className="bad">{error}</p>}
      {(started || p.on) && <><div className="meter"><i style={{ width: `${all ? (100 * done) / all : 0}%` }} /></div><p className="fine">{p.planned ? `${p.topicsDone} of ${p.topics} topics, ` : ''}{p.problemsDone} of {p.problems} problems.{p.on && ' You can study meanwhile. It goes on while akademiq is open.'}</p></>}
    </div>
    {backend.signedIn() ? p.on ? <button onClick={() => void stopWriting(course.id)}>Pause</button> : <button className="main" onClick={() => void startWriting(course.id)}>{started ? 'Continue' : 'Write the course with AI'}</button> : <p>Sign in to use this.</p>}
  </section>
}

export function TopicList({ course, plan, files, done, lessons }: { course: CourseRec; plan: PlanRec; files: FileRec[]; done: Set<string>; lessons: Set<string> }) {
  const known = new Set(files.filter(f => f.category === 'exercise' || f.category === 'exam').flatMap(problemsOf).map(p => p.key))
  return <ol className="topics">{plan.topics.map((t, i) => {
    const ps = t.problems.filter(k => known.has(k)), n = ps.filter(k => done.has(k)).length, ready = lessons.has(`${course.id}/${t.id}`)
    return <li key={t.id}><a href={`#/c/${course.id}/t/${t.id}`} className={ready ? '' : 'waiting'}><span className="no">{i + 1}</span><span className="what"><b>{t.title}</b><span>{t.summary}</span></span><span className="how">{ready ? `${n} of ${ps.length} problems done` : 'Not written yet'}</span></a></li>
  })}</ol>
}

export function TopicPage({ courseId, topicId }: { courseId: string; topicId: string }) {
  const d = useLive(async () => {
    const [course, plan, lesson, files, progress] = await Promise.all([db.get('course', courseId), db.get('plan', courseId), db.get('lesson', `${courseId}/${topicId}`), db.list('file', courseId), db.list('progress', courseId)])
    return { course, plan, lesson, files: files.filter(f => !f.deleted), progress: new Map(progress.map(p => [p.id, p.status])) }
  }, ['course', 'plan', 'lesson', 'file', 'progress'], [courseId, topicId])
  if (!d) return null
  const at = d.plan?.topics.findIndex(t => t.id === topicId) ?? -1, topic = d.plan?.topics[at]
  if (!d.course || !topic || !d.plan) return <main className="home"><div className="home-in"><p>This topic is no longer in the course.</p><button onClick={() => go(`/c/${courseId}`)}>Back to the course</button></div></main>
  const all = new Map(d.files.filter(f => f.category === 'exercise' || f.category === 'exam').flatMap(problemsOf).map(p => [p.key, p]))
  const problems = topic.problems.map(k => all.get(k)).filter((p): p is Problem => !!p)
  const bySheet = new Map<string, Problem[]>()
  for (const p of problems) bySheet.set(p.file.id, [...(bySheet.get(p.file.id) ?? []), p])
  const name = NAMES[d.course.lang], next = d.plan.topics[at + 1]
  return <main className="course" lang={d.course.lang}>
    <header className="bar"><HomeButton /><button className="icon" aria-label="Back to the course" onClick={() => go(`/c/${courseId}`)}><Icon name="back" /></button><span className="grow" /><button className="icon" aria-label="Previous topic" disabled={at < 1} onClick={() => go(`/c/${courseId}/t/${d.plan!.topics[at - 1].id}`, true)}><Icon name="back" /></button><span className="pos">{at + 1} / {d.plan.topics.length}</span><button className="icon" aria-label="Next topic" disabled={!next} onClick={() => go(`/c/${courseId}/t/${next!.id}`, true)}><Icon name="next" /></button></header>
    <article className="lesson" key={topicId}>
      <h1>{topic.title}</h1><p className="lead">{topic.summary}</p>
      {!d.lesson && <><p className="note">This topic is not written yet. The problems below are ready to use.</p><WriterPanel course={d.course} /></>}
      {d.lesson?.sections.map(s => <section key={s.kind} className={'part ' + s.kind}><h2>{name[s.kind]}</h2><Content text={s.text} images={d.lesson!.images} /></section>)}
      {!!d.lesson?.cards.length && <section className="part"><h2>{name.cards}</h2><Cards lesson={d.lesson} /></section>}
      {problems.length > 0 && <section className="part"><h2>{name.practise}</h2><ul className="sheets">{[...bySheet].map(([id, ps]) => <li key={id}><a className="sheet-name" href={'#' + link(ps[0])}><b>{pretty(ps[0].file.name)}</b><span>{ps[0].file.category === 'exam' ? 'Past exam' : 'Exercise sheet'}</span></a><div className="chips">{ps.map(p => <a key={p.key} className={'chip ' + (d.progress.get(p.key) ?? 'open')} href={'#' + link(p)} title={p.marker.title}>{p.marker.label || 'All'}</a>)}</div></li>)}</ul></section>}
      {d.lesson && <p className="fine">Written by AI ({d.lesson.model}) from your lecture files: {[...new Set(topic.sources.map(s => { const f = d.files.find(x => x.id === s.fileId); return f && `${pretty(f.name)}, pages ${s.from} to ${s.to}` }))].filter(Boolean).join('; ')}. It can contain mistakes. <button className="text" onClick={() => void rewrite(courseId, d.lesson!)}>Write this topic again</button></p>}
      {next && <a className="button main-link" href={`#/c/${courseId}/t/${next.id}`}>Next: {next.title}</a>}
    </article>
  </main>
}
/** Clears the lesson, which puts it back in line. */
async function rewrite(courseId: string, l: LessonRec) { await db.remove('lesson', l.id); await startWriting(courseId) }

function Cards({ lesson }: { lesson: LessonRec }) {
  const [i, setI] = useState(0), [open, setOpen] = useState(false)
  const c = lesson.cards[i], n = lesson.cards.length
  const move = (d: number) => { setI((i + d + n) % n); setOpen(false) }
  return <div className="cards"><div className="card" aria-live="polite"><Rich text={c.q} />{open ? <div className="answer"><Rich text={c.a} /></div> : <button onClick={() => setOpen(true)}>Show answer</button>}</div>
    <div className="row"><button className="icon" aria-label="Previous question" onClick={() => move(-1)}><Icon name="back" /></button><span className="pos">{i + 1} / {n}</span><button className="icon" aria-label="Next question" onClick={() => move(1)}><Icon name="next" /></button></div></div>
}
