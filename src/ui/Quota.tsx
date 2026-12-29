import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { leftOf, onQuota, quota, quotaText, type Count, type Kind } from '../lib/quota'
import { onOwn, own, PASTE } from '../lib/own'
import { Dialog, Icon, Meter } from './kit'

export const useQuota = () => useSyncExternalStore(onQuota, quota)
/** "32 left today", for use inside a sentence or button. */
export function Left({ kind = 'checks', before = '', after = '' }: { kind?: Kind; before?: string; after?: string }) { const q = useQuota(), mine = useSyncExternalStore(onOwn, own).use[kind]; return mine ? <>{before}not counted, with your {mine === PASTE ? 'own chatbot' : mine.startsWith('ollama:') ? 'Ollama' : 'own key'}{after}</> : q ? <>{before}{quotaText(q[kind])}{after}</> : null }

const shareOf = (c: Count) => (c.limit === null ? 1 : c.limit > 0 ? Math.min(1, leftOf(c)! / c.limit) : 0)
/** What is left, as a ring that empties. Without a limit it only frames what is inside. */
function Ring({ count, size, children }: { count: Count; size: number; children?: ReactNode }) {
  const w = size > 40 ? 6 : 3, r = (size - w) / 2, round = 2 * Math.PI * r
  return <span className="ring" style={{ width: size, height: size }}><svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden><circle cx={size / 2} cy={size / 2} r={r} strokeWidth={w} className="ring-all" />{count.limit !== null && shareOf(count) > 0 && <circle cx={size / 2} cy={size / 2} r={r} strokeWidth={w} strokeLinecap="round" className="ring-left" strokeDasharray={`${round * shareOf(count)} ${round}`} />}</svg>{children}</span>
}
const isLow = (c: Count) => c.limit !== null && leftOf(c)! * 5 <= c.limit

function Tile({ name, note, count }: { name: string; note: string; count: Count }) {
  const left = leftOf(count)
  return <div className={'quota-tile' + (isLow(count) ? ' low' : '')}><Ring count={count} size={68}><b>{left ?? count.used}</b></Ring><div><dt>{name}</dt><dd>{left === null ? 'used today, no limit' : `left of ${count.limit}`}</dd><dd className="fine">{note}</dd></div></div>
}
function Bar({ name, used, limit, note }: { name: string; used: number; limit: number; note: string }) {
  const c = { used, limit }, left = leftOf(c)!
  return <div className="quota-row">
    <div className="quota-head"><dt>{name}</dt><dd><b>{left} left</b><span className="fine"> of {limit}</span></dd></div>
    <Meter className={isLow(c) ? 'low' : ''} percent={shareOf(c) * 100} role="img" aria-label={`${name}: ${left} of ${limit} left`} />
    <p className="fine">{note}</p>
  </div>
}
/** The number that is always in sight. A tap explains it. */
export function QuotaPill() {
  const q = useQuota(), [open, setOpen] = useState(false)
  if (!q) return null
  const n = leftOf(q.checks), reset = new Date(); reset.setUTCHours(24, 0, 0, 0)
  const hours = Math.max(1, Math.round((reset.getTime() - Date.now()) / 3_600_000)), says = n === null ? `${q.checks.used + q.writes.used} requests today, no limit` : quotaText(q.checks)
  const shared = q.providers?.openrouter, gemini = (q.providers?.gemini ?? []).filter(g => g.cap)
  return <><button className={'quota' + (n !== null && (n <= 5 || isLow(q.checks)) ? ' low' : '')} aria-label={`Cloud AI: ${says}`} title={`Cloud AI: ${says}`} onClick={() => setOpen(true)}>
    <Ring count={q.checks} size={26}><Icon name="spark" size={13} /></Ring><b>{n ?? q.checks.used + q.writes.used}</b><span className="quota-word">{n === null ? 'today' : 'left'}</span>
  </button>
    {open && <Dialog title="Cloud AI today" onClose={() => setOpen(false)}>
      <dl className="quota-list"><Tile name="Questions" note="Checks, hints, terms, solutions and aka" count={q.checks} /><Tile name="Writing" note="Courses, videos and practice problems" count={q.writes} /></dl>
      <p>Starts again at {reset.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}, in about {hours} {hours === 1 ? 'hour' : 'hours'}. AI on your device, Ollama and your own keys use none of this. <a href="#/settings" onClick={() => setOpen(false)}>Use your own AI</a></p>
      {shared || gemini.length ? <section className="quota-shared"><h3>Free models</h3><p className="fine">Shared by everyone who uses akademiq.</p><dl className="quota-list">
        {gemini.map(g => <Bar key={g.model} name={g.model.replace(/^gemini:/, '')} used={g.used} limit={g.cap!} note={g.exact ? 'The real daily limit, as the model said when it ran out.' : 'Counted by akademiq against the limit in AI Studio.'} />)}
        {shared && <Bar name="OpenRouter" used={shared.used} limit={shared.limit} note="As reported by OpenRouter." />}</dl></section>
        : <p className="fine">The free models have limits of their own, which they do not tell. When they are busy, akademiq says so.</p>}
    </Dialog>}</>
}
