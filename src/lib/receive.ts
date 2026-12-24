import type { Sent } from './importer'

/*
 * Takes in the files that the Chrome extension sends from a Moodle course. The extension talks to the page with
 * window.postMessage (extension/bridge.js), and every message gets one answer: hello, start, file in pieces, done or stop.
 * A link to a video, a paper or a website comes in one message and goes into the inbox.
 */
export const CHANNEL = 'akademiq-moodle'
export type Message =
  | { kind: 'hello' }
  | { kind: 'start'; title: string; moodleKey: string; of: number }
  | { kind: 'file'; path: string; name: string; type: string; size: number; at: number; part: number; bytes: ArrayBuffer }
  | { kind: 'done'; missed: Missed[] }
  | { kind: 'stop'; note: string; missed: Missed[] }
  | LinkMessage
export interface LinkMessage { kind: 'link'; url: string; title: string }
export interface Missed { name: string; why: string }
export interface Arriving { state: 'waiting' | 'coming' | 'done' | 'stopped'; sent: Sent; of: number; part: number; name: string; note: string; missed: Missed[] }
export const nothing: Arriving = { state: 'waiting', sent: { title: '', moodleKey: '', files: [] }, of: 0, part: 0, name: '', note: '', missed: [] }

const text = (x: unknown, max: number) => (typeof x === 'string' ? x.slice(0, max) : '')
const missedOf = (x: unknown): Missed[] => (Array.isArray(x) ? x.slice(0, 500).map(m => ({ name: text(m?.name, 300), why: text(m?.why, 100) })) : [])

/** Puts the pieces together. `busy`: files from before are being added right now. */
export function receiver(change: (a: Arriving) => void, busy: () => boolean = () => false) {
  let now = nothing, open: { path: string; size: number; got: number; parts: ArrayBuffer[] } | null = null
  const set = (x: Partial<Arriving>) => { now = { ...now, ...x }; change(now) }
  return (m: Message): { ok: boolean; error?: string } => {
    if (m.kind === 'hello') return { ok: true }
    if (busy()) return { ok: false, error: 'busy' }
    if (m.kind === 'start') {
      if (!/^[a-z0-9.-]+(:\d+)?\/\d+$/i.test(m.moodleKey)) return { ok: false, error: 'wrong' }
      open = null
      set({ ...nothing, state: 'coming', of: Math.max(1, Number(m.of) || 1), sent: { title: text(m.title, 200).trim(), moodleKey: m.moodleKey, files: [] } })
      return { ok: true }
    }
    if (now.state !== 'coming') return { ok: false, error: 'wrong' }
    if (m.kind === 'file') {
      if (!(m.bytes instanceof ArrayBuffer) || typeof m.path !== 'string' || !m.path) return { ok: false, error: 'wrong' }
      if (m.at === 0) open = { path: m.path, size: m.size, got: 0, parts: [] }
      if (!open || open.path !== m.path || open.got !== m.at || m.at + m.bytes.byteLength > open.size) { open = null; return { ok: false, error: 'wrong' } }
      open.parts.push(m.bytes); open.got += m.bytes.byteLength
      const whole = open.got === open.size ? { path: open.path, blob: new Blob(open.parts, { type: text(m.type, 100) }) } : null
      if (whole) open = null
      set({ name: text(m.name, 300), part: Math.min(1, Math.max(0, Number(m.part) || 0) / now.of), ...(whole ? { sent: { ...now.sent, files: [...now.sent.files, whole] } } : {}) })
      return { ok: true }
    }
    if (m.kind !== 'done' && m.kind !== 'stop') return { ok: false, error: 'wrong' }
    open = null
    set({ state: m.kind === 'done' ? 'done' : 'stopped', part: 1, missed: missedOf(m.missed), note: m.kind === 'stop' ? text(m.note, 300) : '' })
    return { ok: true }
  }
}

/** Saves one link that the extension sends. What it leads to is read from the address here, not taken from the message. */
export async function takeLink<T>(m: { url?: unknown; title?: unknown }, save: (url: string, title: string) => Promise<T | null>): Promise<{ ok: boolean; error?: string; saved?: T }> {
  if (typeof m.url !== 'string' || !/^https?:\/\//i.test(m.url) || m.url.length > 4000) return { ok: false, error: 'wrong' }
  try { const saved = await save(m.url, text(m.title, 300)); return saved ? { ok: true, saved } : { ok: false, error: 'wrong' } } catch { return { ok: false, error: 'store' } }
}
