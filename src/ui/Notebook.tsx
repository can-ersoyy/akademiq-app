import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import DOMPurify from 'dompurify'
import * as db from '../lib/db'
import { addOut, colours, fileAt, filesFor, markdown, readNotebook, withTexts, type Control, type Out } from '../lib/notebook'
import type { Ask, Tell } from '../lib/notebook.worker'
import { openFile, syncSoon } from '../lib/sync'
import type { FileRec } from '../lib/types'
import { Icon, Rich } from './bits'
import { useLive } from './hooks'
import './notebook.css'

type Run = 'wait' | 'now' | 'good' | 'bad'
type Raw = { kind: string; data: any; to: string | null; name?: string; key?: string; width?: number }

/** Puts one message of Python into the list of what a cell shows. What a slider drew goes under that slider. */
function take(list: Out[], m: Raw): Out[] {
  if (m.to) return list.map(o => (o.kind === 'interact' && o.key === m.to ? { ...o, out: take(o.out, { ...m, to: null }) } : o))
  if (m.kind === 'clear') return []
  if (m.kind === 'stream') return addOut(list, { kind: 'stream', name: m.name ?? 'stdout', text: m.data })
  if (m.kind === 'error') return [...list, { kind: 'error', ...m.data }]
  if (m.kind === 'interact') return [...list, { kind: 'interact', key: m.key!, controls: m.data, out: [] }]
  return [...list, { kind: 'data', data: m.data, width: m.width }]
}

/** Python in the background of this page, for one notebook. It starts with the first cell that is run. */
function usePython(file: FileRec, files: FileRec[] | undefined) {
  const [state, setState] = useState(''), [on, setOn] = useState(false), [outs, setOuts] = useState<Record<number, Out[]>>({}), [runs, setRuns] = useState<Record<number, { n: number; is: Run }>>({})
  const worker = useRef<Worker | null>(null), sent = useRef(new Set<string>()), count = useRef(0), waiting = useRef(new Map<string, Record<string, unknown> | null>())
  const queue = useRef<{ i: number; code: string }[]>([]), busy = useRef(false), at = useRef(0), life = useRef(0)
  const all = useRef(files); all.current = files

  const halt = useCallback((say = '') => {
    life.current++; worker.current?.terminate(); worker.current = null; sent.current.clear(); waiting.current.clear(); queue.current = []; busy.current = false; count.current = 0
    setOn(false); setState(say); setRuns({})
  }, [])
  useEffect(() => () => { life.current++; worker.current?.terminate() }, [])

  const next = useCallback(async () => {
    const job = queue.current[0], w = worker.current, mine = life.current
    if (!job || !w || busy.current) return
    busy.current = true; at.current = job.i; queue.current.shift()
    setRuns(r => ({ ...r, [job.i]: { n: ++count.current, is: 'now' } })); setOuts(o => ({ ...o, [job.i]: [] }))
    // The files that this cell reads, with the helper programs that it imports and what those import.
    let code = job.code
    const others = (all.current ?? []).filter(f => f.id !== file.id && !f.mime.startsWith('video/'))
    const todo = filesFor(code, file.path, others), seen = new Set(todo)
    try {
      for (const f of todo) {
        if (sent.current.has(f.id)) continue
        if (f.size > 2e6) setState(`Loading ${f.name}`)
        const data = await (await openFile(f.sha)).arrayBuffer()
        if (life.current !== mine) return
        if (f.path.endsWith('.py')) { const t = new TextDecoder().decode(data); code += '\n' + t; for (const g of filesFor(t, f.path, others)) if (!seen.has(g)) { seen.add(g); todo.push(g) } }
        sent.current.add(f.id)
        w.postMessage({ do: 'files', files: [{ path: f.path, data }] } satisfies Ask, [data])
      }
    } catch (e) { if (life.current === mine) setOuts(o => ({ ...o, [job.i]: addOut(o[job.i] ?? [], { kind: 'stream', name: 'note', text: (e as Error).message + '\n' }) })) }
    if (life.current !== mine) return
    // The packages of the helpers have to be there as well.
    const extra = code.slice(job.code.length)
    w.postMessage({ do: 'run', id: job.i, code: job.code, ...(extra ? { also: extra } : {}) } satisfies Ask)
  }, [file.id, file.path])

  const start = useCallback(() => {
    if (worker.current) return
    const w = new Worker(new URL('../lib/notebook.worker.ts', import.meta.url), { type: 'module', name: 'notebook' })
    worker.current = w; setOn(true); setState('Loading Python')
    w.onerror = () => { if (worker.current === w) halt('Python could not be started. Connect to the internet once and try again.') }
    w.onmessage = ({ data: m }: MessageEvent<Tell>) => {
      if (worker.current !== w) return
      if ('state' in m) setState(m.state)
      else if ('broken' in m) { console.warn('akademiq notebook', m.broken); halt('Python could not be loaded. Connect to the internet once and try again.') }
      else if ('out' in m) { const o = JSON.parse(m.out) as Raw; setOuts(x => ({ ...x, [m.id]: take(x[m.id] ?? [], o) })) }
      else if ('called' in m) { const v = waiting.current.get(m.called); waiting.current.delete(m.called); if (v) send(m.called, v) }
      else {
        busy.current = false; setRuns(r => ({ ...r, [m.id]: { n: r[m.id]?.n ?? 0, is: m.done ? 'good' : 'bad' } }))
        // After a mistake the rest would only fail too.
        if (!m.done && queue.current.length) { const left = queue.current.map(q => q.i); queue.current = []; setRuns(r => { const x = { ...r }; for (const i of left) delete x[i]; return x }) }
        void next()
      }
    }
    const folder = file.path.split('/').slice(0, -1).join('/')
    w.postMessage({ do: 'start', folder } satisfies Ask)
  }, [file.path, halt, next])

  const send = (key: string, values: Record<string, unknown>) => {
    const w = worker.current
    if (!w) return
    // While Python is still drawing, only the latest place of a slider waits.
    if (waiting.current.has(key)) { waiting.current.set(key, values); return }
    waiting.current.set(key, null); w.postMessage({ do: 'call', key, values } satisfies Ask)
  }
  const run = (jobs: { i: number; code: string }[]) => {
    start()
    queue.current.push(...jobs.filter(j => !queue.current.some(q => q.i === j.i)))
    setRuns(r => ({ ...r, ...Object.fromEntries(jobs.filter(j => !(busy.current && at.current === j.i)).map(j => [j.i, { n: r[j.i]?.n ?? 0, is: 'wait' as const }])) }))
    void next()
  }
  return { state, on, outs, runs, run, send, halt, clear: () => setOuts({}) }
}

export default function Notebook({ file, text }: { file: FileRec; text: string }) {
  const nb = useMemo(() => readNotebook(text), [text])
  const files = useLive(async () => (await db.list('file', file.courseId)).filter(f => !f.deleted), ['file'], [file.courseId])
  const saved = useLive(() => db.get('notebook', file.id), ['notebook'], [file.id])
  const [mine, setMine] = useState<Record<number, string | null>>({}), [code, setCode] = useState(true), page = useRef<HTMLDivElement>(null)
  const python = usePython(file, files)
  const late = useRef(new Map<number, string | null>()), timer = useRef(0)
  const keep = useCallback(() => {
    clearTimeout(timer.current)
    if (!late.current.size) return
    const at = Date.now(), now = Object.fromEntries([...late.current].map(([i, t]) => [i, { text: t, at }])); late.current.clear()
    void db.update('notebook', file.id, old => ({ id: file.id, courseId: file.courseId, sha: file.sha, cells: { ...(old?.sha === file.sha ? old.cells : {}), ...now }, at })).then(() => syncSoon())
  }, [file])
  useEffect(() => { const hide = () => { if (document.hidden) keep() }; document.addEventListener('visibilitychange', hide); return () => { document.removeEventListener('visibilitychange', hide); keep() } }, [keep])
  if (!nb) return <div className="read"><p className="bad">This notebook is damaged and cannot be read.</p><pre>{text.slice(0, 20000)}</pre></div>
  const own = (i: number) => (i in mine ? mine[i] : saved?.sha === file.sha ? saved.cells[i]?.text ?? null : null)
  const textOf = (i: number) => own(i) ?? nb.cells[i].text
  const edit = (i: number, t: string | null) => { const v = t === nb.cells[i].text ? null : t; setMine(m => ({ ...m, [i]: v })); late.current.set(i, v); clearTimeout(timer.current); timer.current = window.setTimeout(keep, 800) }
  const heavy = nb.cells.some((c, i) => c.code && /^[ \t]*(?:import|from)[ \t]+(?:torch|torchvision|pytorch_lightning|lightning|tensorflow|keras|jax|cvxopt)\b/m.test(textOf(i)))
  const codes = nb.cells.flatMap((c, i) => (c.code && textOf(i).trim() ? [i] : [])), working = Object.values(python.runs).some(r => r.is === 'now' || r.is === 'wait')
  const run = (list: number[]) => { keep(); python.run(list.map(i => ({ i, code: textOf(i) }))) }
  const onward = (i: number) => { run([i]); page.current?.querySelector<HTMLElement>(`[data-cell="${codes[codes.indexOf(i) + 1]}"] textarea`)?.focus() }
  const save = () => {
    const now = withTexts(text, new Map(nb.cells.flatMap((_, i) => { const t = own(i); return t === null ? [] : [[i, t] as [number, string]] })))
    const url = URL.createObjectURL(new Blob([now], { type: file.mime })), a = document.createElement('a'); a.href = url; a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
  return <div className="read notebook-page" ref={page}>
    <div className="nb-bar">{nb.python && codes.length > 0 && (working ? <button onClick={() => python.halt('Stopped. Variables are gone, so run the cells again from the top.')}><Icon name="pause" size={18} />Stop</button> : <button className="main" onClick={() => run(codes)}><Icon name="play" size={18} />Run all</button>)}
      {python.on && !working && <button onClick={() => { python.halt(); python.clear() }}>Restart</button>}
      <button aria-pressed={!code} onClick={() => setCode(!code)}>{code ? 'Hide code' : 'Show code'}</button><button onClick={save}>Save file</button>
      <span className="nb-state" role="status">{python.state && <>{python.state}{/^Loading/.test(python.state) && <i className="nb-dots" aria-hidden />}</>}</span></div>
    {nb.python && heavy && <p className="note"><span>This notebook uses packages that do not run in the browser, such as PyTorch or cvxopt. You can read it here. To run all of it, save the file and upload it in Colab.</span><a className="button" href="https://colab.research.google.com/" target="_blank" rel="noreferrer">Open Colab</a></p>}
    {nb.python ? !python.on && !python.state && <p className="fine">The code runs in this page. The first time, Python and its packages are loaded: about 10 to 50 MB, which then stay on this device.</p> : <p className="fine">Only notebooks in Python can be run here.</p>}
    <div className="notebook">{nb.cells.map((c, i) => {
      if (!c.code) return <Prose key={i} text={c.text} pictures={c.pictures} file={file} files={files} />
      const r = python.runs[i], list = python.outs[i] ?? (own(i) === null ? c.outputs : [])
      return <section key={i} className={'nb-cell' + (r ? ' is-' + r.is : '')} data-cell={i}>
        {code && <div className="nb-code">{nb.python && <button className="icon nb-run" aria-label={r?.is === 'now' ? 'Running' : r?.is === 'wait' ? 'Waiting to run' : 'Run this cell'} title="Run (Shift and Enter)" disabled={r?.is === 'now' || r?.is === 'wait'} onClick={() => run([i])}>{r?.is === 'now' || r?.is === 'wait' ? <i className="nb-dots" /> : <Icon name="play" size={18} />}</button>}
          <Editor value={textOf(i)} fixed={!nb.python} onChange={t => edit(i, t)} onRun={() => run([i])} onNext={() => onward(i)} /></div>}
        {code && own(i) !== null && <button className="text nb-back" onClick={() => edit(i, null)}>Back to the original code</button>}
        <Outs list={list} onMove={python.send} /></section>
    })}</div></div>
}

/** Code that can be changed. The coloured text lies under the field and gives it its size. */
function Editor({ value, fixed, onChange, onRun, onNext }: { value: string; fixed: boolean; onChange: (s: string) => void; onRun: () => void; onNext: () => void }) {
  const pieces = useMemo(() => colours(value), [value]), out = useRef(false)
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget, { selectionStart: a, selectionEnd: b } = el
    const put = (s: string) => { e.preventDefault(); if (!document.execCommand('insertText', false, s)) { el.setRangeText(s, a, b, 'end'); onChange(el.value) } }
    if (e.key === 'Enter' && (e.shiftKey || e.ctrlKey || e.metaKey)) { e.preventDefault(); if (e.shiftKey) onNext(); else onRun() }
    else if (e.key === 'Escape') out.current = true
    // After Escape, Tab moves on as everywhere else, so nobody without a mouse is caught in here.
    else if (e.key === 'Tab' && !e.shiftKey && !out.current) put('    ')
    else if (e.key === 'Enter') { const line = value.slice(value.lastIndexOf('\n', a - 1) + 1, a); put('\n' + (/^[ \t]*/.exec(line)?.[0] ?? '') + (/:\s*(#.*)?$/.test(line) ? '    ' : '')) }
  }
  return <div className="nb-edit"><div className="nb-size"><pre aria-hidden={!fixed}>{pieces.map((p, i) => (p.kind ? <span key={i} className={'c-' + p.kind}>{p.text}</span> : p.text))}{'\n'}</pre>
    {!fixed && <textarea aria-label="Code" value={value} wrap="off" spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off" onFocus={() => { out.current = false }} onChange={e => onChange(e.target.value)} onKeyDown={key} />}</div></div>
}

function Prose({ text, pictures, file, files }: { text: string; pictures: Record<string, string>; file: FileRec; files?: FileRec[] }) {
  const list = useMemo(() => markdown(text), [text])
  return <div className="content nb-text">{list.map((p, i) => {
    if ('text' in p) return <Rich key={i} text={p.text} />
    if (p.src.startsWith('attachment:') || /^data:image\/(png|jpe?g|gif|webp);/.test(p.src)) { const src = pictures[p.src.slice(11)] ?? (p.src.startsWith('data:') ? p.src : ''); return src ? <img key={i} src={src} alt={p.alt} /> : null }
    if (/^https?:/.test(p.src)) return <p key={i}><a href={p.src} target="_blank" rel="noreferrer">{p.alt || 'Picture on the web'}</a></p>
    const f = files && fileAt(p.src, file.path, files)
    return f && f.mime.startsWith('image/') ? <Picture key={i} file={f} alt={p.alt} /> : files ? <p key={i} className="fine">The picture “{p.alt || p.src}” is not in this course.</p> : null
  })}</div>
}
function Picture({ file, alt }: { file: FileRec; alt: string }) {
  const [url, setUrl] = useState('')
  useEffect(() => { let live = true, u = ''; openFile(file.sha).then(b => { if (live) setUrl(u = URL.createObjectURL(new Blob([b], { type: file.mime }))) }, () => {}); return () => { live = false; if (u) URL.revokeObjectURL(u) } }, [file.sha, file.mime])
  return url ? <img src={url} alt={alt} /> : null
}

const clean = (html: string, svg = false) => DOMPurify.sanitize(html, svg ? { USE_PROFILES: { svg: true, svgFilters: true } } : { FORBID_TAGS: ['style', 'form', 'input', 'iframe', 'button', 'video', 'audio'], FORBID_ATTR: ['style', 'class', 'id'], ALLOWED_URI_REGEXP: /^(?:https?:|data:image\/)/i })
function Outs({ list, onMove }: { list: Out[]; onMove: (key: string, v: Record<string, unknown>) => void }) {
  return <>{list.map((o, i) => o.kind === 'stream' ? <pre key={i} className={'out' + (o.name === 'note' ? ' nb-note' : '')}>{o.text.slice(0, 100_000)}</pre>
    : o.kind === 'error' ? <div key={i} className="nb-error"><p><b>{o.name}</b>{o.text && ': ' + o.text}</p>{o.trace && <details><summary>Where it happened</summary><pre>{o.trace}</pre></details>}</div>
    : o.kind === 'interact' ? <Sliders key={o.key} o={o} onMove={onMove} /> : <Data key={i} data={o.data} width={o.width} />)}</>
}
function Data({ data, width }: { data: Record<string, string>; width?: number }) {
  const picture = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'].find(k => data[k])
  if (picture) return <img className="nb-plot" src={`data:${picture};base64,${data[picture]}`} width={width} alt={data['text/plain'] || 'Plot'} />
  if (data['image/svg+xml']) return <div className="nb-html" dangerouslySetInnerHTML={{ __html: clean(data['image/svg+xml'], true) }} />
  if (data['text/html']) return <div className="nb-html" dangerouslySetInnerHTML={{ __html: clean(data['text/html']) }} />
  if (data['text/latex'] ?? data['text/markdown']) return <div className="nb-html"><Rich text={data['text/latex'] ?? data['text/markdown']} /></div>
  return data['text/plain'] ? <pre className="out">{data['text/plain'].slice(0, 100_000)}</pre> : null
}
/** The controls of interact(). Python draws again whenever one of them moves. */
function Sliders({ o, onMove }: { o: Extract<Out, { kind: 'interact' }>; onMove: (key: string, v: Record<string, unknown>) => void }) {
  const [v, setV] = useState<Record<string, number | string | boolean>>(() => Object.fromEntries(o.controls.map(c => [c.name, c.value])))
  const move = (c: Control, x: number | string | boolean) => { const now = { ...v, [c.name]: x }; setV(now); onMove(o.key, now) }
  const show = (c: Control) => (c.kind === 'int' ? String(v[c.name]) : String(Number(Number(v[c.name]).toPrecision(4))))
  return <div className="nb-live"><div className="nb-controls">{o.controls.map(c => <label key={c.name}><span>{c.label}{(c.kind === 'int' || c.kind === 'float' || c.kind === 'log') && <b>{show(c)}</b>}</span>
    {c.kind === 'choice' ? <select value={String(v[c.name])} onChange={e => move(c, Number(e.target.value))}>{c.options?.map((x, i) => <option key={i} value={i}>{x}</option>)}</select>
      : c.kind === 'bool' ? <input type="checkbox" checked={!!v[c.name]} onChange={e => move(c, e.target.checked)} />
      : c.kind === 'text' ? <input value={String(v[c.name] ?? '')} onChange={e => move(c, e.target.value)} />
      : <input type="range" min={c.min} max={c.max} step={c.step} value={c.kind === 'log' ? Math.log(Number(v[c.name])) / Math.log(c.base ?? 10) : Number(v[c.name])} onChange={e => move(c, c.kind === 'log' ? (c.base ?? 10) ** Number(e.target.value) : Number(e.target.value))} />}</label>)}</div>
    <Outs list={o.out} onMove={onMove} /></div>
}
