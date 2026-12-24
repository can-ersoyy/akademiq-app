import { useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { backend } from '../lib/backend'
import { aiError } from '../lib/check'
import { localState, onLocal, route, type By } from '../lib/local'
import type { Passage } from '../lib/passage'
import { applyDraft, locatePassage, reworkPassage, type Draft, type Target } from '../lib/rework'
import type { Fix } from '../../worker/prompts'
import { Icon, Rich } from './bits'
import { modelName, Which } from './Which'

type Job = { fix: Fix; wish: string; last?: string }
type Step = { at: 'choose' } | { at: 'which'; job: Job } | { at: 'busy' } | { at: 'draft'; draft: Draft; job: Job } | { at: 'done'; undo: () => Promise<void> } | { at: 'undone' }
const FIXES: [Fix, string, string][] = [['latex', 'Fix LaTeX', 'Repairs formulas and formatting. The words stay.'], ['clarify', 'Clarify', 'Explains the same more clearly.'], ['again', 'Regenerate', 'Writes it anew and corrects mistakes.']]

/** Has one selected passage written anew. The new version is shown first, and only replaces the passage if the person wants it. */
export function Rework({ target, selected, before, style, onClose }: { target: Target; selected: string; before: number; style: CSSProperties; onClose: () => void }) {
  // The text can change on the screen while this is open, but the passage stays that of the start.
  const [t] = useState(target), [passage, setPassage] = useState<Passage | null>(null), [step, setStep] = useState<Step>({ at: 'choose' }), [wish, setWish] = useState(''), [error, setError] = useState(''), [saving, setSaving] = useState(false)
  const live = useRef(true), card = useRef<HTMLDivElement>(null), local = useSyncExternalStore(onLocal, localState)
  useEffect(() => { live.current = true; card.current?.focus({ preventScroll: true }); return () => { live.current = false } }, [])
  useEffect(() => { locatePassage(t, selected, before).then(p => { if (live.current) setPassage(p) }, e => { if (live.current) setError(aiError(e)) }) }, [t, selected, before])
  const close = () => { if (!saving) onClose() }
  async function run(job: Job, by?: By) {
    const who = by ?? route('rework')
    if (!passage) return
    setError('')
    if (who === 'ask') { setStep({ at: 'which', job }); return }
    setStep({ at: 'busy' })
    try { const draft = await reworkPassage(t, passage, job.fix, job.wish, who, job.last); if (live.current) setStep({ at: 'draft', draft, job }) } catch (e) { if (live.current) { setStep({ at: 'choose' }); setError((e as Error).message === 'signin' ? 'Sign in to have passages rewritten.' : aiError(e)) } }
  }
  const save = async (go: () => Promise<Step>) => { setSaving(true); setError(''); try { const next = await go(); if (live.current) setStep(next) } catch (e) { if (live.current) setError(aiError(e)) } if (live.current) setSaving(false) }
  const can = !!passage && (backend.signedIn() || !!local.size)
  return <div ref={card} tabIndex={-1} className="explain-card drawn rework" role="dialog" aria-label="Fix this passage" style={style} onClick={e => e.stopPropagation()} onKeyDown={e => { e.stopPropagation(); if (e.key === 'Escape') close() }}>
    <header><b>Fix this passage</b><button className="icon" aria-label="Close" disabled={saving} onClick={close}><Icon name="close" size={18} /></button></header>
    <div className="explain-text" aria-live="polite">
      {passage && step.at !== 'done' && step.at !== 'undone' && <div className="rework-old"><Rich text={passage.text} /></div>}
      {step.at === 'choose' && passage && <><div className="row">{FIXES.map(([fix, name, about]) => <button key={fix} title={about} disabled={!can} onClick={() => void run({ fix, wish: wish.trim() })}>{name}</button>)}</div>
        <form onSubmit={e => { e.preventDefault(); if (wish.trim()) void run({ fix: 'own', wish: wish.trim() }) }}><label>Or say what to change<input value={wish} maxLength={1000} placeholder="Like: add the missing step" onChange={e => setWish(e.target.value)} /></label><button disabled={!can || !wish.trim()}>Change it</button></form>
        <p className="fine">{can ? 'Only this passage changes, and you see the new version first. Uses one AI request.' : 'Sign in to have passages rewritten.'}</p></>}
      {step.at === 'which' && <Which device="Works offline. Often makes mistakes in formulas." onPick={by => void run(step.job, by)} />}
      {step.at === 'busy' && <p>{local.state === 'loading' ? 'Starting the AI on this device' : 'Writing this passage anew'}</p>}
      {step.at === 'draft' && <><b>New version</b><div className="rework-new"><Rich text={step.draft.text} /></div>{step.draft.broken.length > 0 && <p className="bad">A formula in it may still be broken: {step.draft.broken[0]}.</p>}</>}
      {step.at === 'done' && <p>The passage was replaced. Everything else stayed as it was.</p>}
      {step.at === 'undone' && <p>The earlier passage is back.</p>}
      {error && <p className="bad" role="alert">{error}</p>}
    </div>
    {step.at === 'draft' && <footer><button className="main" disabled={saving} onClick={() => void save(async () => ({ at: 'done', undo: await applyDraft(t, step.draft) }))}>{saving ? 'Saving' : 'Replace'}</button><button className="text" disabled={saving} onClick={() => void run({ ...step.job, last: step.draft.text })}>Try again</button><button className="text" disabled={saving} onClick={() => { setError(''); setStep({ at: 'choose' }) }}>Something else</button><span className="fine">{modelName(step.draft.model)}. Can be wrong</span></footer>}
    {step.at === 'done' && <footer><button className="text" disabled={saving} onClick={() => void save(async () => { await step.undo(); return { at: 'undone' } })}>Undo</button><button className="text" disabled={saving} onClick={close}>Close</button></footer>}
  </div>
}
