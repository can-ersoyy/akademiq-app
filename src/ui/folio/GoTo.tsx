import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { PARTS, hasPart } from '../../lib/parts'
import { isNote } from '../../lib/notes'
import { DESIGNS, setLook, THEMES, type Design, type Theme } from '../../lib/theme'
import { go } from '../hooks'
import { Dialog, Icon } from '../kit'
import type { Volume } from './data'
import { match, type Target } from './overview'

/** One field that leads everywhere: pages, courses, the parts and topics of each, and the look. Opens with Ctrl or Cmd and K. */
export function GoTo({ volumes, here, onAdd, onClose }: { volumes: Volume[]; here?: Volume; onAdd: () => void; onClose: () => void }) {
  const [q, setQ] = useState(''), [at, setAt] = useState(0), list = useRef<HTMLUListElement>(null), id = useId()
  const all = useMemo<Target[]>(() => {
    const sorted = here ? [here, ...volumes.filter(v => v !== here)] : volumes
    return [
      ...(here ? PARTS.filter(([t]) => t && hasPart(t, { files: here.files.filter(f => !isNote(f)), plan: here.plan, reviewable: here.reviewable })).map(([t, name]) => ({ key: 'part ' + t, title: name, sub: here.title, kind: 'This course', icon: 'layers', href: `/c/${here.course.id}/${t}` })) : []),
      ...(here ? [{ key: 'search', title: 'Find in the course', sub: 'Topics, problems, terms and files', kind: 'This course', icon: 'find', href: `/c/${here.course.id}/search` }, { key: 'sheet', title: 'Formula sheet', sub: here.title, kind: 'This course', icon: 'file', href: `/c/${here.course.id}/sheet` }] : []),
      ...volumes.map(v => ({ key: v.course.id, title: v.title, sub: v.course.archived ? 'In the archive' : undefined, kind: 'Courses', icon: 'book', href: `/c/${v.course.id}` })),
      ...([['/', 'Home', 'home'], ['/daily', 'Daily', 'days'], ['/inbox', 'Inbox', 'inbox'], ['/analytics', 'Analytics', 'chart'], ['/settings', 'Settings', 'gear']] as const).map(([href, title, icon]) => ({ key: href, title, kind: 'Pages', icon, href })),
      { key: 'add', title: 'Add course', kind: 'Pages', icon: 'plus', run: onAdd },
      ...sorted.flatMap(v => (v.plan ? v.names.plan(v.course, v.plan).topics : []).map((t, i) => ({ key: `${v.course.id}/${t.id}`, title: t.title, sub: `Topic ${i + 1}, ${v.title}`, kind: 'Topics', icon: 'book', href: `/c/${v.course.id}/t/${encodeURIComponent(t.id)}` }))),
      ...(Object.keys(THEMES) as Theme[]).map(t => ({ key: 'theme ' + t, title: `Colours: ${THEMES[t]}`, kind: 'Look', icon: 'moon', run: () => { setLook({ theme: t }); onClose() } })),
      ...(Object.keys(DESIGNS) as Design[]).filter(d => d !== 'folio').map(d => ({ key: 'design ' + d, title: `Design: ${DESIGNS[d]}`, kind: 'Look', icon: 'moon', run: () => setLook({ design: d }) })),
    ]
  }, [volumes, here, onAdd, onClose])
  const found = useMemo(() => match(all, q), [all, q]), on = Math.min(at, found.length - 1)
  useEffect(() => { list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [on, found])
  const open = (t?: Target) => { if (!t) return; if (t.run) t.run(); else { onClose(); go(t.href!) } }
  const key = (e: React.KeyboardEvent) => {
    const to = e.key === 'ArrowDown' ? on + 1 : e.key === 'ArrowUp' ? on - 1 : e.key === 'Home' && !q ? 0 : e.key === 'End' && !q ? found.length - 1 : null
    if (to !== null && found.length) { e.preventDefault(); setAt((to + found.length) % found.length) }
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); open(found[on]) }
  }
  return <Dialog title="Go to" onClose={onClose}><div className="fo-goto">
    <input autoFocus type="search" role="combobox" aria-expanded aria-controls={id} aria-autocomplete="list" aria-activedescendant={found.length ? `${id}-${on}` : undefined} aria-label="Go to" placeholder="A course, topic or page" autoComplete="off" spellCheck={false} value={q} onChange={e => { setQ(e.target.value); setAt(0) }} onKeyDown={key} />
    {found.length ? <ul ref={list} id={id} role="listbox" aria-label="Results">{found.map((t, i) => <li key={t.key} id={`${id}-${i}`} role="option" aria-selected={i === on} onPointerMove={() => setAt(i)} onClick={() => open(t)}>
      <Icon name={t.icon} size={18} /><span className="fo-hit"><b>{t.title}</b>{t.sub && <span>{t.sub}</span>}</span><span className="fo-kind">{t.kind}</span></li>)}</ul> : <p role="status">Nothing has all of these words. {here && 'Find in the course also looks into the texts.'}</p>}
  </div></Dialog>
}
