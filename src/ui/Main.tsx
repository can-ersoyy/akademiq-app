import { useEffect, type ReactNode } from 'react'
import type { User } from '../lib/backend'
import { go } from './hooks'
import { PullToSync } from './PullToSync'
import { SyncBadge } from './Sync'
import { QuotaPill } from './Quota'
import { ThemeButton } from './Theme'
import { IconButton } from './kit'
import { hold, SPINE, useFolio, useMedia } from './folio/look'

/** The parts of akademiq. A new part needs an entry here and its page in App.tsx. */
const PARTS = [['/', 'Courses'], ['/inbox', 'Inbox'], ['/daily', 'Daily'], ['/analytics', 'Analytics']] as const

/** The top of every main page, with the menu between the parts. */
export function MainTop({ at, user, onAccount }: { at: (typeof PARTS)[number][0]; user: User | null; onAccount: () => void }): ReactNode {
  // The spine of Folio holds all of this. Without room for it, the places are in the bar at the bottom.
  const folio = useFolio(), spine = useMedia(SPINE) && folio
  return <>
    {!spine && <header className="bar main-bar"><span className="logo">akademiq</span>
      {!folio && <nav className="parts" aria-label="Main menu">{PARTS.map(([to, name]) => <a key={to} href={'#' + to} aria-current={to === at ? 'page' : undefined}>{name}</a>)}</nav>}
      <span className="grow" /><QuotaPill /><SyncBadge user={user} onAccount={onAccount} /><ThemeButton /><IconButton label="Settings" icon="gear" onClick={() => go('/settings')} /></header>}
    <PullToSync signedIn={!!user} />
  </>
}

/** Leads back to the main page from everywhere. The choice of the look is right beside it, except where a page has little room. */
export function HomeButton({ disabled, alone }: { disabled?: boolean; alone?: boolean }) {
  // In Folio the way home is around the page. Only the desk of a small screen has nothing around it.
  useEffect(() => (disabled ? hold() : undefined), [disabled])
  if (useFolio() && !alone) return null
  return <><IconButton label="Main page" icon="home" disabled={disabled} onClick={() => go('/')} />{!alone && <ThemeButton />}</>
}
