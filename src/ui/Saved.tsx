import { useEffect, useState, useSyncExternalStore } from 'react'
import { onTrouble, trouble } from '../lib/db'
import { flush, onSaving, saving } from '../pen/ink'
import { Icon, Sheet } from './bits'
import { useSync } from './hooks'
import './saved.css'

const useSaving = () => useSyncExternalStore(onSaving, saving)
/** Pages that show the mark. Elsewhere the note below says that handwriting is waiting. */
let marks = 0
const seen = new Set<() => void>()
const useMarks = () => useSyncExternalStore(f => { seen.add(f); return () => { seen.delete(f) } }, () => marks)
const mark = (n: number) => { marks += n; for (const f of [...seen]) f() }

const NAMES = { saved: 'Saved', saving: 'Saving', failed: 'Not saved' }

/** Says in the header if the handwriting is on this device. It has its own place there, so nothing moves when it changes. */
export function SavedMark() {
  const now = useSaving(), sync = useSync()
  const [state, setState] = useState(now.state)
  const [open, setOpen] = useState(false), [busy, setBusy] = useState(false)
  useEffect(() => { mark(1); return () => mark(-1) }, [])
  // It turns to "Saved" only after a short rest, so that it does not flicker with every line.
  useEffect(() => { if (now.state !== 'saved') { setState(now.state); return } const t = setTimeout(() => setState('saved'), 500); return () => clearTimeout(t) }, [now.state])
  const again = async () => { setBusy(true); await flush(); setBusy(false) }
  return <>
    <button className={'saved ' + state} aria-label={`Handwriting: ${NAMES[state]}`} onClick={() => setOpen(true)}><Icon name={state === 'failed' ? 'close' : state === 'saving' ? 'more' : 'check'} size={14} /><span>{NAMES[state]}</span></button>
    {state === 'failed' && <span className="saved-alert" role="alert">Your handwriting is not saved yet. {now.note}</span>}
    {open && <Sheet title={NAMES[state]} onClose={() => setOpen(false)}>
      {state === 'failed' ? <><p>Your newest handwriting could not be saved on this device yet. It is still on the page, and akademiq keeps trying.</p><p>{now.note}</p><p>Keep this page open until it says “Saved”.</p>
        <div className="row"><button className="main" disabled={busy} onClick={() => void again()}>{busy ? 'Trying' : 'Try again'}</button><button onClick={() => setOpen(false)}>Keep writing</button></div></>
        : state === 'saving' ? <p>Your newest handwriting is being saved on this device. This takes a moment.</p>
        : <p>Everything you wrote is saved on this device.{sync.state === 'off' ? ' Sign in to have it on your other devices too.' : sync.state === 'idle' ? '' : ' It goes to your other devices with the next sync.'}</p>}
    </Sheet>}
  </>
}

/** Says when the storage of this device does not work, on every page. */
export function StorageNote() {
  const text = useSyncExternalStore(onTrouble, trouble), ink = useSaving(), here = useMarks()
  const say = text || (ink.state === 'failed' && !here ? `Some handwriting is not saved yet. ${ink.note}` : '')
  const [closed, setClosed] = useState('')
  useEffect(() => { if (!say) setClosed('') }, [say])
  if (!say || say === closed) return null
  // Whatever is unsaved gets a last chance, but a database that does not answer must not block the button.
  const load = async () => { await Promise.race([flush(), new Promise(r => setTimeout(r, 1500))]); location.reload() }
  return <div className="storage-note" role="alert"><span>{say}</span><button className="text" onClick={() => void load()}>Reload</button><button className="icon" aria-label="Close" onClick={() => setClosed(say)}><Icon name="close" size={18} /></button></div>
}
