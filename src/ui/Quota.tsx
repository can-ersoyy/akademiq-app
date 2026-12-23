import { useState, useSyncExternalStore } from 'react'
import { leftOf, onQuota, quota, quotaText, type Count, type Kind } from '../lib/quota'
import { Sheet } from './bits'

export const useQuota = () => useSyncExternalStore(onQuota, quota)
/** "32 left today", for use inside a sentence or button. */
export function Left({ kind = 'checks', before = '' }: { kind?: Kind; before?: string }) { const q = useQuota(); return q ? <>{before}{quotaText(q[kind])}</> : null }
/** A bar of what is used against what there is, and the numbers beside it. */
function Bar({ name, used, limit, unit, note }: { name: string; used: number; limit: number | null; unit?: string; note?: string }) {
  const of = limit ?? Math.max(used, 1), share = limit === null ? 0 : Math.min(100, Math.round((100 * used) / limit)), left = limit === null ? null : Math.max(0, limit - used)
  return <div className="quota-row">
    <div className="quota-head"><dt>{name}</dt><dd><b>{left === null ? `${used} used` : `${left} left`}</b><span className="fine">{limit === null ? '' : ` of ${limit}${unit ?? ''}`}</span></dd></div>
    <div className="meter" role="img" aria-label={`${name}: ${used} of ${limit ?? 'no'}${unit ?? ''} used`}><i style={{ width: `${share}%` }} /></div>
    {note && <p className="fine">{note}</p>}
  </div>
}
/** The number that is always in sight. A tap explains it. */
export function QuotaPill() {
  const q = useQuota(), [open, setOpen] = useState(false)
  if (!q) return null
  const n = leftOf(q.checks), reset = new Date(); reset.setUTCHours(24, 0, 0, 0)
  const bar = (name: string, k: Kind) => <Bar name={name} used={q[k].used} limit={q[k].limit} />
  const share = q.checks.limit === null ? 0 : Math.min(100, Math.round((100 * q.checks.used) / q.checks.limit))
  return <><button className={'quota' + (n !== null && n <= 5 ? ' low' : '')} aria-label={`Cloud AI: ${quotaText(q.checks)}`} title={`Cloud AI: ${quotaText(q.checks)}`} onClick={() => setOpen(true)}>
    <b>AI</b>{n ?? q.checks.used}<span>{n === null ? ' used' : ' left'}</span>
    {q.checks.limit !== null && <i className="quota-bar" aria-hidden style={{ '--used': `${share}%` } as React.CSSProperties} />}
  </button>
    {open && <Sheet title="Cloud AI today" onClose={() => setOpen(false)}><dl className="quota-list">
      {bar('Checks, hints, terms and solutions', 'checks')}
      {bar('Writing courses and practice problems', 'writes')}
      {q.providers?.openrouter && <Bar name="Free models of OpenRouter" used={q.providers.openrouter.used} limit={q.providers.openrouter.limit} note="The same budget for everyone of akademiq, said exactly by OpenRouter." />}
      {(q.providers?.gemini ?? []).filter(g => g.cap).map(g => <Bar key={g.model} name={`Gemini, ${g.model.replace(/^gemini:/, '')}`} used={g.used} limit={g.cap!} note="Counted by akademiq against the cap from AI Studio. Gemini itself says nothing." />)}
    </dl>
      <p>Counts again from zero at {reset.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.{n === null && ' Your account has no limit in akademiq. You can set one in the admin panel.'}</p>
      <p className="fine">{q.providers?.openrouter || (q.providers?.gemini.some(g => g.cap)) ? 'These bars count what all of akademiq shares, on top of your own numbers above.' : 'The free models have limits of their own, which they do not tell. When they are busy, akademiq says so.'} An AI on your device uses none of this.</p></Sheet>}</>
}
