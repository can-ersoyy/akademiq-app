import { useEffect, useState, useSyncExternalStore } from 'react'
import { canRun, localState, MODELS, onLocal, turnOn } from '../lib/local'
import { read, TASKS, type Kind } from '../lib/drawing'
import { draw, forgetAll, labState, onLab, best, RIVALS, score, stop, test, type Rival, type Run } from '../lib/lab'
import { HomeButton } from './Main'
import { Icon } from './bits'
import { go } from './hooks'
import Visual from './Visual'

/** Tries out which small AI can draw on this device. */
export function Lab() {
  const s = useSyncExternalStore(onLab, labState), [can, setCan] = useState<boolean | null>(null), [pick, setPick] = useState<Rival>('bonsai'), [show, setShow] = useState<Rival | null>(null)
  useEffect(() => { canRun().then(setCan, () => setCan(false)); return () => stop() }, [])
  const seen = s.on ?? show ?? (Object.keys(s.runs) as Rival[]).sort((a, b) => s.runs[b]!.at - s.runs[a]!.at)[0], run = seen && s.runs[seen]
  return <main className="course">
    <header className="bar"><HomeButton /><button className="icon" aria-label="Back to the settings" onClick={() => go('/settings')}><Icon name="back" /></button></header>
    <div className="course-in narrow lab">
      <h1>Drawing test</h1>
      <p>A small AI on this device describes plots and diagrams, and akademiq draws them. Each one gets the same {TASKS.length} tasks. It uses none of your AI requests. A short result is sent to akademiq, so that your devices can be compared.</p>
      {can === false && <p className="bad">This browser cannot run an AI by itself.</p>}
      {s.note && <p className="bad" role="alert">{s.note}</p>}
      {can && <section><h2>Choose an AI</h2>
        {RIVALS.map(k => { const r = s.runs[k], x = r && score(r); return <label key={k} className="tick"><input type="radio" name="rival" checked={(s.on ?? pick) === k} disabled={!!s.on && s.busy} onChange={() => { setPick(k); setShow(k); if (s.on) stop() }} /><span><b>{MODELS[k].name}</b>, {MODELS[k].gb} GB. {MODELS[k].about}{r && x && <span className={'result ' + (r.end ? 'bad' : 'good')}>{r.end ? `${r.end[0].toUpperCase()}${r.end.slice(1)}. ` : ''}{x.n > 0 && `${x.right} of ${x.n} right, ${x.each.toFixed(1)} s each`}</span>}</span></label> })}
        {s.state === 'loading' ? <><progress max={s.of || 1} value={s.of ? s.got : undefined} aria-label="Progress" /><p role="status">{s.of ? `${s.got} of ${s.of} MB` : 'Starting'}. Keep this page open.</p></>
          : s.on && s.busy && run && <p role="status">{run.end ? `Drawing ${Math.min(TASKS.length, run.drawn.length + 1)} of ${TASKS.length}` : 'Drawing your task'}</p>}
        <div className="row">{s.busy ? <button onClick={() => stop()}>Stop</button> : <button className="main" onClick={() => { setShow(pick); void test(pick) }}>Start the test</button>}{!s.busy && Object.keys(s.runs).length > 0 && <button onClick={() => void forgetAll()}>Delete downloads and results</button>}</div>
        <p className="fine">Use Wi-Fi. Only the download of one AI is kept at a time. If the app closes, that AI is too large for this device: open the test again and try another.</p>
      </section>}
      {seen && run && !s.busy && s.state !== 'loading' && !run.end && <Use k={seen} />}
      {!s.busy && s.state !== 'loading' && <Suggest runs={s.runs} />}
      {s.on && s.state === 'ready' && s.runs[s.on]?.end === '' && <Own key={s.on} busy={s.busy} />}
      {seen && run && run.drawn.length > 0 && <section><h2>Drawn by {MODELS[seen].name}</h2>
        {run.drawn.map((d, i) => <Drawing key={i} kind={TASKS[i].kind} task={TASKS[i].ask} answer={d.answer} ms={d.ms} right={d.right} />)}</section>}
    </div>
  </main>
}
/** Takes a model from the test into the courses. */
function Use({ k }: { k: Rival }) {  const l = useSyncExternalStore(onLocal, localState), name = MODELS[k].name
  if (l.size === k) return <section><p className="good">{name} is on for your courses.</p><p>Open a topic, select a term and press Explain. Below the explanation is “Draw it”. Hints and solutions can use it too.</p></section>
  return <section><h2>Use it in your courses</h2><p>{name} can explain terms, give hints, write solutions and draw. The cloud AI stays more reliable, so you are asked each time which one to use.</p>
    {l.state === 'loading' ? <p role="status">{l.of ? `${l.got} of ${l.of} MB` : 'Starting and trying it out'}</p> : <div className="row"><button className="main" onClick={() => { stop(); void turnOn(k) }}>Use {name}</button></div>}{l.note && <p className="bad" role="alert">{l.note}</p>}</section>
}
/** Says which model the test found best for this device, and puts it to work. */
function Suggest({ runs }: { runs: Partial<Record<Rival, Run>> }) {
  const l = useSyncExternalStore(onLocal, localState), k = best(runs, l.size)
  if (!k) return null
  return <section><h2>Best for this device</h2>
    <p>In the test, {MODELS[k].name} drew best: more of its drawings were right than those of the others.{l.size && l.size !== k ? ` ${MODELS[l.size].name} is on now, but drew less well.` : ''}</p>
    {l.size === k ? <p className="good">{MODELS[k].name} is on for your courses.</p> : <div className="row"><button className="main" onClick={() => { stop(); void turnOn(k) }}>Use {MODELS[k].name}</button></div>}
    {l.note && <p className="bad" role="alert">{l.note}</p>}
  </section>
}
function Drawing({ kind, task, answer, ms, right }: { kind: Kind; task: string; answer: string; ms: number; right?: boolean }) {
  const v = read(kind, answer)
  return <div className="drawing"><p><b>{task}</b></p>{v ? <Visual v={v} /> : <p className="bad">Could not be drawn.</p>}
    <p className="fine">{v && right !== undefined && <span className={right ? 'good' : 'bad'}>{right ? 'Right. ' : 'Not right. '}</span>}{(ms / 1000).toFixed(1)} s</p>{(!v || right === false) && <details><summary>Answer of the AI</summary><pre>{answer || '(empty)'}</pre></details>}</div>
}
function Own({ busy }: { busy: boolean }) {
  const [task, setTask] = useState(''), [kind, setKind] = useState<Kind>('plot'), [out, setOut] = useState<{ kind: Kind; task: string; answer: string; ms: number } | null>(null)
  const run = async () => { try { setOut({ kind, task, ...(await draw(kind, task)) }) } catch { /* the page shows why */ } }
  return <section><h2>Your own task</h2>
    <form className="stack" onSubmit={e => { e.preventDefault(); void run() }}><label>What should it draw?<textarea rows={2} maxLength={400} required value={task} onChange={e => setTask(e.target.value)} placeholder="The ReLU function from -3 to 3" /></label>
      <div className="row"><select aria-label="Kind" value={kind} onChange={e => setKind(e.target.value as Kind)}><option value="plot">Plot</option><option value="diagram">Diagram</option></select><button disabled={busy}>{busy ? 'Drawing' : 'Draw'}</button></div></form>
    {out && <Drawing {...out} />}</section>
}
