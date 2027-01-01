import { useSyncExternalStore, type ReactNode } from 'react'
import type { User } from '../lib/backend'
import * as db from '../lib/db'
import { onWriter, progressOf, writerState } from '../lib/writer'
import { openCommandPalette } from './CommandPalette'
import { MobileTabs } from './MobileHome'
import { go, useLive, useRoute } from './hooks'
import { PullToSync } from './PullToSync'
import { SyncBadge } from './Sync'
import { QuotaPill } from './Quota'
import { ThemeButton } from './Theme'
import { Icon, IconButton } from './kit'

/** The parts of akademiq. A new part needs an entry here and its page in App.tsx. */
const PARTS = [['/', 'Courses'], ['/inbox', 'Inbox'], ['/daily', 'Daily'], ['/analytics', 'Analytics']] as const

/** Shows in the top bar when AI is generating content in another course in the background. */
export function WritingPill() {
  const w = useSyncExternalStore(onWriter, writerState)
  const route = useRoute()
  const parts = route.split('/').map(s => decodeURIComponent(s))
  const currentCourseId = parts[1] === 'c' ? (parts[2] ?? '') : ''
  const activeId = w.courseId && w.courseId !== currentCourseId ? w.courseId : null
  const info = useLive(async () => {
    if (!activeId) return null
    const [course, p] = await Promise.all([db.get('course', activeId), progressOf(activeId)])
    return { title: course?.title ?? 'Course', p }
  }, ['course', 'plan', 'lesson', 'typeset', 'file'], [activeId, w.unit, w.label])

  if (!activeId || !info) return null
  const { p } = info
  const total = p.topics + p.problems + p.sets + p.extras
  const done = p.topicsDone + p.problemsDone + p.setsDone + p.extrasDone
  const status = w.until > Date.now() ? 'waiting' : total > 0 ? `${done}/${total}` : 'writing'
  const detail = w.until > Date.now() ? `${w.note || 'Waiting'} — ${info.title}` : `${info.title}: ${w.label || 'Writing with AI'}${total > 0 ? ` (${done} of ${total})` : ''}`
  return <a className="writing-pill" href={`#/c/${activeId}`} title={detail} aria-label={`Background AI generation: ${detail}`}>
    <Icon name="spark" size={14} />
    <span className="writing-pill-name">{info.title}</span>
    <b>{status}</b>
  </a>
}

/** The top of every main page, with the menu between the parts. */
export function MainTop({ at, user, onAccount }: { at: (typeof PARTS)[number][0]; user: User | null; onAccount: () => void }): ReactNode {
  return <>
    <header className="bar main-bar"><span className="logo">akademiq</span>
      <nav className="parts" aria-label="Main menu">{PARTS.map(([to, name]) => <a key={to} href={'#' + to} aria-current={to === at ? 'page' : undefined}>{name}</a>)}</nav>
      <span className="grow" /><WritingPill /><QuotaPill /><SyncBadge user={user} onAccount={onAccount} /><IconButton label="Search and jump (Ctrl+K)" icon="find" onClick={openCommandPalette} /><ThemeButton /><IconButton label="Settings" icon="gear" onClick={() => go('/settings')} /></header>
    <PullToSync signedIn={!!user} />
    <MobileTabs at={at} />
  </>
}

/** Leads back to the main page from everywhere. The choice of the look is right beside it, except where a page has little room. */
export function HomeButton({ disabled, alone }: { disabled?: boolean; alone?: boolean }) {
  return <><IconButton label="Main page" icon="home" disabled={disabled} onClick={() => go('/')} />{!alone && <ThemeButton />}{!alone && <WritingPill />}</>
}
