import { useEffect, useState } from 'react'
import type { User } from '../lib/backend'
import * as db from '../lib/db'
import { addToCourse, newCourseWith, noteLink, removeLinks, savedLinks, saveLinks, titleOf } from '../lib/inbox'
import { byOrder } from '../lib/order'
import { syncSoon } from '../lib/sync'
import type { InboxRec } from '../lib/types'
import { Icon, Sheet } from './bits'
import { go, useLive } from './hooks'
import { MainTop } from './Main'
import './inbox.css'

const KIND = { youtube: ['YouTube', 'play'], arxiv: ['arXiv', 'file'], web: ['Website', 'link'] } as const

/** Links for later. The person picks some of them for a course, and only then is anything done with them. */
export function Inbox({ user, onAccount }: { user: User | null; onAccount: () => void }) {
  const list = useLive(savedLinks, ['inbox', 'course'], [user?.id]), courses = useLive(async () => (await db.list('course')).filter(c => !c.deleted && !c.archived).sort(byOrder), ['course'], [user?.id])
  const [on, setOn] = useState<Set<string>>(new Set()), [text, setText] = useState(''), [busy, setBusy] = useState(false), [note, setNote] = useState(''), [error, setError] = useState(''), [pick, setPick] = useState(false), [local, setLocal] = useState(0)
  useEffect(() => { if (user) void db.localLinkCount().then(setLocal, () => {}) }, [user])
  // A link can be deleted on another device while it is ticked here.
  const chosen = (list ?? []).filter(r => on.has(r.id)), all = !!list?.length && chosen.length === list.length
  const toggle = (id: string) => { const s = new Set(on); if (!s.delete(id)) s.add(id); setOn(s) }
  const save = async () => {
    setBusy(true); setError(''); setNote('')
    try {
      const { saved, known, bad } = await saveLinks(text)
      setText(bad.join(' ')); if (known.length) setNote(known.length === 1 ? `“${titleOf(known[0])}” is already in your inbox.` : `${known.length} of them are already in your inbox.`)
      else if (saved.length) setNote(saved.length === 1 ? 'Saved.' : `${saved.length} links saved.`)
      if (bad.length) setError(`${bad.length === 1 ? 'This is not an address' : 'These are not addresses'}: ${bad.join(', ').slice(0, 200)}`)
    } catch (e) { setError(db.why(e)) }
    setBusy(false)
  }
  return <main className="home">
    <MainTop at="/inbox" user={user} onAccount={onAccount} />
    <div className="home-in inbox">
      <div className="title-row"><h1>Inbox</h1></div>
      {local > 0 && <div className="note">There {local === 1 ? 'is a link' : `are ${local} links`} on this device from before you signed in.<button className="text" onClick={() => void db.adoptLocal().then(() => { setLocal(0); syncSoon(100) }, () => {})}>Move to my account</button></div>}
      <form className="stack" onSubmit={e => { e.preventDefault(); void save() }}><label htmlFor="save-link">Save a link for later</label>
        <div className="row join"><input id="save-link" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={text} onChange={e => setText(e.target.value)} placeholder="YouTube, arXiv or a website" /><button disabled={busy || !text.trim()}>Save</button></div>
        {note && <p role="status">{note}</p>}{error && <p className="bad" role="alert">{error}</p>}</form>
      {list?.length === 0 && <p>Nothing here yet. Save videos and papers when you find them, and make a course from them later. With the <a href="#/settings">Chrome extension</a> it takes one click.</p>}
      {!!list?.length && <>
        <div className="inbox-do"><label className="tick"><input type="checkbox" checked={all} ref={e => { if (e) e.indeterminate = chosen.length > 0 && !all }} onChange={() => setOn(all ? new Set() : new Set(list.map(r => r.id)))} /><span>{chosen.length ? `${chosen.length} selected` : 'Select all'}</span></label>
          <button className="main" disabled={!chosen.length} onClick={() => go(newCourseWith(chosen))}>Create new course</button><button disabled={!chosen.length || !courses?.length} onClick={() => setPick(true)}>Add to existing course</button></div>
        <ul className="inbox-list">{list.map(r => <Row key={r.id} r={r} on={on.has(r.id)} onToggle={() => toggle(r.id)} />)}</ul></>}
    </div>
    {pick && <Sheet title="Add to which course?" onClose={() => setPick(false)}><p>You see the links once more before anything is added.</p><div className="options">{courses?.map(c => <a key={c.id} className="option" href={'#' + addToCourse(c.id, chosen)}><b>{c.title}</b></a>)}</div></Sheet>}
  </main>
}

function Row({ r, on, onToggle }: { r: InboxRec; on: boolean; onToggle: () => void }) {
  const [sure, setSure] = useState(false), [writing, setWriting] = useState(false), [error, setError] = useState(''), title = titleOf(r), [name, icon] = KIND[r.kind] ?? KIND.web
  const failed = (e: unknown) => setError(db.why(e))
  return <li><input type="checkbox" checked={on} onChange={onToggle} aria-label={`Select ${title}`} />
    <div><a href={r.url} target="_blank" rel="noreferrer"><b>{title}</b></a>
      <p className="inbox-about"><span className="inbox-kind"><Icon name={icon} size={16} />{name}</span><span className="clip">{r.url.replace(/^https?:\/\/(?:www\.)?/, '')}</span><span>{new Date(r.at).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' })}</span></p>
      {writing ? <form className="row join" onSubmit={e => { e.preventDefault(); setWriting(false); noteLink(r.id, String(new FormData(e.currentTarget).get('note') ?? '')).catch(failed) }}><input autoFocus name="note" aria-label={`Note for ${title}`} maxLength={500} defaultValue={r.note} onKeyDown={e => { if (e.key === 'Escape') setWriting(false) }} /><button>Save</button></form> : r.note && <p>{r.note}</p>}
      {error && <p className="bad" role="alert">{error}</p>}</div>
    <span className="inbox-own">{!writing && <button className="text" aria-label={`${r.note ? 'Change the note' : 'Add a note'} for ${title}`} onClick={() => setWriting(true)}>{r.note ? 'Change note' : 'Add note'}</button>}
      <button className="text danger" aria-label={sure ? `Really delete ${title}?` : `Delete ${title}`} onBlur={() => setSure(false)} onClick={() => { if (sure) removeLinks([r.id]).catch(failed); else setSure(true) }}>{sure ? 'Really delete?' : 'Delete'}</button></span></li>
}
