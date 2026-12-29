import { useEffect, useRef, type ReactNode } from 'react'
import * as db from '../lib/db'
import { HEADINGS, isRtl } from '../lib/languages'
import type { Shown } from '../lib/translate'
import type { CourseRec, PlanRec, Topic } from '../lib/types'
import { Explain } from './Explain'
import { useLive } from './hooks'
import { DepthTag } from './Length'
import { FormulaPlay } from './FormulaLab'
import { Content, Jump } from './Reader'
import { Rewriting, Unwritten, WriteAgain } from './Topics'

/** Where each lecture was left, so that a look at the problem in between does not lose the place. */
const places = new Map<string, number>()

/** The written lecture of a topic, next to the paper. */
export function Lecture({ course, plan, shown, topic, size, tools, onTopic }: { course: CourseRec; plan: PlanRec; shown: Shown; /** Missing if no topic is known for the problem. */ topic?: Topic; size: number; tools: ReactNode; onTopic: (id: string) => void }) {
  const id = topic ? `${course.id}/${topic.id}` : ''
  const d = useLive(async () => ({ id, lesson: id ? await db.get('lesson', id) : undefined }), ['lesson'], [id])
  const names = shown.plan(course, plan).topics, name = names.find(t => t.id === topic?.id)
  const own = d?.id === id ? d.lesson : undefined, lesson = own && shown.lesson(own), tongue = lesson !== own ? shown.lang : '', lang = tongue || course.lang
  const box = useRef<HTMLDivElement>(null), ready = !!lesson
  useEffect(() => {
    const el = box.current, want = places.get(id) ?? 0
    if (!el || !ready) return
    // Figures and drawings come in later and make the text longer, so it tries again until the place is there.
    const seek = () => { if (want) el.scrollTop = want; if (!want || el.scrollTop >= want - 1) stop() }
    const grow = new ResizeObserver(seek), hands = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const
    let seeking = true
    const stop = () => { seeking = false; grow.disconnect(); hands.forEach(h => el.removeEventListener(h, stop)) }
    const keep = () => { if (!seeking) places.set(id, el.scrollTop) }
    hands.forEach(h => el.addEventListener(h, stop, { passive: true })); el.addEventListener('scroll', keep, { passive: true })
    for (const s of el.children) grow.observe(s)
    seek()
    return () => { stop(); el.removeEventListener('scroll', keep) }
  }, [id, ready])
  return <>
    <div className="pane-tools"><select className="lecture-topic" aria-label="Topic of the lecture" value={topic?.id ?? ''} onChange={e => onTopic(e.target.value)}>{!topic && <option value="" disabled>Choose a topic</option>}{names.map((t, i) => <option key={t.id} value={t.id}>{i + 1}. {t.title}</option>)}</select>{lesson && tools}{lesson && shown.lang && !tongue && <span className="fine">Not translated yet.</span>}</div>
    <div key={id} ref={box} className="read lecture" lang={lang} dir={isRtl(lang) ? 'rtl' : undefined} style={{ fontSize: `${size}rem` }}>
      {!topic && <p>This problem is not linked to a topic. Choose one above to read its lecture.</p>}
      {name && <div><h2>{name.title}</h2>{lesson && <DepthTag depth={lesson.depth} />}<p className="fine">{name.summary}</p></div>}
      {topic && lesson && <Rewriting course={course} topicId={topic.id} />}
      {topic && d?.id === id && !lesson && <Unwritten course={course} topicId={topic.id} problems={false} />}
      {lesson?.sections.map(s => <section key={s.kind} className={'part ' + s.kind}><h3>{HEADINGS[lang][s.kind]}</h3>{s.kind === 'explanation' && <Jump text={s.text} />}<Explain place={`${id}/${s.kind}${tongue && '@' + tongue}`} where={{ courseId: course.id, title: name?.title ?? '' }} edit={course.archived || lesson.missing?.length ? undefined : { kind: 'lesson', part: s.kind, id, courseId: course.id, lang: tongue || undefined, title: name?.title ?? '' }}><FormulaPlay all={s.kind === 'formulas'}><Content text={s.text} images={lesson.images} lang={lang} course={course.id} edit={!course.archived} /></FormulaPlay></Explain></section>)}
      {topic && lesson && <a href={`#/c/${course.id}/t/${encodeURIComponent(topic.id)}`}>Open the whole topic</a>}
      {topic && lesson && <WriteAgain course={course} topicId={topic.id} />}
    </div>
  </>
}
