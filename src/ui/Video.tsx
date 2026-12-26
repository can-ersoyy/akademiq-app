import { useEffect, useState } from 'react'
import { pretty } from '../lib/course'
import { openFile } from '../lib/sync'
import type { FileRec, Topic } from '../lib/types'
import { clock, isVideoNotes, parseVideo, watchAt, type VideoNotes } from '../lib/video'
import { Rich } from './bits'
import { ButtonLink } from './kit'

function useNotes(file: FileRec) {
  const [d, set] = useState<{ notes?: VideoNotes; error?: string }>({})
  useEffect(() => { let live = true; openFile(file.sha).then(b => b.text()).then(t => { if (live) set({ notes: parseVideo(t) }) }).catch(e => { if (live) set({ error: (e as Error).message }) }); return () => { live = false } }, [file.sha])
  return d
}
/** The notes of a video. It is watched on YouTube, and every section leads to its place there. */
export function VideoFile({ file }: { file: FileRec }) {
  const { notes: n, error } = useNotes(file)
  if (error) return <div className="read"><p className="bad">{error}</p></div>
  if (!n) return <div className="read"><p>Opening</p></div>
  return <div className="read"><section className="video-card"><h2>{n.title}</h2><p>{[n.channel, clock(n.seconds)].filter(Boolean).join(', ')}</p><p><ButtonLink href={watchAt(n.id)} target="_blank" rel="noreferrer">Watch on YouTube</ButtonLink></p><p className="fine">AI wrote these notes from the video. They can contain mistakes.</p></section>
    {n.parts.map((p, i) => <section key={i}><h3><a href={watchAt(n.id, p.at)} target="_blank" rel="noreferrer">{clock(p.at)}</a> {p.title}</h3><Rich text={p.text} /></section>)}</div>
}
function VideoPlace({ file, source }: { file: FileRec; source: Source2 }) {
  const { notes: n } = useNotes(file), from = n?.parts[source.from - 1], to = n?.parts[source.to]
  return n && from ? <a href={watchAt(n.id, from.at)} target="_blank" rel="noreferrer">{n.title}, {clock(from.at)} to {clock(to?.at ?? n.seconds)}</a> : <>{pretty(file.name)}</>
}
type Source2 = Topic['sources'][number]
/** Where the text of a topic comes from: pages, or the place in a video. */
export function Places({ topic, files }: { topic: Topic; files: FileRec[] }) {
  const list = topic.sources.flatMap(s => { const file = files.find(f => f.id === s.fileId); return file ? [{ s, file }] : [] })
  return <>{list.map(({ s, file }, i) => <span key={i}>{i > 0 && '; '}{isVideoNotes(file) ? <VideoPlace file={file} source={s} /> : <Rich inline cites text={`${pretty(file.name)}, pages ${s.from} to ${s.to}`} />}</span>)}</>
}
