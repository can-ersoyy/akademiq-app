import { useEffect, useRef, useState, type ReactNode } from 'react'
import * as db from '../lib/db'
import { pretty } from '../lib/course'
import { findPage, readable, type Found, type PageRef } from '../lib/pageref'
import { pdfOf } from '../lib/pdf'
import { allowed, spotOf } from '../lib/tutor'
import { isVideoNotes } from '../lib/video'
import { Citing } from './bits'
import { useLive } from './hooks'
import { Button, ButtonLink, Dialog, IconButton, Notice } from './kit'

/** Everything in a course that names a slide or page, wherever it stands, shows that page when it is clicked. */
export function PageRefs({ route, children }: { route: string; children: ReactNode }) {
  const [, a, id = ''] = route.split('/').map(s => { try { return decodeURIComponent(s) } catch { return s } }), courseId = a === 'c' ? id : '', spot = spotOf(route)?.spot
  const attempt = spot?.kind === 'exam' ? spot.attemptId : ''
  const on = useLive(async () => {
    if (!courseId) return false
    // The slides are closed during an exam, like everything else that helps.
    if (spot?.kind === 'exam' && !allowed(spot, await db.get('attempt', attempt))) return false
    return (await db.list('file', courseId)).some(readable)
  }, ['file', 'attempt'], [courseId, attempt]) ?? false
  const [open, setOpen] = useState<{ ref: PageRef; found: Found } | null>(null)
  useEffect(() => setOpen(null), [route])

  const show = async (el: HTMLElement) => {
    const ref: PageRef = { page: Number(el.dataset.page), to: Number(el.dataset.to), ...(el.dataset.counted ? { counted: true } : {}) }
    if (!(ref.page > 0)) return
    const place = el.closest<HTMLElement>('[data-place]')?.dataset.place ?? '', block = el.closest('p, li, td, th, h2, h3, h4, blockquote, [data-rich]') ?? el, side = (end: boolean) => { const r = document.createRange(); r.selectNodeContents(block); if (end) r.setStartAfter(el); else r.setEndBefore(el); return r.toString() }
    const before = side(false), after = side(true)
    const [files, plan, quiz] = await Promise.all([db.list('file', courseId), db.get('plan', courseId), place.startsWith('quiz/') ? db.get('quiz', place.split('/')[1]) : undefined])
    const topics = plan?.topics ?? [], problem = spot?.kind === 'problem' ? `${spot.fileId}/${spot.markerId}` : ''
    // The text itself knows its topic best. Otherwise it is the one on the screen.
    const own = topics.find(t => `/${place}/`.includes(`/${courseId}/${t.id}/`)), topic = own ?? topics.find(t => (quiz ? t.id === quiz.topicId : spot?.kind === 'topic' ? t.id === spot.topicId : !!problem && t.problems.includes(problem)))
    const lesson = own && await db.get('lesson', `${courseId}/${own.id}`), film = own?.sources.some(s => files.some(f => f.id === s.fileId && isVideoNotes(f)))
    const found = findPage(ref, { files, sources: topic?.sources, counted: lesson?.depth && lesson.depth !== 'short' && !film ? lesson.images : undefined, open: spot?.kind === 'file' || spot?.kind === 'problem' ? spot.fileId : undefined, before, after })
    setOpen({ ref, found })
  }
  // Caught on the way down: a reference inside of an explained passage shows its page, not the explanation.
  const hit = (e: React.SyntheticEvent) => (e.target as Element).closest?.<HTMLElement>('.page-ref[data-page]') ?? null
  return <Citing value={on}>
    <div className="page-refs" onClickCapture={e => { const el = hit(e); if (!el || !getSelection()?.isCollapsed) return; e.stopPropagation(); void show(el) }}
      onKeyDownCapture={e => { const el = e.key === 'Enter' || e.key === ' ' ? hit(e) : null; if (!el || el !== e.target) return; e.preventDefault(); e.stopPropagation(); void show(el) }}>{children}</div>
    {open && <PagePreview courseId={courseId} {...open} onClose={() => setOpen(null)} />}
  </Citing>
}

function PagePreview({ courseId, ref: { page: asked, to }, found, onClose }: { courseId: string; ref: PageRef; found: Found; onClose: () => void }) {
  const [at, setAt] = useState(0), place = found.places[at], [page, setPage] = useState(place?.page ?? asked), [pages, setPages] = useState(0), [state, setState] = useState<'' | 'busy' | 'bad'>('busy'), [why, setWhy] = useState(''), [tries, setTries] = useState(0)
  const cv = useRef<HTMLCanvasElement>(null), sha = place?.file.sha, missing = pages > 0 && page > pages
  useEffect(() => {
    if (!sha) return
    let live = true, stop = () => {}
    setState('busy')
    const run = async () => {
      const pdf = await pdfOf(sha)
      if (!live) return
      setPages(pdf.numPages)
      if (page > pdf.numPages) { setState(''); return }
      const p = await pdf.getPage(page), v = p.getViewport({ scale: 1 }), c = cv.current
      if (!live || !c) return
      const scale = Math.min(4, (Math.max(c.parentElement!.clientWidth, 700) * Math.min(2, devicePixelRatio || 1)) / v.width)
      // Drawn aside first, so that the page before stays until this one is ready.
      const next = document.createElement('canvas'); next.width = Math.round(v.width * scale); next.height = Math.round(v.height * scale)
      const task = p.render({ canvas: next, viewport: p.getViewport({ scale }), background: '#ffffff' }); stop = () => task.cancel()
      await task.promise
      if (!live) return
      c.width = next.width; c.height = next.height; c.style.setProperty('--ratio', `${v.width / v.height}`); c.getContext('2d')!.drawImage(next, 0, 0); next.width = 0
      setState('')
    }
    run().catch(e => { if (live) { setWhy(/^This file /.test((e as Error)?.message) ? (e as Error).message : 'This page could not be shown.'); setState('bad') } })
    return () => { live = false; stop() }
  }, [sha, page, tries])
  const last = pages || page, turn = (d: number) => setPage(p => Math.max(1, Math.min(last, p + d)))
  useEffect(() => {
    const key = (e: KeyboardEvent) => { const d = e.key === 'ArrowRight' || e.key === 'PageDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'PageUp' ? -1 : 0; if (d && !(e.target as Element).closest?.('select, input, textarea')) { e.preventDefault(); turn(d) } }
    addEventListener('keydown', key); return () => removeEventListener('keydown', key)
  }, [last])
  if (!place) return <Dialog title={`Page ${asked}`} onClose={onClose}><p>The file with this page is not in the course any more.</p></Dialog>
  const name = pretty(place.file.name), pick = (i: number) => { setAt(i); setPage(found.places[i].page); setPages(0) }
  return <Dialog title={name} wide onClose={onClose}>
    <div className="page-view">
      <div className="page-tools"><IconButton label="Previous page" icon="back" disabled={page <= 1} onClick={() => turn(-1)} /><span className="pos" role="status">{page}{pages ? ` / ${pages}` : ''}</span><IconButton label="Next page" icon="next" disabled={page >= last} onClick={() => turn(1)} />
        {found.places.length > 1 && <select aria-label="File" value={at} onChange={e => pick(Number(e.target.value))}>{found.places.map((p, i) => <option key={p.file.id} value={i}>{pretty(p.file.name)}</option>)}</select>}
        <ButtonLink href={`#/c/${courseId}/f/${place.file.id}`} onClick={onClose}>Open the file</ButtonLink></div>
      {!found.sure && at === 0 && page === place.page && <p className="fine">The text does not say which file it means. If this is the wrong one, choose another above.</p>}
      {to > asked && page === place.page && !missing && <p className="fine">The text means {to - asked + 1} pages, beginning with this one.</p>}
      {missing && <Notice as="p">{name} has only {pages} pages, so there is no page {page}.{found.places.length > 1 && ' Another file may be meant.'}</Notice>}
      {state === 'bad' && <Notice as="p" error role="alert"><span>{why}</span><Button onClick={() => setTries(tries + 1)}>Try again</Button></Notice>}
      <div className={'page-sheet' + (state === 'busy' ? ' busy' : '')} hidden={missing || state === 'bad'} aria-busy={state === 'busy'}><canvas ref={cv} role="img" aria-label={`Page ${page} of ${name}`} /></div>
    </div>
  </Dialog>
}
