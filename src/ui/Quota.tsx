import { useState, useSyncExternalStore } from 'react'
import { leftOf, onQuota, quota, quotaText, type Count, type Kind } from '../lib/quota'
import { Sheet } from './bits'

export const useQuota = () => useSyncExternalStore(onQuota, quota)
/** "32 left today", for use inside a sentence or button. */
export function Left({ kind = 'checks', before = '' }: { kind?: Kind; before?: string }) { const q = useQuota(); return q ? <>{before}{quotaText(q[kind])}</> : null }
/** A bar of what is left, like a gauge: filled where there is still room, thin and red where it is nearly gone. */
function Bar({ name, used, limit, note }: { name: string; used: number; limit: number | null; note?: string }) {
  const left = limit === null ? null : Math.max(0, limit - used)
  const share = left === null ? 0 : Math.min(100, Math.round((100 * left) / limit!)), low = limit !== null && left !== null && left * 5 <= limit
  return <div className="quota-row">
    <div className="quota-head"><dt>{name}</dt><dd><b>{left === null ? `${used} used, no limit` : `${left} left`}</b><span className="fine">{limit === null ? '' : ` of ${limit}`}</span></dd></div>
    {limit !== null && left !== null && <div className={'meter' + (low ? ' low' : '')} role="img" aria-label={`${name}: ${left} of ${limit} left`}><i style={{ width: `${share}%` }} /></div>}
    {note && <p className="fine">{note}</p>}
  </div>
}
/** The number that is always in sight. A tap explains it. */
export function QuotaPill() {
  const q = useQuota(), [open, setOpen] = useState(false)
  if (!q) return null
  const n = leftOf(q.checks), reset = new Date(); reset.setUTCHours(24, 0, 0, 0)
  const share = q.checks.limit === null ? 100 : Math.min(100, Math.round((100 * n!) / q.checks.limit))
  return <><button className={'quota' + (n !== null && n <= 5 ? ' low' : '')} aria-label={`Cloud AI: ${quotaText(q.checks)}`} title={`Cloud AI: ${quotaText(q.checks)}`} onClick={() => setOpen(true)}>
    <b>AI</b>{n ?? q.checks.used}<span>{n === null ? ' used' : ' left'}</span>
    {q.checks.limit !== null && <i className="quota-bar" aria-hidden style={{ '--left': `${share}%` } as React.CSSProperties} />}
  </button>
    {open && <Sheet title="Cloud AI today" onClose={() => setOpen(false)}><dl className="quota-list">
      <Bar name="Checks, hints, terms and solutions" used={q.checks.used} limit={q.checks.limit} />
      <Bar name="Writing courses and practice problems" used={q.writes.used} limit={q.writes.limit} />
      {q.providers?.openrouter && <Bar name="Free models of OpenRouter" used={q.providers.openrouter.used} limit={q.providers.openrouter.limit} note="The same budget for everyone of akademiq, said exactly by OpenRouter." />}
      {(q.providers?.gemini ?? []).filter(g => g.cap).map(g => <Bar key={g.model} name={`Gemini, ${g.model.replace(/^gemini:/, '')}`} used={g.used} limit={g.cap ?? null} note={g.exact ? 'Learned when the model ran out: this is its real daily cap.' : 'Counted by akademiq against the cap from AI Studio. Gemini itself says nothing.'} />)}
    </dl>
      <p>Counts again from zero at {reset.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.{n === null && ' Your account has no limit in akademiq. You can set one in the admin panel.'}</p>
      <p className="fine">{q.providers?.openrouter || (q.providers?.gemini.some(g => g.cap)) ? 'The last bars count what all of akademiq shares, on top of your own numbers above. They fill with what is left.' : 'The free models have limits of their own, which they do not tell. When they are busy, akademiq says so.'} An AI on your device uses none of this.</p></Sheet>}</>
}
