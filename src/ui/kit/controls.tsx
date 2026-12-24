import { useEffect, useRef, type ComponentProps, type ReactNode } from 'react'
import { cx } from './Button'

type Tick = Omit<ComponentProps<'input'>, 'type'>
/** A box to tick, or one of several to choose, with its text. The whole line can be pressed. */
export function Check({ children, className, ...rest }: Tick) { return <label className={cx('tick', className)}><input type="checkbox" {...rest} />{children}</label> }
export function Radio({ children, className, ...rest }: Tick) { return <label className={cx('tick', className)}><input type="radio" {...rest} />{children}</label> }

/** Two or three short choices in one piece. Its buttons say with aria-pressed which one is on. */
export function Segmented({ className, ...rest }: ComponentProps<'span'>) { return <span className={cx('seg', className)} {...rest} /> }

/** The parts of a page as links. Where they do not all fit, the one that is open is moved into sight. */
export function NavTabs({ label, tabs }: { label: string; tabs: { href: string; name: ReactNode; on: boolean }[] }) {
  const nav = useRef<HTMLElement>(null), at = tabs.findIndex(t => t.on)
  useEffect(() => {
    const n = nav.current, a = n?.querySelector<HTMLElement>('[aria-current]')
    if (n && a) n.scrollLeft = a.offsetLeft - (n.clientWidth - a.offsetWidth) / 2
  }, [at, tabs.length])
  return <nav ref={nav} className="tabs" aria-label={label}>{tabs.map(t => <a key={t.href} href={t.href} aria-current={t.on ? 'page' : undefined}>{t.name}</a>)}</nav>
}
