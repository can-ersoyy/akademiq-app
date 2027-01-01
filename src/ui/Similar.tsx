import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { backend } from '../lib/backend'
import { aiError } from '../lib/check'
import { problemsOf, type Problem } from '../lib/course'
import { localState, onLocal, route } from '../lib/local'
import { modelsOf } from '../lib/own'
import { LEVEL_LIST, LEVELS } from '../lib/level'
import type { CourseRec, FileRec, Level } from '../lib/types'
import { originOf, variantsFile, writeVariant, type Twist } from '../lib/variant'
import type { How } from '../lib/writer'
import { go } from './hooks'
import { useOwn } from './OwnAi'
import { link } from './steps'
import { PickModel } from './Which'
import { Button, Dialog, Radio } from './kit'

/** The state lives in the page of the exercise, so that the dialog can be closed while the AI writes. */
export type Made = { state: 'idle' } | { state: 'busy' } | { state: 'ready'; problem: Problem } | { state: 'failed'; error: string }

/** Makes the same exercise once more with other numbers or a slightly different setup, and lists the ones that were made before. */
export function Similar({ course, problem, files, solution, finished, name, made, onMade, onAccount, onClose }: { course: CourseRec; problem: Problem; files: FileRec[]; solution: FileRec | null; finished?: Set<string>; name: (p: Problem) => string; made: Made; onMade: (m: Made) => void; onAccount: () => void; onClose: () => void }) {
  const [twist, setTwist] = useState<Twist>('numbers'), [level, setLevel] = useState<Level | ''>(''), here = useSyncExternalStore(onLocal, localState), own = useOwn()
  const origin = originOf(problem), file = variantsFile(files, origin), list = file ? problemsOf(file).filter(p => p.index >= 0) : []
  const first = file ? files.flatMap(f => (origin.startsWith(`${f.id}/`) ? problemsOf(f) : [])).find(p => p.key === origin) : undefined
  // Whoever closed the dialog is writing on the paper by now, and is told instead of being taken away.
  const open = useRef(true)
  useEffect(() => { open.current = true; return () => { open.current = false } }, [])
  const busy = made.state === 'busy', can = backend.signedIn() || !!here.size || modelsOf(own).length > 0
  const make = async (how: How) => {
    onMade({ state: 'busy' })
    try {
      const p = await writeVariant(course, problem, solution, twist, how.by, how.model, level || undefined)
      if (open.current) { onMade({ state: 'idle' }); go(link(p)); onClose() } else onMade({ state: 'ready', problem: p })
    } catch (e) { console.warn('akademiq variant', e); onMade({ state: 'failed', error: aiError(e) }); if ((e as Error).message === 'signin') onAccount() }
  }
  return <Dialog title="Similar exercise" onClose={onClose}>
    <p>AI writes this exercise again in a different version, so you can solve the same type on your own. Its solution stays on the “Solution” tab until you want it.</p>
    {can ? <>
      <fieldset className="choice" disabled={busy}><legend>What should change?</legend>
        <Radio name="twist" checked={twist === 'numbers'} onChange={() => setTwist('numbers')}><span><b>Only the numbers</b>, the task stays the same.</span></Radio>
        <Radio name="twist" checked={twist === 'setup'} onChange={() => setTwist('setup')}><span><b>The setup too</b>, slightly different but solved the same way.</span></Radio></fieldset>
      {twist === 'setup' && <label>Difficulty<select value={level} disabled={busy} onChange={e => setLevel(e.target.value as Level | '')}><option value="">Same as this exercise</option>{LEVEL_LIST.map(l => <option key={l} value={l}>{LEVELS[l].name}</option>)}</select>{level && <small>{LEVELS[level].about}.</small>}</label>}
      <PickModel verb="Make exercise" kind="writes" busy={busy} device={route('practice') === 'device'} note="The exercise and its solution can contain mistakes." onPick={how => void make(how)} />
      {busy && <p className="fine" role="status">This can take a minute or two. You can close this and go on, it appears here when it is ready.</p>}
      {made.state === 'failed' && <p className="bad" role="alert">{made.error}</p>}
    </> : <><p>Sign in to let AI write it.</p><Button variant="primary" onClick={() => { onClose(); onAccount() }}>Sign in</Button></>}
    {(first || list.length > 0) && <section className="similar-list"><h3>All versions</h3><div className="chips">
      {first && <a className={'chip ' + (finished?.has(first.key) ? 'done' : 'open')} href={'#' + link(first)} title={name(first)} aria-current={first.key === problem.key ? 'page' : undefined} onClick={onClose}>Original</a>}
      {list.map(p => <a key={p.key} className={'chip ' + (finished?.has(p.key) ? 'done' : 'open')} aria-current={p.key === problem.key ? 'page' : undefined} href={'#' + link(p)} title={p.marker.title + (p.marker.level ? `, ${LEVELS[p.marker.level].name.toLowerCase()}` : '')} aria-label={`Version ${p.marker.label}${p.marker.level ? `, ${LEVELS[p.marker.level].name.toLowerCase()}` : ''}${finished?.has(p.key) ? ', done' : ''}`} onClick={onClose}>{p.marker.label}</a>)}</div></section>}
  </Dialog>
}
