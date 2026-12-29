import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { backend } from '../lib/backend'
import { aiError } from '../lib/check'
import { DEPTHS, USUAL } from '../lib/depth'
import { localState, onLocal, route, type By } from '../lib/local'
import { ownFor } from '../lib/own'
import { PASTE } from '../lib/paste'
import type { DraftTopic } from '../lib/parse'
import { addTopics, isThere, suggestMore } from '../lib/topics'
import type { CourseRec, PlanRec } from '../lib/types'
import { useParts } from './Generate'
import { go } from './hooks'
import { useOwn } from './OwnAi'
import { Left } from './Quota'
import { howOfPick, ModelSelect } from './Which'
import { Button, Check, Dialog, Icon, Segmented, Stack } from './kit'

/** The button below the topics of a course. */
export function AddTopics({ course, plan, children }: { course: CourseRec; plan: PlanRec | undefined; /** Stands beside the button. */ children?: ReactNode }) {
  const [open, setOpen] = useState(false)
  return <><p className="extras"><Button onClick={() => setOpen(true)}><Icon name="plus" size={18} />Add topics</Button>{children}<span className="fine">Type them in, or let AI suggest some.</span></p>
    {open && <AddDialog course={course} plan={plan} onClose={() => setOpen(false)} />}</>
}

function AddDialog({ course, plan, onClose }: { course: CourseRec; plan: PlanRec | undefined; onClose: () => void }) {
  const [ai, setAi] = useState(false), [title, setTitle] = useState(''), [about, setAbout] = useState('')
  const [focus, setFocus] = useState(''), [count, setCount] = useState(5), [found, setFound] = useState<(DraftTopic & { on: boolean })[] | null>(null)
  const [write, setWrite] = useState(course.ai !== false), [busy, setBusy] = useState<'' | 'ask' | 'add'>(''), [error, setError] = useState('')
  const here = useSyncExternalStore(onLocal, localState), parts = useParts(course.id)
  useOwn()
  const own = ownFor('outline'), signedIn = backend.signedIn()
  const [model, setModel] = useState<string>(() => {
    if (route('topics') === 'device' && here.size) return 'device'
    if (own) return `own:${own}`
    return signedIn ? '' : here.size ? 'device' : PASTE
  })
  const free = model === PASTE || model.startsWith('own:') || model === 'device'
  // Whoever has everything written gets the new topics too, without choosing it once more.
  const all = signedIn && !!parts?.on && (!parts.scope || parts.scope.topics === true)
  const chosen: Pick<DraftTopic, 'title' | 'summary' | 'look'>[] = ai ? found?.filter(t => t.on) ?? [] : title.trim() ? [{ title, summary: about }] : []
  const requests = chosen.length * DEPTHS[course.depth ?? USUAL].requests

  const suggest = async (by?: By, m?: string) => {
    const how = by ? { by, ...(m ? { model: m } : {}) } : howOfPick(model)
    setBusy('ask'); setError('')
    try { setFound((await suggestMore(course, { focus, count }, how.by, how.model)).map(t => ({ ...t, on: true }))) } catch (e) { console.warn('akademiq topics', e); setError(e instanceof Error && e.message === 'no topics' ? 'AI found no topics that the course does not have yet. Try again, or describe what you want.' : aiError(e)) }
    setBusy('')
  }
  const add = async () => {
    if (!ai && isThere(title, plan?.topics ?? [])) { setError('The course already has a topic with this name.'); return }
    setBusy('add'); setError('')
    try { await addTopics(course, chosen, signedIn && (all || write)); onClose(); if (!plan) go(`/c/${course.id}`) } catch (e) { console.warn('akademiq topics', e); setBusy(''); setError('The topics could not be saved. Try again.') }
  }
  const finish = <>
    {all ? <p className="fine">AI is writing this course, so it writes new topics too.</p>
      : signedIn && <Check checked={write} disabled={!!busy} onChange={e => setWrite(e.target.checked)}><span>Let AI write {ai ? 'them' : 'it'} now{course.by !== 'device' && chosen.length > 0 && <>. Needs about {requests} AI {requests === 1 ? 'request' : 'requests'}<Left kind="writes" before=", " /></>}</span></Check>}
    <Button variant="primary" disabled={!!busy || !chosen.length}>{busy === 'add' ? 'Adding' : chosen.length > 1 ? `Add ${chosen.length} topics` : 'Add topic'}</Button>
  </>
  const show = (on: boolean) => { setAi(on); setError('') }
  return <Dialog title="Add topics" onClose={onClose}>
    <Segmented><Button type="button" aria-pressed={!ai} disabled={!!busy} onClick={() => show(false)}>Type it in</Button><Button type="button" aria-pressed={ai} disabled={!!busy} onClick={() => show(true)}>Ask AI</Button></Segmented>
    {!ai ? <Stack as="form" onSubmit={e => { e.preventDefault(); void add() }}>
      <label>Name of the topic<input autoFocus required maxLength={140} value={title} disabled={!!busy} onChange={e => { setTitle(e.target.value); setError('') }} placeholder="For example Eigenvalues" /></label>
      <label>What is it about?<textarea rows={2} maxLength={400} value={about} disabled={!!busy} onChange={e => setAbout(e.target.value)} placeholder="Optional: what you want to be able to do afterwards" /><small>AI takes this into account when it writes the topic.</small></label>
      {finish}
    </Stack> : !found ? <Stack as="form" onSubmit={e => { e.preventDefault(); void suggest() }}>
        <label>What should they be about?<textarea rows={3} maxLength={2000} value={focus} disabled={!!busy} onChange={e => setFocus(e.target.value)} placeholder="Optional: applications, what the exam covers, what came before" /><small>If you leave this empty, AI looks for what the course still lacks.</small></label>
        <label>Number of topics<select value={count} disabled={!!busy} onChange={e => setCount(Number(e.target.value))}>{[1, 3, 5, 8].map(n => <option key={n} value={n}>{n === 1 ? '1' : `About ${n}`}</option>)}</select></label>
        <ModelSelect value={model} onChange={setModel} kind="writes" />
        <Button variant="primary" disabled={!!busy}>{busy ? 'AI is looking for topics' : 'Suggest topics'}</Button>
        <p className="fine" role="status">{busy ? 'This can take a minute.' : <>AI sees the topics of the course, the names of its files and problems, and what you wrote about it. You choose before anything is added.{free ? '' : <> Uses one AI request{!own && <Left kind="writes" before=", " />}.</>}</>}</p>
      </Stack>
      : <Stack as="form" onSubmit={e => { e.preventDefault(); void add() }}>
        <ul className="ai-parts">{found.map((t, i) => <li key={i}><Check checked={t.on} disabled={!!busy} onChange={e => setFound(found.map((x, n) => (n === i ? { ...x, on: e.target.checked } : x)))}><span className="tick-text"><b>{t.title}</b><span className="fine">{t.summary}</span></span></Check></li>)}</ul>
        {finish}
        <Button variant="text" type="button" className="start" disabled={!!busy} onClick={() => { setFound(null); setError('') }}>Ask for other topics</Button>
      </Stack>}
    {error && <p className="bad" role="alert">{error}</p>}
  </Dialog>
}
