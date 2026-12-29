import { useState, useSyncExternalStore } from 'react'
import { backend } from '../lib/backend'
import { aiError } from '../lib/check'
import * as db from '../lib/db'
import { localState, onLocal, route, type By } from '../lib/local'
import { makeNotebook, partsOfTopic } from '../lib/notebookai'
import { ownFor } from '../lib/own'
import { PASTE } from '../lib/paste'
import type { Shown } from '../lib/translate'
import type { CourseRec, PlanRec } from '../lib/types'
import { Tick } from './Generate'
import { go, useLive } from './hooks'
import { useOwn } from './OwnAi'
import { Left } from './Quota'
import { howOfPick, ModelSelect } from './Which'
import { Button, Row } from './kit'

/** Headings can have formulas and bold words, a list of choices cannot. */
const words = (s: string) => s.replace(/\*\*|[$`]/g, '')

/** Lets an AI write a notebook about one topic of the course or a part of it, about several topics, or about the whole course. */
export function MakeNotebook({ course, plan, shown }: { course: CourseRec; plan: PlanRec | undefined; shown: Shown }) {
  const [picked, setPicked] = useState<string[]>([]), [part, setPart] = useState(''), [wish, setWish] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [colab, setColab] = useState(false)
  const here = useSyncExternalStore(onLocal, localState), topics = plan?.topics ?? [], chosen = topics.length === 1 ? topics : topics.filter(t => picked.includes(t.id)), whole = topics.length > 1 && chosen.length === topics.length, key = chosen.map(t => t.id).join('\n')
  useOwn()
  const own = ownFor('notebook'), signedIn = backend.signedIn()
  const [model, setModel] = useState<string>(() => {
    if (route('notebook') === 'device' && here.size) return 'device'
    if (own) return `own:${own}`
    return signedIn ? '' : here.size ? 'device' : PASTE
  })
  const free = model === PASTE || model.startsWith('own:') || model === 'device'
  const d = useLive(async () => {
    const lessons = await Promise.all(key.split('\n').filter(Boolean).map(id => db.get('lesson', `${course.id}/${id}`))), one = lessons.length === 1 ? lessons[0] : undefined
    return { key, missing: lessons.filter(l => !l).length, parts: partsOfTopic(one), names: partsOfTopic(one && shown.lesson(one)) }
  }, ['lesson', 'translation'], [course.id, key, shown])
  if (!plan || !topics.length) return <p className="fine">AI writes notebooks about the topics of a course. This course has no topics yet.</p>
  const titles = new Map(shown.plan(course, plan).topics.map(t => [t.id, t.title])), now = d?.key === key ? d : undefined
  const pick = (ids: string[]) => { setPicked(ids); setPart('') }
  const make = async (by?: By, m?: string) => {
    const how = by ? { by, ...(m ? { model: m } : {}) } : howOfPick(model)
    setBusy(true); setError('')
    const at = location.hash
    // The person may have gone somewhere else meanwhile. The notebook is then in the list.
    try { const f = await makeNotebook(course, chosen, { part: part && chosen.length === 1 ? Number(part) : undefined, wish, colab, whole }, how.by, how.model); if (location.hash === at) go(`/c/${course.id}/f/${f.id}`) } catch (e) { console.warn('akademiq notebook', e); setError(aiError(e)) }
    setBusy(false)
  }
  return <form className="nb-make" onSubmit={e => { e.preventDefault(); void make() }}>
    {topics.length === 1 ? <p><b>Topic:</b> {words(titles.get(topics[0].id) ?? topics[0].title)}</p> : <fieldset className="nb-topics" disabled={busy}><legend>Topics</legend>
      <Tick on={whole} some={chosen.length > 0} onChange={on => pick(on ? topics.map(t => t.id) : [])}><b>Whole course</b><span className="fine" role="status">{whole ? `All ${topics.length} topics` : chosen.length ? `${chosen.length} of ${topics.length} topics chosen` : 'Or choose one or more topics'}</span></Tick>
      <div className="nb-pick">{topics.map((t, i) => <Tick key={t.id} on={chosen.includes(t)} onChange={on => pick(on ? [...picked, t.id] : picked.filter(x => x !== t.id))}><span>{i + 1}. {words(titles.get(t.id) ?? t.title)}</span></Tick>)}</div></fieldset>}
    {!!now?.parts.length && <label>Part<select value={part} disabled={busy} onChange={e => setPart(e.target.value)}><option value="">The whole topic</option>{now.parts.map((p, i) => <option key={i} value={i}>{words(now.names[i] ?? p)}</option>)}</select></label>}
    <label>Runs in<select value={colab ? 'colab' : ''} disabled={busy} onChange={e => setColab(!!e.target.value)}><option value="">This page</option><option value="colab">Google Colab, with PyTorch, TensorFlow and more</option></select></label>
    <label>What should it go into?<input value={wish} maxLength={400} disabled={busy} onChange={e => setWish(e.target.value)} placeholder="Optional: more plots, real numbers, only numpy" /></label>
    <ModelSelect value={model} onChange={setModel} kind="writes" />
    <Row><Button variant="primary" disabled={busy || !now || !chosen.length}>{busy ? 'Writing the notebook' : 'Write notebook'}</Button><span className="fine" role="status">{busy ? 'This can take a few minutes. You can study meanwhile.' : free ? '' : <Left kind="writes" before="Requests: " />}</span></Row>
    {error && <p className="bad" role="alert">{error}</p>}
    <p className="fine">{!!now?.missing && (chosen.length === 1 ? 'This topic is not written yet, so AI only knows its title and summary. ' : `${now.missing === chosen.length ? 'These topics are' : `${now.missing} of these topics ${now.missing === 1 ? 'is' : 'are'}`} not written yet, so AI only knows ${now.missing === 1 ? 'its title and summary' : 'their titles and summaries'}. `)}{chosen.length > 3 && 'All topics go into one notebook, so the more you choose, the less there is about each. '}{colab ? 'AI writes explanations and Python code. You read and change it here, and run it in Colab with a Google account. It can contain mistakes.' : 'AI writes explanations and Python code that runs right here, with libraries such as numpy, sympy, matplotlib and scikit-learn. It can contain mistakes.'}{free ? '' : colab ? ' Uses one AI request.' : ' Uses one AI request, or two if the first try needs packages that do not run here.'}</p>
  </form>
}
