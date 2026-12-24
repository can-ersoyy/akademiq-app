import { useEffect, useState } from 'react'
import * as db from '../lib/db'
import { pretty, wholeFile } from '../lib/course'
import { openFile } from '../lib/sync'
import type { FileRec } from '../lib/types'
import { Surface, type PageSpec } from '../pen/surface'
import { HomeButton } from './Main'
import { Icon, Rich } from './bits'
import { useLive } from './hooks'
import { AkaButton } from './Chat'
import { back } from './nav'
import { Board } from './Study'
import { Toolbar } from './Toolbar'
import { isVideoNotes } from '../lib/video'
import { VideoFile } from './Video'

export function Viewer({ courseId, fileId }: { courseId: string; fileId: string }) {
  const file = useLive(() => db.get('file', fileId), ['file'], [fileId])
  const [pages, setPages] = useState<PageSpec[] | null>(null)
  const [s, setS] = useState<Surface | null>(null)
  const [h, setH] = useState({ undo: false, redo: false })
  const [error, setError] = useState('')
  const pdf = file?.mime === 'application/pdf'
  useEffect(() => { if (file && pdf) wholeFile(file).then(setPages, e => setError(e.message)) }, [file?.sha, pdf])
  if (!file) return null
  return <main className="study viewer">
    <header className="bar"><HomeButton /><button className="icon" aria-label="Back" onClick={() => back(`/c/${courseId}/files`, true)}><Icon name="back" /></button><div className="where"><h1>{pretty(file.name)}</h1><span>{file.folder}</span></div><AkaButton courseId={courseId} /></header>
    {pdf && <Toolbar canUndo={h.undo} canRedo={h.redo} onUndo={() => s?.undo()} onRedo={() => s?.redo()} onFit={() => s?.fit()} />}
    {error && <p className="note error">{error}</p>}
    <div className="panes"><section className="pane" style={{ flex: 1 }}>{pdf ? <Board pages={pages} resetKey={file.id} courseId={courseId} onReady={setS} onHistory={setH} /> : <OtherFile file={file} />}</section></div>
  </main>
}

const isVideo = (f: FileRec) => f.mime.startsWith('video/') || /\.(mp4|m4v|webm|mov|mkv|avi)$/i.test(f.name)
/** The page of the course at the university, if it came from Moodle. */
const moodleOf = (key?: string | null) => { const [host, id] = key?.split('/') ?? []; return host && id ? `https://${host}/course/view.php?id=${encodeURIComponent(id)}` : '' }

/** Shows files that are not PDFs: Moodle pages with links, notebooks, code and pictures. A video is not even loaded. */
export function OtherFile({ file }: { file: FileRec }) { return isVideoNotes(file) ? <VideoFile file={file} /> : isVideo(file) ? <VideoCard file={file} /> : <OpenFile file={file} /> }

function VideoCard({ file }: { file: FileRec }) {
  const [note, setNote] = useState('')
  // Videos from earlier versions are still stored, so they can be taken out as a file.
  const save = async () => { setNote('Getting the file'); try { const url = URL.createObjectURL(await openFile(file.sha)), a = document.createElement('a'); a.href = url; a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000); setNote('') } catch { setNote('The file is not on this device and could not be loaded.') } }
  const d = useLive(async () => ({ url: moodleOf((await db.get('course', file.courseId))?.moodleKey) }), ['course'], [file.courseId])
  return <div className="read"><section className="video-card"><h2>{pretty(file.name)}</h2><p>Videos are watched on the page of the university, not in akademiq.</p>
    {d && (d.url ? <><p><a className="button main-link" href={d.url} target="_blank" rel="noreferrer">Watch in Moodle</a></p>{file.folder && file.folder !== 'Added files' && <p className="fine">You find it there under “{file.folder.split('/').pop()}”.</p>}</> : <p>akademiq does not know the Moodle page of this course. Open your course in Moodle and look for “{file.name}”.</p>)}
    {file.size > 0 && /^video\//.test(file.mime) && <p><button className="text" onClick={() => void save()}>Save the stored video as a file</button> <span className="fine" role="status">{note}</span></p>}</section></div>
}

function OpenFile({ file }: { file: FileRec }) {
  const [state, setState] = useState<{ url?: string; text?: string; error?: string }>({})
  useEffect(() => {
    let url = '', live = true
    openFile(file.sha).then(async b => {
      const small = /^text\/|json/.test(file.mime) && b.size < 5e6
      const text = small ? await b.text() : undefined
      if (!live) return
      url = URL.createObjectURL(new Blob([b], { type: file.mime === 'text/html' ? 'text/plain' : file.mime }))
      setState({ url, text })
    }, e => { if (live) setState({ error: e.message }) })
    return () => { live = false; if (url) URL.revokeObjectURL(url) }
  }, [file.sha, file.mime])
  if (state.error) return <div className="read"><p className="bad">{state.error}</p></div>
  if (!state.url) return <div className="read"><p>Opening</p></div>
  const save = <p><a className="button" href={state.url} download={file.name}>Save file</a></p>
  if (file.mime.startsWith('audio/')) return <div className="read"><audio controls src={state.url} />{save}</div>
  if (file.mime.startsWith('image/')) return <div className="read"><img src={state.url} alt={file.name} />{save}</div>
  if (file.mime === 'text/html' && state.text) return <MoodlePage html={state.text} courseId={file.courseId} />
  if (file.mime.includes('ipynb') && state.text) return <div className="read">{save}<Notebook text={state.text} /></div>
  if (state.text !== undefined) return <div className="read">{save}<pre>{state.text}</pre></div>
  return <div className="read"><p>This type of file cannot be shown here.</p>{save}</div>
}

/** Videos of a course are watched where the university offers them, never inside akademiq. */
function MoodlePage({ html, courseId }: { html: string; courseId: string }) {
  const course = useLive(() => db.get('course', courseId), ['course'], [courseId])
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const links: { label: string; url: string }[] = [], videos: string[] = []
  const good = (u: string) => /^https?:\/\//i.test(u)
  let label = ''
  const walk = (n: Node) => {
    if (n.nodeType === 3) { const t = n.textContent!.trim(); if (t && !good(t)) label = t; return }
    const el = n as Element, tag = el.tagName?.toLowerCase()
    if ((tag === 'source' || tag === 'iframe') && good(el.getAttribute('src') ?? '')) videos.push(label.replace(/:$/, '') || `Video ${videos.length + 1}`)
    if (tag === 'a') { const u = el.getAttribute('href') ?? ''; if (good(u)) links.push({ label: el.textContent?.trim() || label || u, url: u }); return }
    n.childNodes.forEach(walk)
  }
  walk(doc.body)
  const page = moodleOf(course?.moodleKey)
  return <div className="read"><h3>{doc.title}</h3>
    {videos.length > 0 && <><ul>{videos.map((v, i) => <li key={i}>{v}</li>)}</ul>{page ? <p><a className="button main-link" href={page} target="_blank" rel="noreferrer">Watch in Moodle</a></p> : <p>Watch these videos on the page of your university.</p>}<p className="fine">You find them there under “{doc.title}”.</p></>}
    {links.map((l, i) => <p key={i}><a href={l.url} target="_blank" rel="noreferrer">{l.label}</a></p>)}
    {!videos.length && !links.length && <p style={{ whiteSpace: 'pre-wrap' }}>{doc.body.textContent?.trim()}</p>}</div>
}

function Notebook({ text }: { text: string }) {
  let cells: { cell_type: string; source: string | string[]; outputs?: any[] }[] = []
  try { cells = JSON.parse(text).cells ?? [] } catch { return <pre>{text.slice(0, 20000)}</pre> }
  const join = (s: unknown) => (Array.isArray(s) ? s.join('') : String(s ?? ''))
  return <div className="notebook">{cells.map((c, i) => c.cell_type === 'markdown' ? <Rich key={i} text={join(c.source)} /> : <div key={i} className="cell"><pre>{join(c.source)}</pre>{(c.outputs ?? []).map((o, n) => { const png = o.data?.['image/png'], t = join(o.text ?? o.data?.['text/plain']); return png ? <img key={n} alt="" src={`data:image/png;base64,${join(png).trim()}`} /> : t ? <pre key={n} className="out">{t.slice(0, 5000)}</pre> : null })}</div>)}</div>
}
