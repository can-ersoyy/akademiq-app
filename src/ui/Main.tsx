import type { ReactNode } from 'react'
import type { User } from '../lib/backend'
import { Icon } from './bits'
import { go } from './hooks'
import { PullToSync } from './PullToSync'
import { SyncBadge } from './Home'
import { QuotaPill } from './Quota'

/** The parts of akademiq. A new part needs an entry here and its page in App.tsx. */
const PARTS = [['/', 'Courses'], ['/analytics', 'Analytics']] as const

/** The top of every main page, with the menu between the parts. */
export function MainTop({ at, user, onAccount }: { at: (typeof PARTS)[number][0]; user: User | null; onAccount: () => void }): ReactNode {
  return <>
    <header className="bar main-bar"><span className="logo">akademiq</span>
      <nav className="parts" aria-label="Main menu">{PARTS.map(([to, name]) => <a key={to} href={'#' + to} aria-current={to === at ? 'page' : undefined}>{name}</a>)}</nav>
      <span className="grow" /><QuotaPill /><SyncBadge user={user} onAccount={onAccount} /><button className="icon" aria-label="Settings" onClick={() => go('/settings')}><Icon name="gear" /></button></header>
    <PullToSync signedIn={!!user} />
  </>
}

/** Leads back to the main page from everywhere. */
export function HomeButton({ disabled }: { disabled?: boolean }) {
  return <button className="icon" aria-label="Main page" title="Main page" disabled={disabled} onClick={() => go('/')}><Icon name="home" /></button>
}
