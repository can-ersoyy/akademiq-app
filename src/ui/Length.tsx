import { useState } from 'react'
import { backend } from '../lib/backend'
import * as db from '../lib/db'
import { DEPTHS, USUAL } from '../lib/depth'
import type { CourseRec, Depth } from '../lib/types'
import { address } from '../lib/links'
import { MAX_SITES, readSite, type Site } from '../lib/web'
import { useLive } from './hooks'
import { useWriter } from './Generate'
import { PASTE } from '../lib/paste'
import { PickModel } from './Which'
import { writeAgain, writeAllAgain, writeTopic } from '../lib/writer'
import { Badge, Button, Check, Dialog, Icon, IconButton, Row, Stack } from './kit'

const LIST = Object.keys(DEPTHS) as Depth[]
export function PickDepth({ value, onChange, label = 'Length of each topic' }: { value: Depth; onChange: (d: Depth) => void; label?: string }) {
  return <label>{label}<select value={value} onChange={e => onChange(e.target.value as Depth)}>{LIST.map(d => <option key={d} value={d}>{DEPTHS[d].name}</option>)}</select>
    <small>{DEPTHS[value].about}. About {DEPTHS[value].requests} AI {DEPTHS[value].requests === 1 ? 'request' : 'requests'} per topic.</small></label>
}

/** Says how long the text of a topic is. Texts from before there was a choice are short. */
export function DepthTag({ depth = 'short' }: { depth?: Depth }) {
  const n = LIST.indexOf(depth) + 1
  return <Badge className={`depth-tag ${depth}`} title={DEPTHS[depth].about}><svg width="14" height="12" viewBox="0 0 14 12" aria-hidden>{[0, 1, 2].map(i => <rect key={i} x="0" y={i * 4.5} width={14} height="2.6" rx="1" opacity={i < n ? 1 : 0.25} />)}</svg>{DEPTHS[depth].name}</Badge>
}

export interface Detail { depth: Depth; web: boolean; sites: Site[] }
export const usualDetail = (): Detail => ({ depth: USUAL, web: true, sites: [] })
export const detailOf = (c: CourseRec): Detail => ({ depth: c.depth ?? USUAL, web: c.web !== false, sites: c.sites ?? [] })
export const saveDetail = (courseId: string, d: Detail) => db.update('course', courseId, c => ({ ...c!, depth: d.depth, web: d.web, sites: d.sites }))

/** How long and from what else the topics of a course are written. */
export function PickDetail({ value, onChange }: { value: Detail; onChange: (d: Detail) => void }) {
  const [text, setText] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const add = async () => {
    const words = text.split(/[\s,]+/).filter(Boolean), sites = [...value.sites], left: string[] = []
    let why = ''
    setBusy(true); setError('')
    for (const w of words) {
      const url = address(w)
      if (!url) { left.push(w); why = 'This is not the address of a website.'; continue }
      if (sites.some(s => s.url === url)) continue
      if (sites.length >= MAX_SITES) { left.push(w); why = `A course can have up to ${MAX_SITES} websites.`; continue }
      // Read once now, so that the person knows if AI will be able to.
      try { sites.push({ url, title: (await readSite(url)).title }) } catch { left.push(w); why = 'This website cannot be read. It may need a sign-in, or build its text only in the browser.' }
    }
    setBusy(false); setText(left.join(' ')); setError(why)
    if (sites.length > value.sites.length) onChange({ ...value, sites })
  }
  return <Stack className="detail"><PickDepth value={value.depth} onChange={depth => onChange({ ...value, depth })} />
    {value.depth !== 'short' && <><Check checked={value.web} onChange={e => onChange({ ...value, web: e.target.checked })}><span>Add more from the web: Wikipedia, Wikibooks, Wikiversity and arXiv. Every source is linked.</span></Check>
      <details open={value.sites.length > 0}><summary>Websites that AI should read{value.sites.length > 0 && ` (${value.sites.length})`}</summary>
        {value.sites.length > 0 && <ul className="picked papers">{value.sites.map(s => <li key={s.url}><Icon name="link" /><span>{s.title}<small>{new URL(s.url).hostname}</small></span><IconButton label={`Remove ${s.title}`} icon="close" type="button" onClick={() => onChange({ ...value, sites: value.sites.filter(x => x !== s) })} /></li>)}</ul>}
        <Row className="join"><input aria-label="Address of a website" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={text} disabled={busy} placeholder="Paste one or more addresses" onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); if (text.trim()) void add() } }} /><Button type="button" disabled={busy || !text.trim()} onClick={() => void add()}>{busy ? 'Reading' : 'Add'}</Button></Row>
        {error && <p className="bad" role="alert">{error}</p>}
        <p className="fine">Lecture notes, articles or PDFs on the web. AI uses what fits each topic.</p></details></>}
  </Stack>
}

const Wish = ({ value, onChange }: { value: string; onChange: (s: string) => void }) => <label>What should it go into?<input value={value} maxLength={400} onChange={e => onChange(e.target.value)} placeholder="Optional: full proofs, more examples, applications" /></label>

/** Has a finished topic written again, longer or with another focus, by an AI that the person can choose. */
export function Longer({ course, topicId, now, onDone }: { course: CourseRec; topicId: string; /** Its length now. */ now: Depth; onDone: () => void }) {
  const [depth, setDepth] = useState<Depth>(now === 'short' ? 'full' : 'deep'), [wish, setWish] = useState('')
  return <Stack className="detail"><PickDepth label="Length" value={depth} onChange={setDepth} /><Wish value={wish} onChange={setWish} />
    <PickModel verb="Write again" kind="writes" note="The text you see now stays until the new one is ready, and you can switch back." onPick={how => { onDone(); void writeAgain(course.id, topicId, { ...how, depth, ...(wish.trim() ? { wish: wish.trim() } : {}) }) }} /></Stack>
}
/** Length and focus of a topic that is not written yet. */
export function FirstLength({ course, topicId, onDone }: { course: CourseRec; topicId: string; onDone: () => void }) {
  const [depth, setDepth] = useState<Depth>(course.depth ?? USUAL), [wish, setWish] = useState('')
  return <Stack className="detail"><PickDepth label="Length" value={depth} onChange={setDepth} /><Wish value={wish} onChange={setWish} /><Row><Button variant="primary" onClick={() => { onDone(); void writeTopic(course.id, topicId, { depth, wish: wish.trim() }) }}>Write this topic</Button>
    <Button onClick={() => { onDone(); void writeTopic(course.id, topicId, { depth, wish: wish.trim(), model: PASTE }) }}>Use my own chatbot</Button></Row>
    <p className="fine">With your own chatbot, you copy a prompt into it and paste its answer back, {DEPTHS[depth].requests === 1 ? 'once' : `about ${DEPTHS[depth].requests} times`} for this length.</p></Stack>
}

/** For courses from before topics had a length: all their texts are short. */
export function AllLonger({ course }: { course: CourseRec }) {
  const w = useWriter(), [open, setOpen] = useState(false), [d, setD] = useState<Detail | null>(null)
  const ids = useLive(async () => {
    const [plan, lessons, again] = await Promise.all([db.get('plan', course.id), db.list('lesson', course.id), db.meta<Record<string, { at: number; failed?: boolean }>>(`again:${course.id}`)])
    return plan?.topics.filter(t => { const l = lessons.find(l => l.id === `${course.id}/${t.id}`); return l && !l.depth && !l.missing?.length && again?.[t.id]?.at !== l.at }).map(t => t.id) ?? []
  }, ['lesson', 'plan'], [course.id, w])
  if (!ids?.length || course.depth === 'short' || course.by === 'device' || !backend.signedIn()) return null
  const v = d ?? detailOf(course), n = ids.length * DEPTHS[v.depth].requests
  return <><p className="extras"><Button onClick={() => setOpen(true)}><Icon name="plus" size={18} />Make {ids.length === 1 ? '1 short topic' : `${ids.length} short topics`} longer</Button><span className="fine">These were written in the short version.</span></p>
    {open && <Dialog title="Longer topics" onClose={() => setOpen(false)}><PickDetail value={v} onChange={setD} />
      <p>AI writes {ids.length === 1 ? 'this topic' : `these ${ids.length} topics`} again, one after the other. Each old text stays until the new one is ready, and you can switch back on its page. Underlined explanations belong to the old text.</p>
      <Button variant="primary" disabled={v.depth === 'short'} onClick={() => { setOpen(false); void saveDetail(course.id, v).then(() => writeAllAgain(course.id, ids, { by: 'cloud', depth: v.depth })) }}>Write them again</Button><p className="fine">Uses about {n} AI requests. If today’s free ones run out, it goes on when there are new ones.</p></Dialog>}</>
}
