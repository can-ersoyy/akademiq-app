import * as db from './db'
import { sha256 } from './importer'
import { newId } from '../pen/ink'
import { decode } from '../pen/pictures'
import { syncSoon } from './sync'
import { stayAwake } from './awake'
import { transcribe } from './speech'
import type { FileRec } from './types'

/*
 * What a person adds to a problem besides writing: voice notes, and pictures for the paper. Both are files of the course
 * of the kind "note", so they sync and are backed up like the others, but no list of course files shows them, no AI
 * writes about them, and they are never part of a course that is shared.
 */
export const isNote = (f: FileRec) => f.category === 'note'
const record = (courseId: string, id: string, name: string, sha: string, blob: Blob, mime: string, more: Partial<FileRec> = {}): FileRec => ({ id, courseId, path: `notes/${id}`, name, folder: 'Notes', order: 2e6, sha, size: blob.size, mime, category: 'note', forId: null, sortedByHand: true, markers: [], bands: [], ...more })
async function keep(courseId: string, id: string, name: string, blob: Blob, mime: string, more?: Partial<FileRec>) {
  const sha = await sha256(await blob.arrayBuffer()), rec = record(courseId, id, name, sha, blob, mime, more)
  // The file first: a record without its file would show an empty place.
  await db.putBlob(sha, blob); await db.put('file', rec); syncSoon()
  return rec
}

// Pictures --------------------------------------------------------------------

const LONGEST = 1800
/** Makes a photo small enough to sync, and keeps it with the course. */
export async function addPicture(courseId: string, blob: Blob): Promise<{ sha: string; w: number; h: number }> {
  const pic = await decode(blob).catch(() => { throw new Error('picture') }), pw = pic.width, ph = pic.height
  if (!pw || !ph) throw new Error('picture')
  const k = Math.min(1, LONGEST / Math.max(pw, ph)), w = Math.max(1, Math.round(pw * k)), h = Math.max(1, Math.round(ph * k)), cv = document.createElement('canvas')
  cv.width = w; cv.height = h
  const c = cv.getContext('2d')!
  // See-through places would become black in a JPEG.
  c.fillStyle = '#fff'; c.fillRect(0, 0, w, h); c.imageSmoothingQuality = 'high'; c.drawImage(pic, 0, 0, w, h)
  const small = await new Promise<Blob | null>(r => cv.toBlob(r, 'image/jpeg', 0.86))
  if (!small) throw new Error('picture')
  const sha = await sha256(await small.arrayBuffer()), rec = await keep(courseId, `pic-${courseId}-${sha.slice(0, 16)}`, 'Picture.jpg', small, 'image/jpeg')
  return { sha: rec.sha, w, h }
}

// Voice notes -------------------------------------------------------------------

export interface Recording { on: boolean; courseId: string; problem: string; since: number; saving: boolean; error: string }
let now: Recording = { on: false, courseId: '', problem: '', since: 0, saving: false, error: '' }
const subs = new Set<() => void>(), set = (r: Partial<Recording>) => { now = { ...now, ...r }; subs.forEach(f => f()) }
export const recording = () => now
export const onRecording = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
export const canRecord = () => typeof MediaRecorder !== 'undefined' && !!navigator.mediaDevices?.getUserMedia
/** An hour is about 20 MB. */
const MOST = 60 * 60_000, STEP = 5000
let end: (() => void) | null = null

interface Rest { id: string; courseId: string; problem: string; mime: string; since: number; n: number; seconds: number }
const part = (n: number) => `recording-part:${n}`
async function forgetParts(n: number) { for (let i = 0; i < n; i++) await db.setMeta(part(i), null) }
const saveVoice = (r: Rest, blob: Blob) => keep(r.courseId, r.id, `Voice note.${/mp4/.test(r.mime) ? 'm4a' : 'webm'}`, blob, r.mime, { voice: { problem: r.problem, seconds: Math.max(1, Math.round(r.seconds)), at: r.since } })

/** Records until `stopRecording`. It goes on while the person writes, looks something up or opens another problem. */
export async function startRecording(courseId: string, problem: string) {
  if (now.on || now.saving) return
  if (!canRecord()) { set({ error: 'This browser cannot record.' }); return }
  set({ error: '' })
  let stream: MediaStream
  try { stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } }) } catch (e) {
    set({ error: /NotAllowed|Security/.test((e as Error).name) ? 'akademiq may not use the microphone. Allow it for this site in the browser settings.' : 'No microphone was found.' }); return
  }
  const awake = stayAwake()
  try {
    // Every device that can play a recording should get one that it can play.
    const want = ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'].find(t => MediaRecorder.isTypeSupported(t))
    const m = new MediaRecorder(stream, { ...(want ? { mimeType: want } : {}), audioBitsPerSecond: 48_000 }), chunks: Blob[] = [], since = Date.now()
    const rest: Rest = { id: `voice-${newId()}`, courseId, problem, mime: (m.mimeType || want || 'audio/webm').split(';')[0], since, n: 0, seconds: 0 }
    let line: Promise<unknown> = Promise.resolve()
    // Every few seconds go to the device, so that a crash or a closed page loses no more than that.
    m.ondataavailable = e => {
      if (!e.data.size) return
      const i = chunks.push(e.data) - 1
      rest.n = i + 1; rest.seconds = (Date.now() - since) / 1000
      const copy = { ...rest }
      line = line.then(async () => { await db.setMeta(part(i), e.data); await db.setMeta('recording', copy) }).catch(() => {})
    }
    const limit = setTimeout(() => end?.(), MOST)
    m.onstop = () => {
      clearTimeout(limit); stream.getTracks().forEach(t => t.stop()); end = null; awake()
      set({ on: false, saving: true })
      void (async () => {
        await line
        if (chunks.length) await saveVoice(rest, new Blob(chunks, { type: rest.mime }))
        await db.setMeta('recording', null); await forgetParts(rest.n)
        set({ saving: false })
      })().catch(e => set({ saving: false, error: `The recording could not be saved yet: ${db.why(e)}` }))
    }
    // The microphone was taken away, for example by a call.
    stream.getAudioTracks()[0]?.addEventListener('ended', () => end?.())
    end = () => { if (m.state !== 'inactive') m.stop() }
    m.start(STEP)
    set({ on: true, courseId, problem, since })
  } catch { awake(); stream.getTracks().forEach(t => t.stop()); set({ error: 'Recording did not start. Try again.' }) }
}
export const stopRecording = () => end?.()
if (typeof addEventListener === 'function') addEventListener('pagehide', () => end?.())

/** A recording that a closed page left behind becomes a voice note. */
export async function rescueRecording() {
  if (now.on || now.saving) return
  const r = await db.meta<Rest | null>('recording')
  if (!r || now.on) return
  const parts: Blob[] = []
  for (let i = 0; i < r.n; i++) { const b = await db.meta<Blob | null>(part(i)); if (!b) break; parts.push(b) }
  if (parts.length && !(await db.get('file', r.id))) await saveVoice(r, new Blob(parts, { type: r.mime }))
  await db.setMeta('recording', null); await forgetParts(r.n)
}

export const voicesOf = (files: FileRec[], problem: string) => files.filter(f => !f.deleted && f.voice?.problem === problem).sort((a, b) => b.voice!.at - a.voice!.at)
export const nameVoice = (id: string, title: string) => db.update('file', id, f => ({ ...f!, voice: { ...f!.voice!, title: title.trim().slice(0, 120) || undefined } })).then(() => syncSoon())
export async function deleteVoice(f: FileRec) {
  const cloud = await db.get('blob', f.sha)
  await db.update('file', f.id, x => ({ ...x!, deleted: true }))
  if (cloud?.parts) await db.changeMeta<string[]>('free', now => [...new Set([...(now ?? []), f.sha])])
  await db.dropBlob(f.sha); syncSoon()
}
/** Whisper on this device writes down what was said. */
export async function writeDown(f: FileRec, blob: Blob, lang: string): Promise<string> {
  const ctx = new OfflineAudioContext(1, 16000, 16000), sound = await ctx.decodeAudioData(await blob.arrayBuffer())
  // Resampled to one channel at 16 kHz, as Whisper wants it.
  const thin = new OfflineAudioContext(1, Math.max(1, Math.ceil(sound.duration * 16000)), 16000), src = thin.createBufferSource()
  src.buffer = sound; src.connect(thin.destination); src.start()
  const text = await transcribe((await thin.startRendering()).getChannelData(0), lang)
  await db.update('file', f.id, x => ({ ...x!, voice: { ...x!.voice!, text: text || '(Nothing understood.)' } })); syncSoon()
  return text
}
