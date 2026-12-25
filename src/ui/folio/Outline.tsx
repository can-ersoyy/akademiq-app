import { useEffect, useRef, useState, type ReactNode } from 'react'
import DOMPurify from 'dompurify'
import { Dialog, IconButton } from '../kit'

interface Entry { el: HTMLElement; html: string; deep: boolean }
const PARTS = 'main .part > h2, main .explanation .content h3, main .settings > section > h2, main .read-sheet > section > h2'
/** A heading without what can be pressed in it. It was cleaned when it was drawn, and is cleaned again here. */
const inner = (h: HTMLElement) => DOMPurify.sanitize(h.innerHTML, { FORBID_TAGS: ['button', 'img', 'style', 'form', 'input', 'iframe', 'a', 'svg'], FORBID_ATTR: ['id', 'tabindex', 'role'] })
const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches

/** The headings of the page as they are now, read from the page itself, and the one that is being read. */
function useOutline(): { list: Entry[]; at: number } {
  const [list, setList] = useState<Entry[]>([]), [at, setAt] = useState(0), now = useRef<Entry[]>([])
  useEffect(() => {
    let frame = 0, last = ''
    const look = () => {
      const l = now.current, end = innerHeight + scrollY >= document.documentElement.scrollHeight - 4
      let n = 0
      l.forEach((e, i) => { if (e.el.getBoundingClientRect().top < Math.min(200, innerHeight / 3)) n = i })
      setAt(end && scrollY > 0 ? l.length - 1 : n)
    }
    const read = () => {
      const found = [...document.querySelectorAll<HTMLElement>(PARTS)].filter(h => !h.closest('.box')), sig = found.map(h => h.tagName + h.textContent).join('\n')
      if (sig !== last || found.some((h, i) => h !== now.current[i]?.el)) { last = sig; now.current = found.map(el => ({ el, html: inner(el), deep: el.tagName === 'H3' })); setList(now.current) }
      look()
    }
    const soon = (f: () => void) => () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(f) }
    // The page fills up step by step: the text first, then its quizzes and problems.
    const main = document.querySelector('main'), seen = new MutationObserver(soon(read)), move = soon(look)
    read(); if (main) seen.observe(main, { childList: true, subtree: true })
    addEventListener('scroll', move, { passive: true }); addEventListener('resize', move)
    return () => { cancelAnimationFrame(frame); seen.disconnect(); removeEventListener('scroll', move); removeEventListener('resize', move) }
  }, [])
  return { list, at }
}

/** "On this page": the headings, with the one that is being read marked. */
export function Outline({ onGo }: { onGo?: () => void }) {
  const { list, at } = useOutline()
  if (list.length < 2) return null
  const to = (e: Entry) => { onGo?.(); setTimeout(() => { e.el.scrollIntoView({ block: 'start', behavior: still() ? 'auto' : 'smooth' }); e.el.tabIndex = -1; e.el.focus({ preventScroll: true }) }, onGo ? 60 : 0) }
  return <nav className="fo-outline" aria-label="On this page"><ol>{list.map((e, i) => <li key={i} className={e.deep ? 'deep' : ''}><button type="button" aria-current={i === at ? 'true' : undefined} onClick={() => to(e)} dangerouslySetInnerHTML={{ __html: e.html }} /></li>)}</ol></nav>
}

/** The same behind a button, for screens without room for the margin. */
export function OutlineButton() {
  const [open, setOpen] = useState(false)
  return <><IconButton className="fo-outline-button" label="On this page" icon="contents" aria-haspopup="dialog" onClick={() => setOpen(true)} />{open && <Dialog title="On this page" onClose={() => setOpen(false)}><Outline onGo={() => setOpen(false)} /></Dialog>}</>
}

/** The margin at the right of a page. It stays in sight while the page moves. */
export function Margin({ children }: { children?: ReactNode }) {
  return <aside className="fo-margin" aria-label="Margin of the page"><h2>On this page</h2><Outline />{children}</aside>
}
