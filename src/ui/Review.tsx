import { useEffect, useState } from 'react'
import { answer, queue, type Grade, type Item } from '../lib/review'
import { Rich } from './bits'
import { Content } from './Reader'
import { Button, Row } from './kit'

/** Spaced repetition: the cards of the chapters and the explained terms come back before they are forgotten.
 *  Rendered inside the Course as the "Review" tab, so it has no header of its own. */
export function Review({ courseId }: { courseId: string }) {
  const [items, setItems] = useState<Item[] | null>(null), [i, setI] = useState(0), [open, setOpen] = useState(false)
  useEffect(() => { let live = true; void queue(courseId).then(l => { if (live) setItems(l) }, () => setItems([])); return () => { live = false } }, [courseId])
  if (!items) return null
  const item = items[i]
  const grade = (g: Grade) => {
    if (!item) return
    void answer(courseId, item, g)
    setOpen(false)
    // Forgotten items stay in the line, at its end: they come back today.
    setItems(list => { const rest = list!.filter(x => x !== item); return g === 'again' ? [...rest, item] : rest })
  }
  return <section className="review">
    <p className="fine">{items.filter(x => x.review).length} to repeat · {items.filter(x => !x.review).length} new</p>
    {item ? <>
      <p className="fine">{i + 1} of {items.length}{item.review ? ` · last interval ${item.review.days === 1 ? '1 day' : `${item.review.days} days`}` : ' · new'}{item.href && <> · <a href={item.href}>To the topic</a></>}</p>
      <div className="card question"><Rich text={item.q} /></div>
      {open && <div className="card answer"><Content text={item.a} images={[]} /></div>}
      {open ? <Row>
        <Button variant="danger" onClick={() => grade('again')}>Forgotten</Button>
        <Button onClick={() => grade('hard')}>Hard</Button>
        <Button onClick={() => grade('got')}>Got it</Button>
        <Button variant="primary" onClick={() => grade('easy')}>Easy</Button>
      </Row> : <Row><Button variant="primary" onClick={() => setOpen(true)}>Show answer</Button></Row>}
      <p className="fine">Forgotten items come back today. Remembered ones take longer each time, so they come back shortly before they would be forgotten.</p>
    </> : <p>Nothing to repeat now. Cards and explained terms come back here — read a chapter or explain a term to add more.</p>}
  </section>
}
