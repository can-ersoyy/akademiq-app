import { ApiError } from './backend'
import { askHealed } from './heal'
import * as db from './db'
import type { DocText, TextLine } from './split'
import type { FileRec } from './types'

/*
 * A YouTube video as a source of a course. The AI watches it once, in pieces, and writes notes with times. These notes are
 * kept as a file of the course and are read like the pages of a lecture: one part is one page. The video itself is never stored.
 */
export const VIDEO = 'text/x-video'
export const isVideoNotes = (f: Pick<FileRec, 'mime'>) => f.mime === VIDEO
export interface VideoPart { /** Seconds from the start. */ at: number; title: string; text: string }
export interface VideoInfo { id: string; title: string; channel: string; /** 0: YouTube did not say. */ seconds: number }
export interface VideoNotes extends VideoInfo { v: 1; parts: VideoPart[] }

/** Length of one piece. With one picture every four seconds it stays well below what the free models take in a minute. */
export const PIECE = 900
export const LONGEST = 4 * 3600
export const clock = (s: number) => { const h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = String(Math.floor(s % 60)).padStart(2, '0'); return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}` }
export const watchAt = (id: string, at = 0) => `https://www.youtube.com/watch?v=${id}${at ? `&t=${Math.floor(at)}s` : ''}`
/** "1:02:30", "45:10" or only minutes. 0: not readable. */
export function readLength(s: string): number {
  const t = s.trim()
  if (/^\d{1,3}$/.test(t)) return Number(t) * 60
  const m = /^(?:(\d{1,2}):)?(\d{1,3}):([0-5]\d)$/.exec(t)
  return m ? Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0
}
export function piecesOf(seconds: number): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = []
  for (let from = 0; from < seconds; from += PIECE) out.push({ from, to: Math.min(seconds, from + PIECE) })
  // A short rest belongs to the piece before it.
  if (out.length > 1 && seconds - out[out.length - 1].from < 120) { out.pop(); out[out.length - 1].to = seconds }
  return out
}

const seconds = (s: string) => s.split(':').reduce((n, x) => n * 60 + Number(x), 0)
/** Reads the notes of one piece. Some models count from the start of the piece, not of the video. */
export function readNotes(text: string, from: number, to: number): VideoPart[] {
  const heads = [...text.matchAll(/^\W*?={2,}\s*\[?((?:\d{1,2}:)?\d{1,3}:\d{2})\]?\s*[|:–-]?\s*(.*?)\s*={2,}.*$/gm)]
  const parts = heads.map((m, i) => ({ at: seconds(m[1]), title: m[2].replace(/\*\*/g, '').trim().slice(0, 140), text: text.slice(m.index + m[0].length, heads[i + 1]?.index).replace(/^\W*={2,}\s*END\s*={2,}[\s\S]*$/m, '').trim() })).filter(p => p.text)
  const shift = from > 0 && parts.length && Math.max(...parts.map(p => p.at)) <= to - from && parts[0].at < from ? from : 0
  let last = from
  return parts.map(p => ({ ...p, at: (last = Math.min(Math.max(last, p.at + shift), Math.max(from, to - 1))) }))
}

/** The notes in the form of a PDF that was read, so that everything that reads lectures can read them too. */
export function videoDoc(n: VideoNotes): DocText {
  const line = (page: number, i: number, text: string, head: boolean): TextLine => ({ page, x: 0.1, top: i / 1000, bottom: (i + 1) / 1000, text, font: head ? 'head' : 'body', size: head ? 16 : 10, lead: { font: head ? 'head' : 'body', x: 0.1 } })
  return { pages: n.parts.length, bodyFont: 'body', bodySize: 10, landscape: false, lines: n.parts.flatMap((p, i) => [line(i + 1, 0, `${clock(p.at)} ${p.title}`.trim(), true), ...p.text.split('\n').filter(t => t.trim()).map((t, k) => line(i + 1, k + 1, t.trim(), false))]) }
}
export function parseVideo(text: string): VideoNotes {
  const n = JSON.parse(text) as VideoNotes
  if (!Array.isArray(n?.parts) || typeof n.id !== 'string' || !/^[\w-]{11}$/.test(n.id)) throw new Error('These notes of a video cannot be read.')
  return n
}
export const videoBlob = (n: VideoNotes) => new Blob([JSON.stringify(n)], { type: VIDEO })

const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
const keyOf = (v: VideoInfo) => `watched:${v.id}:${v.seconds}`
/** Has the AI watch a video. Finished pieces are kept on the device, so a second try goes on where the first one ended. */
export async function watch(v: VideoInfo, lang: string, say: (done: number, all: number, note?: string) => void): Promise<VideoNotes> {
  const pieces = piecesOf(v.seconds), have = (await db.meta<Record<string, VideoPart[]>>(keyOf(v))) ?? {}
  for (const [i, p] of pieces.entries()) {
    say(i, pieces.length)
    for (let tries = 0; !have[p.from]; tries++) {
      try {
        const r = await askHealed({ mode: 'watch', lang, title: v.title, labels: [], video: { id: v.id, ...p } }, []), parts = readNotes(r.text ?? '', p.from, p.to)
        if (!parts.length) throw new Error('nonotes')
        have[p.from] = parts
        await db.setMeta(keyOf(v), have)
      } catch (e) {
        const rest = e instanceof ApiError && e.message === 'busy' ? e.retryAt - Date.now() : e instanceof Error && e.message === 'nonotes' ? 0 : Infinity
        if (tries >= 3 || !(rest < 100_000)) throw e
        if (rest > 0) say(i, pieces.length, 'The AI is busy. This goes on by itself in a moment.')
        await wait(Math.max(1500, rest + 1000)); say(i, pieces.length)
      }
    }
  }
  return { v: 1, id: v.id, title: v.title, channel: v.channel, seconds: v.seconds, parts: pieces.flatMap(p => have[p.from]) }
}
/** The pieces are in the course now. */
export const forgetWatched = (v: VideoInfo) => db.setMeta(keyOf(v), {})
