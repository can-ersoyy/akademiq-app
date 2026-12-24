import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import * as db from '../lib/db'
import { canRecord, deleteVoice, nameVoice, onRecording, recording, rescueRecording, startRecording, stopRecording, voicesOf, writeDown } from '../lib/notes'
import { snip, type Rect } from '../lib/snip'
import { onSpeech, SPEECH, speechState, turnOnSpeech } from '../lib/speech'
import { LANGUAGES } from '../lib/languages'
import { answerLang } from '../lib/translate'
import { openFile } from '../lib/sync'
import type { CourseRec, FileRec } from '../lib/types'
import { Icon, Sheet } from './bits'
import { useLive } from './hooks'

export const useRecording = () => useSyncExternalStore(onRecording, recording)
const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`

/** Shows everywhere on the study page that the microphone is on, and turns it off. */
export function RecordingNow() {
  const r = useRecording(), [, tick] = useState(0)
  useEffect(() => { if (!r.on) return; const t = setInterval(() => tick(n => n + 1), 500); return () => clearInterval(t) }, [r.on])
  if (!r.on) return null
  return <button className="rec-now" onClick={stopRecording} aria-label="Stop the recording" title="Stop the recording"><i aria-hidden /><span>{clock((Date.now() - r.since) / 1000)}</span>Stop</button>
}

/** Voice notes of a problem: record, listen, and have them written down. */
export function NotesPane({ course, problem, title }: { course: CourseRec; problem: string; title: string }) {
  const r = useRecording(), files = useLive(() => db.list('file', course.id), ['file'], [course.id]), list = voicesOf(files ?? [], problem)
  useEffect(() => { void rescueRecording().catch(() => {}) }, [])
  return <div className="read notes-pane"><div><h2>Voice notes</h2><p className="fine">Say what you think while you solve {title || 'this problem'}. The recording goes on while you write.</p></div>
    <div className="row">{r.on ? <button className="main" onClick={stopRecording}>Stop and save</button> : <button className="main" disabled={r.saving || !canRecord()} onClick={() => void startRecording(course.id, problem)}><Icon name="mic" size={18} />{r.saving ? 'Saving' : 'Record'}</button>}{r.on && r.problem !== problem && <span className="fine">This recording belongs to another problem.</span>}</div>
    {r.error && <p className="bad" role="alert">{r.error}</p>}{!canRecord() && <p className="fine">This browser cannot record sound.</p>}
    {files && !list.length && !r.on && <p>No voice notes here yet.</p>}
    <ul className="voices">{list.map(f => <Voice key={f.id} f={f} course={course} />)}</ul></div>
}
function Voice({ f, course }: { f: FileRec; course: CourseRec }) {
  const v = f.voice!, [url, setUrl] = useState(''), [error, setError] = useState(''), [sure, setSure] = useState(false), [busy, setBusy] = useState(false), [lang, setLang] = useState(answerLang(course))
  const sp = useSyncExternalStore(onSpeech, speechState), blob = useRef<Blob | null>(null)
  useEffect(() => {
    let live = true, made = ''
    openFile(f.sha).then(b => { if (!live) return; blob.current = b; setUrl(made = URL.createObjectURL(b.type ? b : new Blob([b], { type: f.mime }))) }, e => { if (live) setError((e as Error).message) })
    return () => { live = false; if (made) URL.revokeObjectURL(made) }
  }, [f.sha, f.mime])
  const when = new Date(v.at).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
  const write = async () => {
    setBusy(true); setError('')
    try { await writeDown(f, blob.current!, lang) } catch { setError(speechState().note || 'Whisper could not write this down. Try again.') }
    setBusy(false)
  }
  return <li><div className="voice-head"><input aria-label="Name of the voice note" defaultValue={v.title ?? ''} placeholder={when} onBlur={e => { if (e.target.value.trim() !== (v.title ?? '')) void nameVoice(f.id, e.target.value) }} /><span className="fine">{v.title ? `${when}, ` : ''}{clock(v.seconds)}</span></div>
    {url ? <audio controls preload="metadata" src={url} onLoadedMetadata={e => {
      // Browsers do not know the length of what they recorded themselves until they looked at its end.
      const a = e.currentTarget; if (a.duration === Infinity) { a.currentTime = 1e7; a.addEventListener('timeupdate', () => { a.currentTime = 0 }, { once: true }) } }} /> : !error && <p className="fine">Loading</p>}
    {v.text && <p className="voice-text">{v.text}</p>}
    {error && <p className="bad" role="alert">{error}</p>}
    <div className="row">{url && (sp.size || sp.state === 'loading' ? <><button disabled={busy || sp.state === 'loading'} onClick={() => void write()}>{sp.state === 'loading' ? 'Starting Whisper' : busy ? 'Writing it down' : v.text ? 'Write it down again' : 'Write it down'}</button><select aria-label="Language of the recording" value={lang} onChange={e => setLang(e.target.value)}>{Object.entries(LANGUAGES).map(([k, name]) => <option key={k} value={k}>{name}</option>)}</select></>
      : <button onClick={() => void turnOnSpeech()}>Get Whisper to write it down ({SPEECH.tiny.mb} MB)</button>)}
      <button className="text danger" onClick={() => { if (sure) void deleteVoice(f); else setSure(true) }} onBlur={() => setSure(false)}>{sure ? 'Really delete?' : 'Delete'}</button></div>
    {!sp.size && sp.note && <p className="bad" role="alert">{sp.note}</p>}</li>
}

/** Buttons for pictures, screenshots and recordings, in the toolbar and in the menu of a phone. */
export function AddButtons({ names, onPicture, onSnip, onRecord }: { /** With words, for the menu. */ names?: boolean; onPicture: (b: Blob) => void; onSnip: () => void; onRecord: () => void }) {
  const pick = useRef<HTMLInputElement>(null), r = useRecording(), b = (icon: string, name: string, f: () => void, off = false) => <button className={names ? '' : 'icon'} aria-label={name} title={name} disabled={off} onClick={f}><Icon name={icon} size={names ? 18 : 20} />{names && name}</button>
  return <>{b('image', 'Add a picture or photo', () => pick.current?.click())}{b('snip', 'Take a screenshot of a part', onSnip)}{b('mic', 'Record a voice note', onRecord, r.on || r.saving || !canRecord())}
    <input ref={pick} type="file" accept="image/*" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) onPicture(f) }} /></>
}

/** The person pulls a frame over what the picture should show. */
export function Snipper({ onClose, onPaper }: { onClose: () => void; onPaper: (b: Blob) => void }) {
  const [from, setFrom] = useState<{ x: number; y: number } | null>(null), [box, setBox] = useState<Rect | null>(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [got, setGot] = useState<{ blob: Blob; url: string } | null>(null), [copied, setCopied] = useState(false)
  useEffect(() => { const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }; addEventListener('keydown', esc); return () => removeEventListener('keydown', esc) }, [onClose])
  useEffect(() => () => { if (got) URL.revokeObjectURL(got.url) }, [got])
  const frame = (e: React.PointerEvent): Rect => ({ x: Math.min(from!.x, e.clientX), y: Math.min(from!.y, e.clientY), w: Math.abs(e.clientX - from!.x), h: Math.abs(e.clientY - from!.y) })
  const take = async (r: Rect) => {
    setFrom(null)
    if (r.w < 12 || r.h < 12) { setBox(null); return }
    setBusy(true); setError('')
    try { const blob = await snip(r); setGot({ blob, url: URL.createObjectURL(blob) }) } catch (e) { setError((e as Error).message === 'nothing' ? 'There is nothing to take there. Start inside the problem, the lecture or your paper.' : 'The screenshot did not work. Try a smaller part.') }
    setBusy(false); setBox(null)
  }
  const save = () => { const a = document.createElement('a'); a.href = got!.url; a.download = `akademiq screenshot ${new Date().toISOString().slice(0, 16).replace(/[T:]/g, ' ')}.png`; a.click() }
  const copy = async () => { try { await navigator.clipboard.write([new ClipboardItem({ 'image/png': got!.blob })]); setCopied(true) } catch { setError('This browser cannot copy pictures. Save it instead.') } }
  if (got) return <Sheet title="Screenshot" onClose={onClose}><img className="snip-shot" src={got.url} alt="What you took" />
    <div className="row"><button className="main" onClick={() => onPaper(got.blob)}>Put on my paper</button><button onClick={save}>Save as file</button>{typeof ClipboardItem !== 'undefined' && <button onClick={() => void copy()}>{copied ? 'Copied' : 'Copy'}</button>}<button className="text" onClick={() => setGot(null)}>Take another</button></div>{error && <p className="bad" role="alert">{error}</p>}</Sheet>
  return <div className="snipper" role="dialog" aria-label="Take a screenshot" onPointerDown={e => { if ((e.target as HTMLElement).closest('button') || busy) return; e.currentTarget.setPointerCapture(e.pointerId); setFrom({ x: e.clientX, y: e.clientY }); setBox(null) }} onPointerMove={e => { if (from) setBox(frame(e)) }} onPointerUp={e => { if (from) void take(frame(e)) }} onPointerCancel={() => { setFrom(null); setBox(null) }}>
    {box && <i className="snip-box" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />}
    <p role="status">{error || (busy ? 'Taking the screenshot' : 'Pull a frame over what you want')}<button onClick={onClose}>Cancel</button></p></div>
}
