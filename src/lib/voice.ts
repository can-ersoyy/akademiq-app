/*
 * Talking with aka by voice: the browser listens and speaks. What is said stays in the browser,
 * except the question itself, which goes to the AI like a typed one.
 */

const TABLE: Record<string, string> = { ar: 'ar-SA', de: 'de-DE', en: 'en-US', fa: 'fa-IR', he: 'he-IL', ur: 'ur-PK' }
/** The code of a language that the browser speaks and hears, like de-DE. */
export const speechLang = (lang?: string) => TABLE[lang ?? ''] ?? (typeof navigator === 'undefined' ? 'en-US' : navigator.language || 'en-US')

export const canListen = () => { const w = globalThis as Record<string, unknown>; return !!(w.SpeechRecognition ?? w.webkitSpeechRecognition) }
export const canSpeak = () => typeof window !== 'undefined' && 'speechSynthesis' in window

/** What is worth reading out: without drawings, formulas, marks and the addresses of links. */
export function speakable(text: string): string {
  return text.replace(/```[\s\S]*?```/g, ' ')
    .replace(/\$\$?[^$\n]+\$\$?/g, ' formula ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*`_|]/g, '')
    .replace(/\s+/g, ' ')
    .trim().slice(0, 700)
}

export interface Mic { stop(): void }
/** Listens for one saying. null: this browser cannot. why: denied, quiet, no, or '' when it simply ended. */
export function listen(lang: string, onSaid: (t: string) => void, onEnd: (why: string) => void): Mic | null {
  const w = globalThis as Record<string, unknown>, R = (w.SpeechRecognition ?? w.webkitSpeechRecognition) as (new () => any) | undefined
  if (!R) { onEnd('no'); return null }
  try {
    const r = new R!()
    r.lang = lang; r.interimResults = false; r.maxAlternatives = 1
    r.onresult = (e: any) => { const t = [...(e.results as { 0: { transcript: string } }[])].map(x => x[0].transcript).join(' ').trim(); if (t) onSaid(t) }
    r.onerror = (e: any) => onEnd(e?.error === 'not-allowed' ? 'denied' : e?.error === 'no-speech' ? 'quiet' : 'no')
    r.onend = () => onEnd('')
    r.start()
    return { stop: () => { try { r.stop() } catch { /* already over */ } } }
  } catch { onEnd('no'); return null }
}

/** Reads an answer out loud, one at a time. */
export function speak(text: string, lang: string) {
  if (!canSpeak() || !speakable(text)) return
  try { speechSynthesis.cancel(); const u = new SpeechSynthesisUtterance(speakable(text)); u.lang = lang; speechSynthesis.speak(u) } catch { /* not here */ }
}
export function shutUp() { try { speechSynthesis.cancel() } catch { /* not here */ } }
