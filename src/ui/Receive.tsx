import { useEffect, useRef, useState } from 'react'
import { CHANNEL, nothing, receiver, type Arriving } from '../lib/receive'
import { stayAwake } from '../lib/awake'
import { ImportDialog } from './Home'
import { HomeButton } from './Main'
import { MoodleExtension } from './MoodleExtension'
import { go } from './hooks'

/** Where the files of a Moodle course arrive that the Chrome extension sends. Nothing is stored before the person agrees. */
export function Receive() {
  const [a, setA] = useState<Arriving>(nothing), [ask, setAsk] = useState(false), adding = useRef(false)
  useEffect(() => {
    const take = receiver(x => { setA(x); setAsk(x.state === 'done' && x.sent.files.length > 0) }, () => adding.current)
    const hear = (e: MessageEvent) => {
      const d = e.data
      if (e.source !== window || e.origin !== location.origin || d?.channel !== CHANNEL || d.to !== 'app') return
      window.postMessage({ channel: CHANNEL, to: 'extension', id: d.id, ...take(d) }, location.origin)
    }
    addEventListener('message', hear)
    return () => removeEventListener('message', hear)
  }, [])
  useEffect(() => (a.state === 'coming' ? stayAwake() : undefined), [a.state])
  const n = a.sent.files.length, files = `${n} ${n === 1 ? 'file' : 'files'}`
  return <main className="course">
    <header className="bar"><HomeButton /></header>
    <div className="course-in narrow">
      <h1>{a.state === 'waiting' ? 'Files from Moodle' : a.sent.title || 'Files from Moodle'}</h1>
      {a.state === 'waiting' && <MoodleExtension />}
      {a.state === 'coming' && <div className="stack" role="status"><div className="meter"><i style={{ width: `${a.part * 100}%` }} /></div><p className="clip">{a.name || 'Waiting for the first file'}</p><p>{files} here. Keep this page and the Moodle page open.</p></div>}
      {a.state === 'stopped' && <p className="bad" role="alert">{a.note}</p>}
      {(a.state === 'done' || a.state === 'stopped') && <section>
        <p>{n ? `${files} arrived. They are not in a course yet.` : 'No files arrived.'}</p>
        {a.missed.length > 0 && <details><summary>{a.missed.length} left out</summary><ul>{a.missed.map((m, i) => <li key={i}>{m.name}: {m.why}</li>)}</ul></details>}
        <div className="row">{n > 0 && <button className="main" onClick={() => setAsk(true)}>Add {files}</button>}<button onClick={() => go('/')}>{n ? 'Discard' : 'Main page'}</button></div>
      </section>}
    </div>
    {ask && <ImportDialog sent={a.sent} onWork={on => { adding.current = on }} onClose={() => setAsk(false)} onDone={() => setA(nothing)} />}
  </main>
}
