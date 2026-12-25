import { useEffect, useState } from 'react'
import { answer, next, queue, type Grade, type Item } from '../lib/review'
import { Rich } from './bits'
import { Explain } from './Explain'
import { Content } from './Reader'
import type { Target } from '../lib/rework'
import { Button, Row } from './kit'
import { useFolio } from './folio/look'

export function reviewTarget(courseId: string, itemId: string, side: 'q' | 'a'): Target | undefined {
  if (itemId.startsWith('card:')) {
    const rest = itemId.slice(5), cut = rest.lastIndexOf(':')
    return cut > 0 ? { kind: 'card', id: rest.slice(0, cut), card: Number(rest.slice(cut + 1)), side, courseId, title: 'Review' } : undefined
  }
  if (itemId.startsWith('term:') && side === 'a') return { kind: 'term', id: itemId.slice(5), courseId, title: 'Review' }
  return undefined
}

/** Spaced repetition: the cards of the chapters and the explained terms come back before they are forgotten.
 *  Rendered inside the Course as the "Review" tab, so it has no header of its own. */
export function Review({ courseId }: { courseId: string }) {
  const [items, setItems] = useState<Item[] | null>(null), [i, setI] = useState(0), [open, setOpen] = useState(false), folio = useFolio()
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
  // Folio says on each button when the card would come back.
  const back = (g: Grade) => { if (!folio || !item) return null; const { days } = next(item.review, courseId, item.id, g); return <small>{!days ? 'today' : days === 1 ? '1 day' : `${days} days`}</small> }
  return <section className="review" data-left={folio ? Math.min(3, items.length) : undefined}>
    <p className="fine">{items.filter(x => x.review).length} to repeat · {items.filter(x => !x.review).length} new</p>
    {item ? <>
      <p className="fine">{i + 1} of {items.length}{item.review ? ` · last interval ${item.review.days === 1 ? '1 day' : `${item.review.days} days`}` : ' · new'}{item.href && <> · <a href={item.href}>To the topic</a></>}</p>
      <div className="card question"><Explain place={`review/${item.id}/q`} where={{ courseId, title: 'Review' }} edit={reviewTarget(courseId, item.id, 'q')}><Rich text={item.q} /></Explain></div>
      {open && <div className="card answer"><Explain place={`review/${item.id}/a`} where={{ courseId, title: 'Review' }} edit={reviewTarget(courseId, item.id, 'a')}><Content text={item.a} images={[]} /></Explain></div>}
      {open ? <Row>
        <Button variant="danger" onClick={() => grade('again')}>Forgotten{back('again')}</Button>
        <Button onClick={() => grade('hard')}>Hard{back('hard')}</Button>
        <Button onClick={() => grade('got')}>Got it{back('got')}</Button>
        <Button variant="primary" onClick={() => grade('easy')}>Easy{back('easy')}</Button>
      </Row> : <Row><Button variant="primary" onClick={() => setOpen(true)}>Show answer</Button></Row>}
      <p className="fine">Forgotten items come back today. Remembered ones take longer each time, so they come back shortly before they would be forgotten.</p>
    </> : <p>Nothing to repeat now. Cards and explained terms come back here — read a chapter or explain a term to add more.</p>}
  </section>
}
