import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as KeyEvent } from 'react'
import { buildItems, isShortcut, move, search, type Item } from '../lib/command'
import * as db from '../lib/db'
import { setLook } from '../lib/theme'
import { Rich } from './bits'
import { go, useLive } from './hooks'
import { Dialog, DIALOG, Icon } from './kit'
import './command.css'

const OPEN = 'akademiq-command'
/** Opens the palette from anywhere, for a button on touch screens. */
export const openCommandPalette = () => { dispatchEvent(new Event(OPEN)) }

/** Mounted once. It opens with Cmd+K or Ctrl+K, and reads the records only while it is open. */
export function CommandPalette() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    // It never stands on top of another dialog.
    const show = () => { if (!document.querySelector(DIALOG)) setOpen(true) }
    const key = (e: KeyboardEvent) => {
      if (!isShortcut(e)) return
      const mine = document.querySelector('.palette')
      if (!mine && document.querySelector(DIALOG)) return
      e.preventDefault(); e.stopPropagation()
      setOpen(!mine)
    }
    const away = () => setOpen(false)
    addEventListener('keydown', key, true); addEventListener(OPEN, show); addEventListener('hashchange', away)
    return () => { removeEventListener('keydown', key, true); removeEventListener(OPEN, show); removeEventListener('hashchange', away) }
  }, [])
  return open ? <Palette onClose={() => setOpen(false)} /> : null
}

function Palette({ onClose }: { onClose: () => void }) {
  const records = useLive(async () => {
    const [courses, plans, steps, files, terms] = await Promise.all([db.list('course'), db.list('plan'), db.list('steps'), db.list('file'), db.list('term')])
    return { courses, plans, steps, files, terms }
  }, ['course', 'plan', 'steps', 'file', 'term'], [])
  // The actions are there at once, before the records are read.
  const items = useMemo(() => buildItems(records ?? { courses: [], plans: [], steps: [], files: [], terms: [] }), [records])
  const [query, setQuery] = useState(''), [at, setAt] = useState(0)
  const groups = useMemo(() => search(items, query), [items, query])
  const flat = groups.flatMap(g => g.items), active = Math.min(at, Math.max(0, flat.length - 1))
  const id = useId(), list = useRef<HTMLDivElement>(null)
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [active, groups])

  function pick(item: Item) {
    onClose()
    if (item.run === 'theme') setLook({ theme: document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark' })
    else if (item.to) go(item.to)
  }
  function key(e: KeyEvent) {
    if (e.nativeEvent.isComposing) return
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); setAt(move(active, e.key === 'ArrowDown' ? 1 : -1, flat.length)) }
    else if (e.key === 'Enter') { e.preventDefault(); if (flat[active]) pick(flat[active]) }
  }

  let n = 0
  return <Dialog title="Search and jump" className="palette" onClose={onClose}>
    <input type="search" autoFocus role="combobox" aria-label="Search and jump" aria-expanded aria-autocomplete="list" aria-controls={id} aria-activedescendant={flat[active] ? `${id}-${active}` : undefined}
      placeholder="Courses, topics, problems, files …" autoComplete="off" spellCheck={false} enterKeyHint="go" value={query} onChange={e => { setQuery(e.target.value); setAt(0) }} onKeyDown={key} />
    <div className="palette-list" id={id} role="listbox" aria-label="Results" ref={list}>
      {groups.map(g => <div key={g.section} role="group" aria-label={g.name}>
        <div className="palette-name" aria-hidden>{g.name}</div>
        {g.items.map(item => {
          const i = n++
          return <div key={item.id} id={`${id}-${i}`} role="option" aria-selected={i === active} className="palette-item" onMouseMove={() => { if (i !== active) setAt(i) }} onClick={() => pick(item)}>
            <Icon name={item.icon} size={18} />
            <span><b><Rich inline text={item.title} /></b>{item.sub && <span>{item.sub}</span>}</span>
          </div>
        })}
      </div>)}
    </div>
    {!flat.length && <p className="fine palette-none" role="status">{records ? 'Nothing found.' : 'Looking …'}</p>}
  </Dialog>
}
