import { useLayoutEffect, useRef } from 'react'
import { cx, Tipped } from '../kit'
import type { Cell } from './overview'

const SAYS: Record<Cell['state'], string> = { open: '', started: 'started', done: 'done', wrong: 'not right' }
/** How much of the day is done: one mark for each task, without numbers, because the tasks have none. */
export const Marks = ({ cells, label }: { cells: Cell[]; label: string }) => <div className="fo-marks" role="img" aria-label={label}>{cells.map(c => <i key={c.key} className={`is-${c.state}`} />)}</div>
/**
 * The register, like the thumb index at the edge of a book: one cell for each topic, problem or question. Filled is done,
 * half filled is started, and the one that is open now sticks out. It shows how far something is and leads to every place in it.
 * `strip`: one line that scrolls, with the open cell in sight.
 */
export function Register({ cells, label, here, onPick, strip }: { cells: Cell[]; label: string; here?: string; onPick?: (key: string) => void; strip?: boolean }) {
  const box = useRef<HTMLOListElement>(null)
  useLayoutEffect(() => {
    const l = box.current, a = strip && l?.querySelector<HTMLElement>('[aria-current]')
    if (l && a) l.scrollLeft = a.offsetLeft - (l.clientWidth - a.offsetWidth) / 2
  }, [here, strip, cells.length])
  return <ol ref={box} className={cx('fo-reg', strip && 'in-line')} aria-label={label}>{cells.map(c => {
    const on = c.key === here, tip = [c.name, c.note].filter(Boolean).join(', ') || c.label, says = [`${c.label}${c.name ? `: ${c.name}` : ''}`, c.note ?? SAYS[c.state]].filter(Boolean).join(', ')
    const props = { className: `fo-cell is-${c.state}`, 'aria-label': says, 'aria-current': on ? 'true' as const : undefined }
    return <li key={c.key}><Tipped text={tip}>{c.href ? <a {...props} href={c.href}>{c.label}</a> : onPick ? <button type="button" {...props} onClick={() => onPick(c.key)}>{c.label}</button> : <span role="img" {...props}>{c.label}</span>}</Tipped></li>
  })}</ol>
}
