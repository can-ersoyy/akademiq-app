import type { ComponentProps, ElementType, ReactNode } from 'react'
import { cx } from './Button'

type As<T extends ElementType> = { as?: T } & Omit<ComponentProps<T>, 'as'>
/** Things below each other, with the same distance everywhere. */
export function Stack<T extends ElementType = 'div'>({ as, className, ...rest }: As<T>) { const Tag: ElementType = as ?? 'div'; return <Tag className={cx('stack', className as string)} {...rest} /> }
/** Things next to each other. They wrap where there is no room. */
export function Row<T extends ElementType = 'div'>({ as, className, ...rest }: As<T>) { const Tag: ElementType = as ?? 'div'; return <Tag className={cx('row', className as string)} {...rest} /> }
/** Something the person should know, marked like with a highlighter. */
export function Notice<T extends ElementType = 'div'>({ as, error, className, ...rest }: As<T> & { error?: boolean }) { const Tag: ElementType = as ?? 'div'; return <Tag className={cx('note', error && 'error', className as string)} {...rest} /> }

/** How far something is. Without `percent` the bar only says that something is happening. `working`: it shows work that runs now, not what the person has done. */
export function Meter({ percent, working, className, ...rest }: Omit<ComponentProps<'div'>, 'children'> & { percent?: number; working?: boolean }) {
  return <div className={cx('meter', working && 'working', percent === undefined && 'endless', className)} {...rest}><i style={percent === undefined ? undefined : { width: `${Math.min(100, Math.max(0, percent))}%` }} /></div>
}

/** A small label. */
export function Badge({ className, ...rest }: ComponentProps<'span'>) { return <span className={cx('badge', className)} {...rest} /> }

/** A page that has nothing to show, and the way out of it. */
export function Missing({ title, children }: { title: string; children?: ReactNode }) {
  return <main className="home"><div className="home-in"><section className="empty"><h1>{title}</h1>{children}</section></div></main>
}
