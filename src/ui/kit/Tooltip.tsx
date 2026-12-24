import type { ReactElement } from 'react'
import { Tooltip } from '@base-ui/react/tooltip'

/** One tooltip for the whole app. Every button only says what stands in it, so a full toolbar costs next to nothing. */
const shared = Tooltip.createHandle<string>()

export function Tipped({ text, children }: { text: string; children: ReactElement<Record<string, unknown>> }) {
  return <Tooltip.Trigger handle={shared} payload={text} delay={500} render={children} />
}
/** Belongs once at the root of the app. */
export function TooltipHost() {
  return <Tooltip.Root handle={shared} disableHoverablePopup>{({ payload }) => <Tooltip.Portal><Tooltip.Positioner className="tooltip-at" sideOffset={6} collisionPadding={8}><Tooltip.Popup className="tooltip">{payload}</Tooltip.Popup></Tooltip.Positioner></Tooltip.Portal>}</Tooltip.Root>
}
