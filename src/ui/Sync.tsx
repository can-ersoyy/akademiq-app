import { useState } from 'react'
import type { User } from '../lib/backend'
import { pretty } from '../lib/course'
import { syncNow, type SyncState, type Upload } from '../lib/sync'
import { Icon, Sheet } from './bits'
import { useSync } from './hooks'

const size = (n: number) => (n < 1024 ** 2 ? `${Math.max(1, Math.round(n / 1024))} KB` : `${(n / 1024 ** 2).toFixed(n < 10 * 1024 ** 2 ? 1 : 0)} MB`)
const total = (l: Upload[], of: (u: Upload) => number) => l.reduce((n, u) => n + of(u), 0)
const running = (s: SyncState) => s.state === 'busy' && !!s.up?.some(u => u.state === 'now' || u.state === 'wait')

/** The state of the sync, always in sight. While something is uploaded or wrong, a tap shows what. Otherwise it syncs. */
export function SyncBadge({ user, onAccount }: { user: User | null; onAccount: () => void }) {
  const s = useSync(), [open, setOpen] = useState(false)
  if (!user) return <button className="text" onClick={onAccount}>Sign in</button>
  if (s.state === 'off') return <button className="text" onClick={onAccount}>Sign in again</button>
  const up = running(s) ? s.up! : null, percent = up ? Math.floor((100 * total(up, u => u.sent)) / Math.max(1, total(up, u => u.size))) : 0
  const text = up ? `Uploading ${percent} %` : s.state === 'busy' ? 'Syncing' : s.state === 'offline' ? 'Offline, saved here' : s.state === 'error' ? 'Sync problem' : 'Synced'
  return <><button className={'sync ' + s.state} title={up ? 'Show what is being uploaded' : s.note} onClick={() => { if (up || s.state === 'error' || s.state === 'offline') setOpen(true); else void syncNow() }}><Icon name="cloud" size={18} />{text}</button>
    {open && <SyncSheet s={s} onClose={() => setOpen(false)} />}</>
}

const ORDER = { now: 0, failed: 1, wait: 2, done: 3 }
function SyncSheet({ s, onClose }: { s: SyncState; onClose: () => void }) {
  const up = s.up ?? [], busy = running(s), done = up.filter(u => u.state === 'done').length, sent = total(up, u => u.sent), all = total(up, u => u.size)
  return <Sheet title={busy ? 'Uploading' : s.state === 'busy' ? 'Syncing' : s.state === 'offline' ? 'Offline' : s.state === 'error' ? 'Sync problem' : 'Everything is synced'} onClose={onClose}>
    {s.state === 'error' && <p className="bad">{s.note}</p>}
    {s.state === 'offline' && <p>Your work is saved on this device. It syncs by itself when you are connected again.</p>}
    {up.length > 0 && <>
      <div className="up-all"><p><b>{done} of {up.length} {up.length === 1 ? 'file' : 'files'}</b><span className="fine">{size(sent)} of {size(all)}</span></p><div className="meter" role="progressbar" aria-label="All files" aria-valuenow={Math.floor((100 * sent) / Math.max(1, all))}><i style={{ width: `${(100 * sent) / Math.max(1, all)}%` }} /></div></div>
      <ul className="uploads">{[...up].sort((a, b) => ORDER[a.state] - ORDER[b.state]).map(u => <li key={u.sha} className={'up-' + u.state}>
        <span className="up-name"><b>{pretty(u.name)}</b><span className="fine">{u.course}</span></span>
        <span className="up-state">{u.state === 'done' ? <Icon name="check" size={18} /> : null}{u.state === 'now' ? `${Math.floor((100 * u.sent) / Math.max(1, u.size))} %` : u.state === 'wait' ? 'Waiting' : u.state === 'failed' ? 'Not uploaded' : ''}<span className="fine">{size(u.size)}</span></span>
        {u.state === 'now' && <div className="meter"><i style={{ width: `${(100 * u.sent) / Math.max(1, u.size)}%` }} /></div>}</li>)}</ul></>}
    {busy ? <p className="fine">Keep akademiq open until this is done. You can go on working meanwhile.</p> : s.state !== 'busy' && <div className="row"><button onClick={() => void syncNow()}>Sync now</button></div>}
  </Sheet>
}
