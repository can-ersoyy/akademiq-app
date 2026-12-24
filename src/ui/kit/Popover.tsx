import type { ReactElement, ReactNode } from 'react'
import { Popover as Base } from '@base-ui/react/popover'

/** Small choices that belong to one button. They open next to it, and the page stays in sight. */
export function Popover({ title, trigger, children }: { title: string; trigger: ReactElement<Record<string, unknown>>; children: ReactNode }) {
  return <Base.Root>
    <Base.Trigger render={trigger} />
    <Base.Portal><Base.Positioner className="popover-at" sideOffset={8} align="end" collisionPadding={12}>
      <Base.Popup className="popover"><Base.Title className="popover-title">{title}</Base.Title>{children}</Base.Popup>
    </Base.Positioner></Base.Portal>
  </Base.Root>
}
