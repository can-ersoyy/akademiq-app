import { useState, useSyncExternalStore } from 'react'
import { leftOf, onQuota, quota, quotaText, type Kind } from '../lib/quota'
import { Sheet } from './bits'

export const useQuota = () => useSyncExternalStore(onQuota, quota)
/** "32 left today", for use inside a sentence or button. */
export function Left({ kind = 'checks', before = '' }: { kind?: Kind; before?: string }) { const q = useQuota(); return q ? <>{before}{quotaText(q[kind])}</> : null }
/** The number that is always in sight. A tap explains it. */
export function QuotaPill() {
  const q = useQuota(), [open, setOpen] = useState(false)
  if (!q) return null
  const n = leftOf(q.checks), reset = new Date(); reset.setUTCHours(24, 0, 0, 0)
  const row = (name: string, k: Kind) => <div><dt>{name}</dt><dd><b>{quotaText(q[k])}</b>{q[k].limit !== null && <span className="fine"> of {q[k].limit}</span>}</dd></div>
  return <><button className={'quota' + (n !== null && n <= 5 ? ' low' : '')} aria-label={`Cloud AI: ${quotaText(q.checks)}`} title={`Cloud AI: ${quotaText(q.checks)}`} onClick={() => setOpen(true)}><b>AI</b>{n ?? q.checks.used}<span>{n === null ? ' used' : ' left'}</span></button>
    {open && <Sheet title="Cloud AI today" onClose={() => setOpen(false)}><dl className="quota-list">{row('Checks, hints, terms and solutions', 'checks')}{row('Writing courses and practice problems', 'writes')}</dl>
      <p>Counts again from zero at {reset.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.{n === null && ' Your account has no limit in akademiq. You can set one in the admin panel.'}</p><p className="fine">The free models have limits of their own, which they do not tell. When they are busy, akademiq says so. An AI on your device uses none of this.</p></Sheet>}</>
}
