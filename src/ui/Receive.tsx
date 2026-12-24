import { useEffect, useRef, useState } from 'react'
import { CHANNEL, nothing, receiver, takeLink, type Arriving } from '../lib/receive'
import { saveLink, titleOf } from '../lib/inbox'
import type { InboxRec } from '../lib/types'
import { stayAwake } from '../lib/awake'
import { ImportDialog } from './Home'
import { HomeButton } from './Main'
import { MoodleExtension } from './MoodleExtension'
import { go } from './hooks'
import { Button, Icon, Meter, Notice, Row, Stack } from './kit'

/**
 * Where the files of a Moodle course arrive that the Chrome extension sends. They are not stored before the person agrees.
 * A link goes straight into the inbox, and nothing else is done with it.
 */
export function Receive() {
  const [a, setA] = useState<Arriving>(nothing), [ask, setAsk] = useState(false), adding = useRef(false), [link, setLink] = useState<{ rec: InboxRec; fresh: boolean } | null>(null)
  useEffect(() => {
    const take = receiver(x => { setA(x); setAsk(x.state === 'done' && x.sent.files.length > 0) }, () => adding.current)
    const hear = (e: MessageEvent) => {
      const d = e.data
      if (e.source !== window || e.origin !== location.origin || d?.channel !== CHANNEL || d.to !== 'app') return
      const answer = (r: { ok: boolean; error?: string }) => window.postMessage({ channel: CHANNEL, to: 'extension', id: d.id, ok: r.ok, error: r.error }, location.origin)
      if (d.kind === 'link') { void takeLink(d, saveLink).then(r => { if (r.saved) setLink(r.saved); answer(r) }); return }
      if (d.kind === 'start') setLink(null)
      answer(take(d))
    }
    addEventListener('message', hear)
    return () => removeEventListener('message', hear)
  }, [])
  useEffect(() => (a.state === 'coming' ? stayAwake() : undefined), [a.state])
  const n = a.sent.files.length, files = `${n} ${n === 1 ? 'file' : 'files'}`
  return <main className="course">
    <header className="bar"><HomeButton /></header>
    <div className="course-in narrow">
      {link && a.state !== 'waiting' && <Notice role="status"><span>{link.fresh ? 'Saved to Inbox' : 'Already in your Inbox'}: {titleOf(link.rec)}</span><a href="#/inbox">View Inbox</a></Notice>}
      <h1>{a.state === 'waiting' ? link ? link.fresh ? 'Saved to Inbox' : 'Already in your Inbox' : 'From Chrome' : a.sent.title || 'Files from Moodle'}</h1>
      {a.state === 'waiting' && (link ? <section role="status"><p className="big-line">{titleOf(link.rec)}</p><p className="fine clip">{link.rec.url}</p><p>Make a course from it whenever you want, or add it to one you have.</p>
        <Row><Button variant="primary" onClick={() => go('/inbox')}><Icon name="check" size={18} />View Inbox</Button><Button onClick={() => go('/')}>Main page</Button></Row></section> : <MoodleExtension />)}
      {a.state === 'coming' && <Stack role="status"><Meter percent={a.part * 100} /><p className="clip">{a.name || 'Waiting for the first file'}</p><p>{files} here. Keep this page and the Moodle page open.</p></Stack>}
      {a.state === 'stopped' && <p className="bad" role="alert">{a.note}</p>}
      {(a.state === 'done' || a.state === 'stopped') && <section>
        <p>{n ? `${files} arrived. They are not in a course yet.` : 'No files arrived.'}</p>
        {a.missed.length > 0 && <details><summary>{a.missed.length} left out</summary><ul>{a.missed.map((m, i) => <li key={i}>{m.name}: {m.why}</li>)}</ul></details>}
        <Row>{n > 0 && <Button variant="primary" onClick={() => setAsk(true)}>Add {files}</Button>}<Button onClick={() => go('/')}>{n ? 'Discard' : 'Main page'}</Button></Row>
      </section>}
    </div>
    {ask && <ImportDialog sent={a.sent} onWork={on => { adding.current = on }} onClose={() => setAsk(false)} onDone={() => setA(nothing)} />}
  </main>
}
