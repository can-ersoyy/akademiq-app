import { useEffect, useMemo, useState } from 'react'
import type { User } from '../../lib/backend'
import { isNote } from '../../lib/notes'
import { hasPart, openPart, PARTS } from '../../lib/parts'
import { AddCourse } from '../Home'
import { pageOf } from '../nav'
import { QuotaPill } from '../Quota'
import { SyncBadge } from '../Sync'
import { ThemeButton } from '../Theme'
import { Button, cx, Dialog, DIALOG, Icon, IconButton, Meter } from '../kit'
import { useVolumes, type Volume } from './data'
import { GoTo } from './GoTo'
import { contentsOpen, DOCK, MARGIN, MARGIN_BESIDE, setContents, SPINE, useDocked, useHeld, useMedia, type Place } from './look'
import { countOf, topicCells } from './overview'

/** The places of the app that belong to no course. The bar of a phone has room for exactly these, and the contents. */
const PLACES = [['/', 'Home', 'home'], ['/daily', 'Daily', 'days'], ['/inbox', 'Inbox', 'inbox'], ['/analytics', 'Analytics', 'chart']] as const

/** Leads past the menu, for the keyboard. A link would change the address, because the addresses of akademiq begin with # too. */
const skip = () => { const h = document.querySelector<HTMLElement>('main h1'); if (h) { h.tabIndex = -1; h.focus() } }

/**
 * What stands around every page in Folio: the spine with the places of the app, and the contents of the course beside it.
 * It is drawn before the page and never around it, so that a page stays as it is when the design changes.
 */
export function Shell({ route, user, onAccount }: { route: string; user: User | null; onAccount: () => void }) {
  const [, a, id, b, c, , inTopic] = route.split('/').map(s => decodeURIComponent(s)), course = a === 'c' ? id : ''
  const place: Place = a === 'c' && (b === 'p' || b === 'f' || b === 'split') ? 'desk' : !a ? 'home' : 'page', exam = a === 'c' && b === 'a'
  const wide = useMedia(SPINE), room = useMedia(DOCK), docked = useDocked(place), held = useHeld(), roomy = useMedia(docked ? MARGIN_BESIDE : MARGIN)
  // What stands in front of the page, and the address where it was opened: another page closes it.
  const [front, setFront] = useState<{ what: 'contents' | 'find' | 'add'; at: string } | null>(null), open = front?.what
  const show = (what: NonNullable<typeof front>['what']) => setFront({ what, at: location.hash }), shut = () => setFront(null)
  const volumes = useVolumes(user?.id), here = volumes?.find(v => v.course.id === course)
  useEffect(() => { setFront(f => (f && f.at !== location.hash ? null : f)) }, [route])
  // The colour of the open course is known to its whole page.
  const hue = here?.hue
  useEffect(() => { const r = document.documentElement; if (hue === undefined) return; r.dataset.hue = String(hue); return () => { delete r.dataset.hue } }, [hue])
  // Not in an exam: from there, everything else is out of reach on purpose.
  useEffect(() => {
    if (exam || held) return
    const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'k') { if (document.querySelector(DIALOG)) { setFront(f => (f?.what === 'find' ? null : f)); return } e.preventDefault(); show('find') } }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [exam, held])
  const contents = () => { if (room) setContents(place, !contentsOpen(place)); else show('contents') }
  const at = '/' + (a ?? ''), index = <Contents beside={docked} volumes={volumes} here={here} part={b ?? ''} topic={b === 't' ? c : b === 'p' ? inTopic : undefined} onAdd={() => show('add')} />
  return <div className={cx('fo-shell', docked && 'open', !wide && 'low', roomy && 'roomy')} inert={held}>
    <Button className="fo-skip" onClick={skip}>Skip to the page</Button>
    {wide ? <div className="fo-spine">
      <a className="fo-name" href="#/" aria-label="akademiq, home"><span>akademiq</span></a>
      <IconButton label={docked ? 'Close the contents' : 'Open the contents'} icon="contents" aria-expanded={room ? docked : open === 'contents'} onClick={contents} />
      <IconButton label="Go to a page, course or topic" hint="Go to (Ctrl K)" icon="find" aria-haspopup="dialog" onClick={() => show('find')} />
      <nav aria-label="Main menu">{PLACES.map(([to, name, icon]) => <a key={to} href={'#' + to} aria-current={at === to ? 'page' : undefined}><Icon name={icon} size={21} />{name}</a>)}</nav>
      <span className="grow" />
      <QuotaPill /><SyncBadge user={user} onAccount={onAccount} /><ThemeButton />
      <a className="fo-gear" href="#/settings" aria-current={at === '/settings' ? 'page' : undefined} aria-label="Settings" title="Settings"><Icon name="gear" size={21} /></a>
    </div> : <nav className="fo-low" aria-label="Main menu">
      {PLACES.map(([to, name, icon]) => <a key={to} href={'#' + to} aria-current={at === to ? 'page' : undefined}><Icon name={icon} size={21} />{name}</a>)}
      <button aria-haspopup="dialog" onClick={contents}><Icon name="contents" size={21} />Contents</button>
    </nav>}
    {docked && <aside className="fo-index" aria-label="Contents">{index}</aside>}
    {open === 'contents' && !docked && <Dialog title="Contents" onClose={shut}><Button className="fo-find" onClick={() => show('find')}><Icon name="find" size={18} />Go to a page, course or topic</Button>{/* A link to the page that is open already leads nowhere, so it only closes. */}<div className="fo-index" onClick={e => { if ((e.target as HTMLElement).closest('a')) shut() }}>{index}</div></Dialog>}
    {open === 'find' && <GoTo volumes={volumes ?? []} here={here} onAdd={() => show('add')} onClose={shut} />}
    {open === 'add' && <AddCourse onClose={shut} />}
  </div>
}

/** The contents: in a course its parts and topics, then every other course. */
function Contents({ beside, volumes, here, part, topic, onAdd }: { /** Next to the page, which may say the name of the course itself. */ beside: boolean; volumes?: Volume[]; here?: Volume; part: string; topic?: string; onAdd: () => void }) {
  const cells = useMemo(() => here && topicCells(here, here.plan && here.names.plan(here.course, here.plan).topics), [here])
  if (!volumes) return null
  const others = volumes.filter(v => v !== here && !v.course.archived), files = here?.files.filter(f => !isNote(f)) ?? []
  const has = (t: string) => !!here && hasPart(t, { files, plan: here.plan, reviewable: here.reviewable })
  // Topics, problems and quizzes belong to a part of the course too, but only its own pages are marked.
  const open = here && (pageOf(`/c/${here.course.id}/${part}`) === `/c/${here.course.id}` && !['search', 'sheet', 'link'].includes(part)) ? openPart(part, has) : null
  return <>
    {here && <>
      {beside && open !== null ? <div className="fo-book" data-hue={here.hue} /> : <a className="fo-book" href={`#/c/${here.course.id}`} data-hue={here.hue}>{here.title}</a>}
      <nav className="fo-parts" aria-label="Parts of the course">{PARTS.filter(([t]) => has(t)).map(([t, name]) => <a key={t} href={`#/c/${here.course.id}${t && '/' + t}`} aria-current={open === t ? 'page' : undefined}>{name}</a>)}
        <a href={`#/c/${here.course.id}/sheet`} aria-current={part === 'sheet' ? 'page' : undefined}>Formula sheet</a></nav>
      {!!cells?.length && <nav aria-label="Topics of the course"><ol className="fo-topics">{cells.map(c => <li key={c.key}><a href={c.href} aria-current={c.key === topic ? 'page' : undefined}><span className={`fo-cell is-${c.state}`} aria-hidden>{c.label}</span><span>{c.name}</span><span className="unseen">, {c.note}</span></a></li>)}</ol></nav>}
    </>}
    {(others.length > 0 || !here) && <nav className="fo-books" aria-label={here ? 'Other courses' : 'Courses'}><h2>{here ? 'Other courses' : 'Courses'}</h2>
      {others.length > 0 && <ul>{others.map(v => { const n = countOf(v); return <li key={v.course.id} data-hue={v.hue}><a href={`#/c/${v.course.id}`}><b>{v.title}</b>{!here && n.all > 0 && <><Meter percent={(100 * n.done) / n.all} aria-hidden /><span className="fine">{n.done} of {n.all} problems</span></>}</a></li> })}</ul>}
      <Button variant="text" onClick={onAdd}><Icon name="plus" size={18} />Add course</Button></nav>}
  </>
}
