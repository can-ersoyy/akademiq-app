import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { languageOfFile } from '../lib/course'
import { MOST_TYPED } from '../lib/latex'
import { openFile } from '../lib/sync'
import type { FileRec } from '../lib/types'
import { addOut, noColours, type Out } from '../lib/notebook'
import type { Ask, Tell } from '../lib/notebook.worker'
import { saveCode, unsaved } from '../lib/typed'
import { CodeField, type Help } from './CodeField'
import { Button, Dialog, Icon, Row } from './kit'
import { Outs, take, type Raw } from './Notebook'
import type { Typed } from './TypedAnswer'
import './code.css'

const LANGUAGES = ['Python', 'C', 'C++', 'Java', 'JavaScript', 'TypeScript', 'SQL', 'Rust', 'Zig', 'Haskell', 'TLA+', 'Other']
/** What the AI is told about a run. */
const MOST_OUT = 4000

/** The latest run as plain text. Of a long one, the beginning and the end stay. */
function summary(list: Out[]): string {
  const text = list.map(o => (o.kind === 'stream' ? o.text : o.kind === 'error' ? `\n${o.name}: ${o.text}\n${noColours(o.trace).slice(-1200)}\n`
    : o.kind === 'data' ? (Object.keys(o.data).some(k => k.startsWith('image/')) ? '[a picture or plot]\n' : (o.data['text/plain'] ?? '[formatted output]') + '\n') : '[interactive controls]\n')).join('').trim()
  if (!text) return '(The code ran and printed nothing.)'
  return text.length > MOST_OUT ? `${text.slice(0, MOST_OUT / 2)}\n[…]\n${text.slice(-MOST_OUT / 2)}` : text
}

/** Python in the background of this page, for one problem. It starts with the first run. */
function useRunner(onDone: (code: string, out: string) => void) {
  const [state, setState] = useState(''), [on, setOn] = useState(false), [running, setRunning] = useState(false), [outs, setOuts] = useState<Out[]>([])
  const worker = useRef<Worker | null>(null), list = useRef<Out[]>([]), job = useRef<{ id: string; code: string } | null>(null), count = useRef(0)
  const asked = useRef(new Map<number, (answer: string) => void>()), asks = useRef(0), done = useRef(onDone); done.current = onDone
  const show = (now: Out[]) => { list.current = now; setOuts(now) }

  const halt = useCallback(() => {
    worker.current?.terminate(); worker.current = null; job.current = null
    for (const f of asked.current.values()) f('null')
    asked.current.clear(); setOn(false); setRunning(false); setState('')
  }, [])
  useEffect(() => () => { worker.current?.terminate(); worker.current = null }, [])
  /** Ends the run with a line that says why. */
  const fail = (why: string) => { const j = job.current; show(addOut(list.current, { kind: 'stream', name: 'note', text: why + '\n' })); halt(); if (j) done.current(j.code, summary(list.current)) }

  const start = () => {
    if (worker.current) return worker.current
    const w = new Worker(new URL('../lib/notebook.worker.ts', import.meta.url), { type: 'module', name: 'code' })
    worker.current = w; setOn(true); setState('Loading Python')
    w.onerror = () => { if (worker.current === w) fail('Python could not be started. Connect to the internet once and try again.') }
    w.onmessage = ({ data: m }: MessageEvent<Tell>) => {
      if (worker.current !== w) return
      if ('state' in m) setState(m.state)
      else if ('broken' in m) { console.warn('akademiq code', m.broken); fail('Python could not be loaded. Connect to the internet once and try again.') }
      else if ('out' in m) { if (m.id === job.current?.id) show(take(list.current, JSON.parse(m.out) as Raw)) }
      else if ('help' in m) { asked.current.get(m.help)?.(m.answer); asked.current.delete(m.help) }
      else if ('done' in m && m.id === job.current?.id) { const j = job.current; job.current = null; setRunning(false); done.current(j.code, summary(list.current)) }
    }
    w.postMessage({ do: 'start', folder: '' } satisfies Ask)
    return w
  }
  const run = (code: string) => {
    if (job.current || !code.trim()) return
    const w = start(), id = String(++count.current)
    job.current = { id, code }; show([]); setRunning(true)
    w.postMessage({ do: 'run', id, code } satisfies Ask)
  }
  /** Sliders of interact(). */
  const send = (key: string, values: Record<string, unknown>) => worker.current?.postMessage({ do: 'call', key, values } satisfies Ask)
  const help: Help = async <T,>(what: Extract<Ask, { do: 'help' }>['what'], code: string, at: number) => {
    const w = worker.current
    if (!w || job.current) return null
    const ask = ++asks.current, lines = code.slice(0, at).split('\n')
    // Python counts whole letters, a browser counts the halves of some rare ones.
    const answer = await new Promise<string>(r => { asked.current.set(ask, r); w.postMessage({ do: 'help', ask, what, code, before: '', line: lines.length, column: [...lines.at(-1)!].length } satisfies Ask) })
    return JSON.parse(answer) as T | null
  }
  return { state, on, running, outs, run, send, help, stop: () => fail('Stopped. Variables are gone.'), clear: () => show([]) }
}

/** The answer as program code. Python runs here; everything can be checked by the AI. */
export default function CodeAnswer({ answer, courseId, locked, starters = [], onWrote }: { answer: Typed; courseId: string; locked?: boolean; /** Code files that came with the sheet. */ starters?: FileRec[]; onWrote?: () => void }) {
  const { id } = answer, box = useRef<HTMLDivElement>(null), last = useRef(0)
  const [code, setCode] = useState(answer.code), [lang, setLang] = useState(answer.codeLang), [out, setOut] = useState(answer.codeOut)
  const now = useRef({ code, lang }); now.current = { code, lang }
  // The last run and the code that it ran. An output only counts for exactly this code.
  const ran = useRef({ code: answer.code, out: answer.codeOut })
  // Another device or window can change it too. What is being typed here is never taken back.
  useEffect(() => {
    if (!answer.loaded || unsaved(id) || answer.at < last.current) return
    setCode(answer.code); setLang(answer.codeLang); setOut(answer.codeOut)
    if (answer.codeOut) ran.current = { code: answer.code, out: answer.codeOut }
  }, [answer.loaded, answer.code, answer.codeLang, answer.codeOut, answer.at, id])
  useEffect(() => { if (answer.chosen && !locked) box.current?.querySelector('textarea')?.focus() }, [])

  const save = (code: string, lang: string, out: string) => { last.current = Date.now(); setOut(out); saveCode(id, courseId, code, lang, out) }
  const python = useRunner((of, text) => {
    ran.current = { code: of, out: text }
    if (now.current.code === of && now.current.lang === 'Python') save(of, 'Python', text)
  })
  const change = (s: string, language = lang) => {
    const next = s.slice(0, MOST_TYPED)
    now.current = { code: next, lang: language }; setCode(next); setLang(language)
    save(next, language, language === 'Python' && next === ran.current.code ? ran.current.out : '')
    if (next.trim()) onWrote?.()
  }
  // A starter file that would replace other code waits for a yes.
  const [replace, setReplace] = useState<{ code: string; lang: string } | null>(null), [failed, setFailed] = useState('')
  const load = async (f: FileRec) => {
    setFailed('')
    try {
      const text = (await (await openFile(f.sha)).text()).replace(/\r\n?/g, '\n'), next = { code: text, lang: languageOfFile(f.name) ?? now.current.lang }
      if (now.current.code.trim() && now.current.code !== text.slice(0, MOST_TYPED)) setReplace(next)
      else change(next.code, next.lang)
    } catch (e) { setFailed((e as Error).message) }
  }
  const isPython = lang === 'Python', runs = isPython && !locked
  const run = () => { if (!runs || python.running || !code.trim()) return; ran.current = { code: '', out: '' }; save(code, lang, ''); python.run(code) }

  return <div className="typed code-answer" ref={box}>
    <div className="code-bar">
      <select aria-label="Programming language" value={lang} disabled={locked || !answer.loaded || python.running} onChange={e => change(code, e.target.value)}>{LANGUAGES.map(l => <option key={l}>{l}</option>)}</select>
      {!locked && starters.length > 0 && <select aria-label="Load a starter file" value="" disabled={!answer.loaded || python.running} onChange={e => { const f = starters.find(f => f.id === e.target.value); if (f) void load(f) }}><option value="">Load starter…</option>{starters.map(f => <option key={f.id} value={f.id}>{f.name}</option>)}</select>}
      {runs && (python.running ? <Button onClick={python.stop}><Icon name="pause" size={18} />Stop</Button> : <Button variant="primary" disabled={!code.trim()} title="Run (Ctrl and Enter)" onClick={run}><Icon name="play" size={18} />Run</Button>)}
      {runs && !python.running && (python.outs.length > 0 || out) && <Button onClick={() => { python.clear(); ran.current = { code: '', out: '' }; save(code, lang, '') }}>Clear output</Button>}
      <span className="code-state" role="status">{python.state || (python.running ? 'Running' : '')}{(python.running || /^Loading/.test(python.state)) && <i className="nb-dots" aria-hidden />}</span>
    </div>
    <div className="code-edit">
      {isPython ? <CodeField value={code} fixed={!!locked || !answer.loaded} live={python.on} help={python.help} words={() => [code]} onChange={s => change(s)} onRun={run} onNext={run} />
        : <PlainCode value={code} readOnly={!!locked || !answer.loaded} onChange={s => change(s)} />}
    </div>
    {runs && (python.outs.length > 0 || python.running) ? <div className="code-out notebook" role="region" aria-label="Output" tabIndex={0}><Outs list={python.outs} onMove={python.send} /></div>
      : out && isPython ? <div className="code-out notebook" role="region" aria-label="Output of the last run" tabIndex={0}><p className="fine">Last run</p><pre className="out">{out}</pre></div> : null}
    {failed && <p className="code-note bad" role="alert">{failed}</p>}
    {replace && <Dialog title="Replace your code?" onClose={() => setReplace(null)}><p>The starter file takes the place of what is in the editor.</p><Row><Button variant="danger" onClick={() => { change(replace.code, replace.lang); setReplace(null) }}>Replace</Button><Button onClick={() => setReplace(null)}>Keep my code</Button></Row></Dialog>}
    {code.length >= MOST_TYPED && <p className="typed-full" role="status">This code is as long as it can get: {MOST_TYPED.toLocaleString()} characters.</p>}
    {!locked && <p className="code-note fine">{isPython ? 'Python runs in this page. The first run loads it, which can take a moment.' : 'Only Python can be run here. The AI check works for every language.'}</p>}
  </div>
}

/** Code in a language that does not run here. */
function PlainCode({ value, readOnly, onChange }: { value: string; readOnly: boolean; onChange: (s: string) => void }) {
  const out = useRef(false)
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget, { selectionStart: a, selectionEnd: b } = el
    const put = (s: string) => { e.preventDefault(); if (!document.execCommand('insertText', false, s)) { el.setRangeText(s, a, b, 'end'); onChange(el.value) } }
    if (readOnly || e.nativeEvent.isComposing || e.ctrlKey || e.metaKey || e.altKey) return
    // After Escape, Tab moves on as everywhere else, so nobody without a mouse is caught in here.
    if (e.key === 'Escape') out.current = true
    else if (e.key === 'Tab' && !e.shiftKey && !out.current) put('    ')
    else if (e.key === 'Enter' && !e.shiftKey) { const line = value.slice(value.lastIndexOf('\n', a - 1) + 1, a); put('\n' + (/^[ \t]*/.exec(line)?.[0] ?? '') + (/[{([]\s*$/.test(line) ? '    ' : '')) }
  }
  return <textarea className="code-plain" aria-label="Code" placeholder={readOnly ? undefined : 'Write your code here'} value={value} readOnly={readOnly} maxLength={MOST_TYPED} wrap="off" spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off" onFocus={() => { out.current = false }} onChange={e => onChange(e.target.value)} onKeyDown={key} />
}
