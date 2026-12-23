import { useEffect, useState } from 'react'
import * as db from '../lib/db'
import { answer, queue, type Grade, type Item } from '../lib/review'
import { HomeButton } from './Main'
import { Icon, Rich } from './bits'
import { go, useLive } from './hooks'
import { Content } from './Reader'

/** Spaced repetition: the cards of the chapters and the explained terms come back before they are forgotten. */
export function Review({ courseId }: { courseId: string }) {
  const course = useLive(() => db.get('course', courseId), ['course'], [courseId])
  const [items, setItems] = useState<Item[] | null>(null), [i, setI] = useState(0), [open, setOpen] = useState(false)
  useEffect(() => { let live = true; void queue(courseId).then(l => { if (live) setItems(l) }, () => setItems([])); return () => { live = false } }, [courseId])
  if (!items || !course) return null
  const item = items[i]
  const grade = (g: Grade) => {
    if (!item) return
    void answer(courseId, item, g)
    setOpen(false)
    // Forgotten items stay in the line, at its end: they come back today.
    setItems(list => { const rest = list!.filter(x => x !== item); return g === 'again' ? [...rest, item] : rest })
  }
  return <main className="course">
    <header className="bar"><HomeButton /><button className="icon" aria-label="Back to the course" onClick={() => go(`/c/${courseId}`)}><Icon name="back" /></button></header>
    <div className="course-in narrow">
      <h1>Review</h1>
      <p className="fine">{items.filter(x => x.review).length} to repeat · {items.filter(x => !x.review).length} new</p>
      {item ? <section className="review">
        <p className="fine">{i + 1} of {items.length}{item.review ? ` · last interval ${item.review.days === 1 ? '1 day' : `${item.review.days} days`}` : ' · new'}{item.href && <> · <a href={item.href}>To the topic</a></>}</p>
        <div className="card question"><Rich text={item.q} /></div>
        {open && <div className="card answer"><Content text={item.a} images={[]} /></div>}
        {open ? <div className="row">
          <button className="danger" onClick={() => grade('again')}>Forgotten</button>
          <button onClick={() => grade('hard')}>Hard</button>
          <button onClick={() => grade('got')}>Got it</button>
          <button className="main" onClick={() => grade('easy')}>Easy</button>
        </div> : <div className="row"><button className="main" onClick={() => setOpen(true)}>Show answer</button></div>}
        <p className="fine">Forgotten items come back today. Remembered ones take longer each time, so they come back shortly before they would be forgotten.</p>
      </section>
      : <p>Nothing to repeat now. Cards and explained terms come back here — read a chapter or explain a term to add more.</p>}
    </div>
  </main>
}
