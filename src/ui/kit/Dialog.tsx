import { useEffect, type ReactNode } from 'react'
import { Dialog as Base } from '@base-ui/react/dialog'
import { IconButton } from './Button'

/** Everything that asks if a dialog is open, or if something is inside one, uses this selector. */
export const DIALOG = '[data-dialog]'

let open = 0
/**
 * The page behind stands still. It keeps its scroll position, which nav.ts remembers for the way back: the lock of
 * Base UI moves the scrolling to the body and would report 0 there. So dialogs only trap the focus and lock here.
 */
function useStill() {
  useEffect(() => {
    const root = document.documentElement
    if (!open++) { root.dataset.still = innerWidth > root.clientWidth ? 'gutter' : 'plain' }
    return () => { if (!--open) delete root.dataset.still }
  }, [])
}

/** A question or a set of choices in front of the page. On phones it stands at the bottom, within reach of the thumb. It is open as long as it is rendered. */
export function Dialog({ title, wide, className, onClose, children }: { title: string; wide?: boolean; className?: string; onClose: () => void; children: ReactNode }) {
  useStill()
  return <Base.Root open modal="trap-focus" onOpenChange={on => { if (!on) onClose() }}>
    <Base.Portal>
      <Base.Backdrop className="dialog-back" />
      <Base.Viewport className="dialog-view">
        <Base.Popup className={'dialog' + (wide ? ' wide' : '') + (className ? ' ' + className : '')} data-dialog aria-modal="true">
          <header className="dialog-head"><Base.Title>{title}</Base.Title><IconButton label="Close" icon="close" onClick={onClose} /></header>
          <div className="dialog-in">{children}</div>
        </Base.Popup>
      </Base.Viewport>
    </Base.Portal>
  </Base.Root>
}
