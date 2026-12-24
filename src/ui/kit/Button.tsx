import type { ComponentProps } from 'react'
import { Icon } from './Icon'
import { Tipped } from './Tooltip'

export type Variant = 'plain' | 'primary' | 'danger' | 'text'
/** The class names are the hooks of kit.css. Nothing else should write them by hand. */
const CLASS: Record<Variant, string> = { plain: '', primary: 'main', danger: 'danger', text: 'text' }
export const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(' ') || undefined

/** Any button with words. Without a `type` it sends the form around it, as in plain HTML. */
export function Button({ variant = 'plain', className, ...rest }: ComponentProps<'button'> & { variant?: Variant }) {
  return <button className={cx(CLASS[variant], className)} {...rest} />
}

/** A link that looks like a button, because it leads to another page. */
export function ButtonLink({ className, ...rest }: ComponentProps<'a'>) { return <a className={cx('button', className)} {...rest} /> }

/** A button with only a sign. `label` is its name for everyone who cannot see the sign, and shows as a tooltip. `hint` replaces the tooltip where more can be said. */
export function IconButton({ label, hint, icon, size, className, children, ...rest }: Omit<ComponentProps<'button'>, 'aria-label' | 'title'> & { label: string; hint?: string; icon?: string; size?: number }) {
  return <Tipped text={hint ?? label}><button className={cx('icon', className)} aria-label={label} {...rest}>{icon ? <Icon name={icon} size={size} /> : children}</button></Tipped>
}
