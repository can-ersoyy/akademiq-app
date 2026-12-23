/** How many cloud AI requests were used today. The server counts, this only remembers what it said last. */
export interface Count { used: number; /** null: no limit. */ limit: number | null }
export type Kind = 'checks' | 'writes'
/** What the keys of the server have left, for everyone together: OpenRouter answers exactly, Gemini is counted by the server against its cap, if one is known. */
export interface Providers { openrouter: { used: number; limit: number; remaining: number } | null; gemini: { model: string; used: number; cap?: number; /** True: the cap is what the model itself said when it ran out. */ exact?: boolean }[] }
export interface Quota { checks: Count; writes: Count; day: string; providers?: Providers }
let now: Quota | null = null
const subs = new Set<() => void>(), today = () => new Date().toISOString().slice(0, 10)
export const quota = () => now
export const onQuota = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export function setQuota(q: (Omit<Quota, 'day'> & { providers?: Providers }) | null) { now = q && { ...q, day: today() }; subs.forEach(f => f()) }
/** Said along with the limits: what the keys of the server have left for everyone together. */
export function setProviders(p: Providers) { if (now) { now = { ...now, providers: p }; subs.forEach(f => f()) } }
/** From the answer to an AI request: "checks;8;40", or "checks;8;" without a limit. */
export function hearQuota(h: string | null) {
  const [kind, used, limit] = (h ?? '').split(';')
  if (!now || (kind !== 'checks' && kind !== 'writes')) return
  const fresh = now.day === today() ? now : { ...now, checks: { ...now.checks, used: 0 }, writes: { ...now.writes, used: 0 } }
  setQuota({ checks: fresh.checks, writes: fresh.writes, providers: fresh.providers, [kind]: { used: Number(used), limit: limit ? Number(limit) : null } })
}
export const leftOf = (c: Count) => (c.limit === null ? null : Math.max(0, c.limit - c.used))
export const quotaText = (c: Count) => { const n = leftOf(c); return n === null ? `${c.used} used today` : `${n} left today` }
