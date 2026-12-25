import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react'
import { backend, type WebResult } from '../lib/backend'
import { saveLink } from '../lib/inbox'
import { openPage, type Readable } from '../lib/web'
import { Button, Icon, IconButton } from './kit'
import { Resizable } from './Resizable'

type Search = { at: 'idle' } | { at: 'busy' } | { at: 'done'; query: string; results: WebResult[]; few: boolean } | { at: 'error'; text: string }
type Page = { from: WebResult; page?: Readable; error?: string }

const said = (e: unknown, other: string) => {
  const m = e instanceof Error ? e.message : ''
  return m === 'signin' ? 'Sign in to search the web.' : !navigator.onLine ? 'You are offline. The web needs an internet connection.' : other
}
const Out = ({ url, label, children }: { url: string; label?: string; children: React.ReactNode }) => <a href={url} target="_blank" rel="noopener noreferrer" aria-label={label} title={label}>{children}</a>

/** Searches the web and opens what it finds, all inside one card. No AI is involved. `query` is searched right away. */
export function WebSearch({ query = '', lang, style, onClose }: { query?: string; lang?: string; style?: CSSProperties; onClose: () => void }) {
  const [text, setText] = useState(() => query.slice(0, 200)), [search, setSearch] = useState<Search>({ at: 'idle' }), [open, setOpen] = useState<Page | null>(null), [saved, setSaved] = useState('')
  // Only the last thing that was asked for may change the card. 0: it is closed.
  const card = useRef<HTMLElement>(null), turn = useRef(0)

  const find = useCallback(async (words: string) => {
    const q = words.trim(), mine = ++turn.current
    if (!q) return
    setOpen(null)
    if (!backend.signedIn()) { setSearch({ at: 'error', text: 'Sign in to search the web.' }); return }
    setSearch({ at: 'busy' })
    try { const r = await backend.websearch(q, lang); if (turn.current === mine) setSearch({ at: 'done', query: q, results: r.results, few: r.provider === 'fallback' }) } catch (e) { if (turn.current === mine) setSearch({ at: 'error', text: said(e, 'The search did not work. Try again in a moment.') }) }
  }, [lang])
  useEffect(() => { card.current?.focus({ preventScroll: true }); void find(query.slice(0, 200)); return () => { turn.current++ } }, [find, query])

  async function read(from: WebResult) {
    const mine = ++turn.current
    setSaved(''); setOpen({ from })
    // The button that was pressed is hidden now, and keys should still reach the card.
    card.current?.focus({ preventScroll: true })
    try { const page = await openPage(from.url); if (turn.current === mine) setOpen({ from, page }) } catch (e) { if (turn.current === mine) setOpen({ from, error: said(e, 'This page cannot be shown here. It may need a sign-in, or build its text only in the browser.') }) }
  }
  const back = () => { turn.current++; setOpen(null); card.current?.focus({ preventScroll: true }) }
  async function save(from: WebResult) {
    const mine = turn.current
    let now: string
    try { const r = await saveLink(from.url, from.title); now = !r ? 'This link cannot be saved' : r.fresh ? 'Saved to Inbox' : 'Already in Inbox' } catch { now = 'Saving did not work' }
    if (turn.current === mine) setSaved(now)
  }

  // It can stand inside the form of a quiz, so it is no form itself and none of its buttons may send one.
  return <Resizable ref={card} min={{ width: 280, height: 200 }} tabIndex={-1} className="explain-card drawn websearch" role="dialog" aria-label="Web search" style={style} onClick={e => e.stopPropagation()} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') onClose() }}>
    <header>{open ? <><IconButton type="button" label="Back to the results" icon="back" size={18} onClick={back} /><b>{open.page?.title ?? open.from.title}</b></> : <b>Web search</b>}<IconButton type="button" label="Close" icon="close" size={18} onClick={onClose} /></header>
    {!open && <div className="websearch-bar" role="search"><input type="search" enterKeyHint="search" aria-label="Search the web" placeholder="Search the web" maxLength={200} value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void find(text) } }} /><IconButton type="button" label="Search" icon="find" size={18} disabled={!text.trim()} onClick={() => void find(text)} /></div>}
    <div className="explain-text" hidden={!!open} aria-live="polite">
      {search.at === 'busy' && <p>Searching the web</p>}
      {search.at === 'error' && <p className="bad">{search.text}</p>}
      {search.at === 'done' && !search.results.length && <p>Nothing was found for “{search.query}”.</p>}
      {search.at === 'done' && search.results.length > 0 && <>{search.few && <p className="fine">The web search does not answer now. These come from Wikipedia and arXiv.</p>}
        <ol className="websearch-list">{search.results.map(r => <li key={r.url}><button type="button" onClick={() => void read(r)}><b>{r.title}</b><span className="fine">{r.domain}</span>{r.snippet && <span>{r.snippet}</span>}</button><Out url={r.url} label={`Open ${r.title} in a new tab`}><Icon name="link" size={18} /></Out></li>)}</ol></>}
    </div>
    {open && <div key={open.from.url} className="explain-text" aria-busy={!open.page && !open.error}>
      <p className="fine">{open.from.domain}</p>
      {open.error ? <p className="bad" role="alert">{open.error}</p> : open.page ? <div className="rich websearch-page" dangerouslySetInnerHTML={{ __html: open.page.html }} /> : <p role="status">Opening the page</p>}
    </div>}
    {open && <footer><Button type="button" variant="text" disabled={!!saved && saved !== 'Saving did not work'} onClick={() => void save(open.from)}>Save to Inbox</Button><Out url={open.from.url}>Open original</Out><span className="fine" role="status">{saved}</span></footer>}
  </Resizable>
}
