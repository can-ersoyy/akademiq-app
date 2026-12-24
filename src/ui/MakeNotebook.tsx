import { useState, useSyncExternalStore } from 'react'
import { backend } from '../lib/backend'
import { aiError } from '../lib/check'
import * as db from '../lib/db'
import { localState, onLocal, route, type By } from '../lib/local'
import { makeNotebook, partsOfTopic } from '../lib/notebookai'
import { ownFor } from '../lib/own'
import type { Shown } from '../lib/translate'
import type { CourseRec, PlanRec } from '../lib/types'
import { go, useLive } from './hooks'
import { useOwn } from './OwnAi'
import { Left } from './Quota'
import { Which } from './Which'

/** Headings can have formulas and bold words, a list of choices cannot. */
const words = (s: string) => s.replace(/\*\*|[$`]/g, '')

/** Lets an AI write a notebook about a topic of the course, or about one part of it. */
export function MakeNotebook({ course, plan, shown }: { course: CourseRec; plan: PlanRec | undefined; shown: Shown }) {
  const [topicId, setTopicId] = useState(''), [part, setPart] = useState(''), [wish, setWish] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [ask, setAsk] = useState(false), [colab, setColab] = useState(false)
  const here = useSyncExternalStore(onLocal, localState), topics = plan?.topics ?? [], topic = topics.find(t => t.id === topicId) ?? topics[0], id = topic?.id
  useOwn()
  const d = useLive(async () => { const lesson = id ? await db.get('lesson', `${course.id}/${id}`) : undefined; return { id, written: !!lesson, parts: partsOfTopic(lesson), names: partsOfTopic(lesson && shown.lesson(lesson)) } }, ['lesson', 'translation'], [course.id, id, shown])
  const own = ownFor('notebook')
  if (!plan || !topic) return <p className="fine">AI writes notebooks about the topics of a course. This course has no topics yet.</p>
  if (!backend.signedIn() && !here.size && !own?.startsWith('ollama:')) return <p className="fine">Sign in to let AI write a notebook.</p>
  const titles = new Map(shown.plan(course, plan).topics.map(t => [t.id, t.title])), now = d?.id === id ? d : undefined
  const make = async (by?: By) => {
    const who = by ?? route('notebook')
    if (who === 'ask') { setAsk(true); return }
    setAsk(false); setBusy(true); setError('')
    const at = location.hash
    // The person may have gone somewhere else meanwhile. The notebook is then in the list.
    try { const f = await makeNotebook(course, topic, { part: part ? Number(part) : undefined, wish, colab }, who); if (location.hash === at) go(`/c/${course.id}/f/${f.id}`) } catch (e) { console.warn('akademiq notebook', e); setError(aiError(e)) }
    setBusy(false)
  }
  return <form className="nb-make" onSubmit={e => { e.preventDefault(); void make() }}>
    <label>Topic<select value={topic.id} disabled={busy} onChange={e => { setTopicId(e.target.value); setPart('') }}>{topics.map((t, i) => <option key={t.id} value={t.id}>{i + 1}. {words(titles.get(t.id) ?? t.title)}</option>)}</select></label>
    {!!now?.parts.length && <label>Part<select value={part} disabled={busy} onChange={e => setPart(e.target.value)}><option value="">The whole topic</option>{now.parts.map((p, i) => <option key={i} value={i}>{words(now.names[i] ?? p)}</option>)}</select></label>}
    <label>Runs in<select value={colab ? 'colab' : ''} disabled={busy} onChange={e => setColab(!!e.target.value)}><option value="">This page</option><option value="colab">Google Colab, with PyTorch, TensorFlow and more</option></select></label>
    <label>What should it go into?<input value={wish} maxLength={400} disabled={busy} onChange={e => setWish(e.target.value)} placeholder="Optional: more plots, real numbers, only numpy" /></label>
    {ask && <Which device="Works without the internet. The notebook is shorter, and its code fails more often." onPick={by => void make(by)} />}
    <div className="row"><button className="main" disabled={busy || !now}>{busy ? 'Writing the notebook' : 'Write notebook'}</button><span className="fine" role="status">{busy ? 'This can take a few minutes. You can study meanwhile.' : own ? '' : <Left kind="writes" before="Requests: " />}</span></div>
    {error && <p className="bad" role="alert">{error}</p>}
    <p className="fine">{now && !now.written && 'This topic is not written yet, so AI only knows its title and summary. '}{colab ? 'AI writes explanations and Python code. You read and change it here, and run it in Colab with a Google account. It can contain mistakes. Uses one AI request.' : 'AI writes explanations and Python code that runs right here, with libraries such as numpy, sympy, matplotlib and scikit-learn. It can contain mistakes. Uses one AI request, or two if the first try needs packages that do not run here.'}</p>
  </form>
}
