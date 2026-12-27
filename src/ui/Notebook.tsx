import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import DOMPurify from 'dompurify'
import * as db from '../lib/db'
import { COLAB, direct, openInColab } from '../lib/colab'
import { addBlock, addOut, blocksOf, cellsFor, fileAt, filesFor, joinCells, markdown, moveBlock, readNotebook, removeBlock, restoreBlock, withBlocks, writeBlock, type Block, type Cells, type Control, type Out } from '../lib/notebook'
import { isOwnNotebook, renameNotebook, titleOf } from '../lib/notebooks'
import type { Ask, Tell } from '../lib/notebook.worker'
import { openFile, syncSoon } from '../lib/sync'
import { newId } from '../pen/ink'
import type { FileRec } from '../lib/types'
import { Rich } from './bits'
import { CodeField } from './CodeField'
import { useLive } from './hooks'
import { modelName } from './Which'
import './notebook.css'
import { Button, Icon, IconButton, Notice, Row } from './kit'

type Run = 'wait' | 'now' | 'good' | 'bad'
/** A cell that waits for Python. */
type Job = { i: string; code: string }
export type Raw = { kind: string; data: any; to: string | null; name?: string; key?: string; width?: number }

/** Puts one message of Python into the list of what a cell shows. What a slider drew goes under that slider. */
export function take(list: Out[], m: Raw): Out[] {
  if (m.to) return list.map(o => (o.kind === 'interact' && o.key === m.to ? { ...o, out: take(o.out, { ...m, to: null }) } : o))
  if (m.kind === 'clear') return []
  if (m.kind === 'stream') return addOut(list, { kind: 'stream', name: m.name ?? 'stdout', text: m.data })
  if (m.kind === 'error') return [...list, { kind: 'error', ...m.data }]
  if (m.kind === 'interact') return [...list, { kind: 'interact', key: m.key!, controls: m.data, out: [] }]
  return [...list, { kind: 'data', data: m.data, width: m.width }]
}

/** Python in the background of this page, for one notebook. It starts with the first cell that is run. */
function usePython(file: FileRec, files: FileRec[] | undefined) {
  const [state, setState] = useState(''), [on, setOn] = useState(false), [outs, setOuts] = useState<Record<string, Out[]>>({}), [runs, setRuns] = useState<Record<string, { n: number; is: Run }>>({})
  const worker = useRef<Worker | null>(null), sent = useRef(new Set<string>()), count = useRef(0), waiting = useRef(new Map<string, Record<string, unknown> | null>())
  const queue = useRef<Job[]>([]), busy = useRef(false), at = useRef(''), life = useRef(0)
  const all = useRef(files); all.current = files
  const asked = useRef(new Map<number, (answer: string) => void>()), asks = useRef(0)

  const halt = useCallback((say = '') => {
    life.current++; worker.current?.terminate(); worker.current = null; sent.current.clear(); waiting.current.clear(); for (const f of asked.current.values()) f('null'); asked.current.clear(); queue.current = []; busy.current = false; count.current = 0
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
      else if ('help' in m) { asked.current.get(m.help)?.(m.answer); asked.current.delete(m.help) }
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
  const run = (jobs: Job[]) => {
    start()
    queue.current.push(...jobs.filter(j => !queue.current.some(q => q.i === j.i)))
    setRuns(r => ({ ...r, ...Object.fromEntries(jobs.filter(j => !(busy.current && at.current === j.i)).map(j => [j.i, { n: r[j.i]?.n ?? 0, is: 'wait' as const }])) }))
    void next()
  }
  /** Asks Python about code that is being written. Without Python, or while it works, there is no answer. */
  const help = useCallback(async <T,>(what: Extract<Ask, { do: 'help' }>['what'], code: string, before: string, at: number): Promise<T | null> => {
    const w = worker.current
    if (!w || busy.current) return null
    const ask = ++asks.current, lines = code.slice(0, at).split('\n')
    // Python counts whole letters, a browser counts the halves of some rare ones.
    const answer = await new Promise<string>(r => { asked.current.set(ask, r); w.postMessage({ do: 'help', ask, what, code, before, line: lines.length, column: [...lines.at(-1)!].length } satisfies Ask) })
    return JSON.parse(answer) as T | null
  }, [])
  return { help, state, on, outs, runs, run, send, halt, clear: () => setOuts({}) }
}

export default function Notebook({ file, text }: { file: FileRec; text: string }) {
  const nb = useMemo(() => readNotebook(text), [text]), own = isOwnNotebook(file), { id, courseId, sha } = file
  const files = useLive(async () => (await db.list('file', courseId)).filter(f => !f.deleted), ['file'], [courseId])
  const saved = useLive(async () => ({ rec: await db.get('notebook', id) }), ['notebook'], [id])
  const [mine, setMine] = useState<Cells>({}), [code, setCode] = useState(true), [open, setOpen] = useState(''), [writing, setWriting] = useState(''), [gone, setGone] = useState<Block | null>(null), [blocked, setBlocked] = useState(false), page = useRef<HTMLDivElement>(null)
  const python = usePython(file, files)
  const late = useRef<Cells>({}), timer = useRef(0), focus = useRef('')
  const keep = useCallback(() => {
    clearTimeout(timer.current)
    const now = late.current
    if (!Object.keys(now).length) return
    late.current = {}
    void db.update('notebook', id, old => ({ id, courseId, sha, cells: joinCells(cellsFor(old, sha), now), at: Date.now() })).then(() => syncSoon())
  }, [id, courseId, sha])
  useEffect(() => { const hide = () => { if (document.hidden) keep() }; document.addEventListener('visibilitychange', hide); return () => { document.removeEventListener('visibilitychange', hide); keep() } }, [keep])
  const cells = useMemo(() => joinCells(cellsFor(saved?.rec, sha), mine), [saved, sha, mine]), blocks = useMemo(() => (nb ? blocksOf(nb, cells) : []), [nb, cells])
  // A new cell is there after it was drawn, and then the person writes in it.
  useEffect(() => { if (!focus.current) return; const el = page.current?.querySelector<HTMLElement>(focus.current); if (el) { focus.current = ''; el.focus() } })
  if (!nb) return <div className="read"><p className="bad">This notebook is damaged and cannot be read.</p><pre>{text.slice(0, 20000)}</pre></div>
  // Until then a change could not tell what it is based on.
  if (!saved) return null
  const change = (now: Cells, wait = 0) => { setMine(m => joinCells(m, now)); late.current = joinCells(late.current, now); clearTimeout(timer.current); if (wait) timer.current = window.setTimeout(keep, wait); else keep() }
  const edit = (b: Block, t: string) => change(writeBlock(cells, b, t), 800)
  const find = (key: string, what: string) => `[data-cell="${CSS.escape(key)}"] ${what}`
  const add = (index: number, kind: 'code' | 'text') => { const key = 'n' + newId(); setOpen(''); if (kind === 'text') setWriting(key); else setCode(true); focus.current = find(key, 'textarea'); change(addBlock(blocks, cells, index, kind, key)) }
  const move = (b: Block, by: 1 | -1) => change(moveBlock(blocks, cells, b.key, by))
  const remove = (b: Block) => { setOpen(''); setWriting(w => (w === b.key ? '' : w)); setGone(b); change(removeBlock(cells, b)) }
  const done = (b: Block) => { keep(); setWriting(''); focus.current = find(b.key, '.nb-more') }
  const codes = blocks.filter(b => b.code && b.text.trim()), heavy = nb.colab || codes.some(b => /^[ \t]*(?:import|from)[ \t]+(?:torch|torchvision|pytorch_lightning|lightning|tensorflow|keras|jax|cvxopt)\b/m.test(b.text)), working = Object.values(python.runs).some(r => r.is === 'now' || r.is === 'wait')
  const run = (list: Block[]) => { keep(); python.run(list.map(b => ({ i: b.key, code: b.text }))) }
  const above = (i: number) => blocks.slice(0, i).filter(b => codes.includes(b))
  const onward = (b: Block, i: number) => { run([b]); const next = blocks.slice(i + 1).find(x => x.code); if (next) page.current?.querySelector<HTMLElement>(find(next.key, 'textarea'))?.focus() }
  /** What stands above a cell and was not run yet. Suggestions read it as text. */
  const before = (i: number) => above(i).filter(b => python.runs[b.key]?.is !== 'good').map(b => b.text).join('\n')
  const save = () => {
    const url = URL.createObjectURL(new Blob([withBlocks(text, blocks)], { type: file.mime })), a = document.createElement('a'); a.href = url; a.download = file.name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000)
  }
  const toColab = () => {
    keep(); setBlocked(false)
    if (direct) void openInColab(file.name, withBlocks(text, blocks)).then(ok => setBlocked(!ok), () => setBlocked(true))
    else { save(); window.open(COLAB, '_blank', 'noreferrer') }
  }
  const colab = <Button title={direct ? 'Saves a copy in your Google Drive and opens it in Colab' : 'Saves the file and opens Colab, where you upload it'} onClick={toColab}>Open in Colab</Button>
  const plus = (index: number, where = '') => <><Button aria-label={`Add text${where}`} onClick={() => add(index, 'text')}><Icon name="plus" size={16} />Text</Button>{nb.python && <Button aria-label={`Add code${where}`} onClick={() => add(index, 'code')}><Icon name="plus" size={16} />Code</Button>}</>
  return <div className="read notebook-page" ref={page}>
    {own && <input key={file.name} className="nb-title" aria-label="Title of the notebook" maxLength={120} defaultValue={titleOf(file)} onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) e.currentTarget.blur() }} onBlur={e => { const t = e.target.value.trim(); if (!t) e.target.value = titleOf(file); else if (t !== titleOf(file)) void renameNotebook(file, t) }} />}
    <div className="nb-bar">{nb.python && codes.length > 0 && (working ? <Button onClick={() => python.halt('Stopped. Variables are gone, so run the cells again from the top.')}><Icon name="pause" size={18} />Stop</Button> : <Button variant="primary" onClick={() => run(codes)}><Icon name="play" size={18} />Run all</Button>)}
      {python.on && !working && <Button onClick={() => { python.halt(); python.clear() }}>Restart</Button>}
      <Button aria-pressed={!code} onClick={() => setCode(!code)}>{code ? 'Hide code' : 'Show code'}</Button><Button onClick={save}>Save file</Button>{nb.python && !heavy && colab}
      <span className="nb-state" role="status">{python.state ? <>{python.state}{/^Loading/.test(python.state) && <i className="nb-dots" aria-hidden />}</> : gone && `${gone.code ? 'Code' : 'Text'} deleted.`}</span>
      {gone && <Button onClick={() => { change(restoreBlock(cells, gone)); focus.current = find(gone.key, '.nb-more'); setGone(null) }}>Undo delete</Button>}</div>
    {blocked && <p className="bad" role="alert">Colab could not be opened. Allow akademiq to open new windows, or use “Save file” and upload it in Colab.</p>}
    {nb.python && heavy && <Notice as="p"><span>This notebook uses packages that do not run in the browser, such as PyTorch or cvxopt. You can read and change it here, and run it in Google Colab. {direct ? 'A copy is saved in your Google Drive and opens there.' : `The button saves “${file.name}” and opens Colab: choose “Upload” there and pick that file.`}</span>{colab}</Notice>}
    {nb.python ? !python.on && !python.state && <p className="fine">The code runs in this page. The first time, Python and its packages are loaded: about 10 to 50 MB, which then stay on this device. Once it runs, suggestions while you write know your variables.</p> : <p className="fine">Only notebooks in Python can be run here.</p>}
    {nb.model && <p className="fine">Written by AI ({modelName(nb.model)}). It can contain mistakes.</p>}
    <div className="notebook">{blocks.map((b, i) => {
      const r = python.runs[b.key], list = python.outs[b.key] ?? (b.changed ? [] : b.outputs), what = b.code ? 'code' : 'text'
      const more = <IconButton className="nb-more" label={`More for this ${what}`} icon="more" size={18} aria-expanded={open === b.key} onClick={() => setOpen(open === b.key ? '' : b.key)} />
      const acts = open === b.key && <div className="nb-acts">
        {!b.code && writing !== b.key && <Button onClick={() => { setOpen(''); setWriting(b.key) }}><Icon name="pen" size={16} />Edit text</Button>}
        {b.code && nb.python && above(i).length > 0 && <Button disabled={working} onClick={() => { setOpen(''); run(above(i)) }}><Icon name="up" size={16} />Run all above</Button>}
        {b.code && nb.python && <Button disabled={working} onClick={() => { setOpen(''); run(codes.filter(c => blocks.indexOf(c) >= i)) }}><Icon name="down" size={16} />Run this and below</Button>}
        <Button disabled={i === 0} onClick={() => move(b, -1)}><Icon name="up" size={16} />Move up</Button><Button disabled={i === blocks.length - 1} onClick={() => move(b, 1)}><Icon name="down" size={16} />Move down</Button>
        {plus(i + 1, ' below')}<Button variant="danger" disabled={r?.is === 'now' || r?.is === 'wait'} onClick={() => remove(b)}>Delete</Button></div>
      return <section key={b.key} className={'nb-cell' + (b.code && r ? ' is-' + r.is : '')} data-cell={b.key}>
        {!b.code ? (writing === b.key
          ? <TextField value={b.text} onChange={t => edit(b, t)} onDone={() => done(b)} more={more} />
          : <div className="nb-prose" onDoubleClick={e => { if (!(e.target as Element).closest('a,button')) setWriting(b.key) }}>{b.text.trim() ? <Prose text={b.text} pictures={b.pictures} file={file} files={files} /> : <p className="fine">Empty text</p>}<div className="nb-tools"><IconButton className="nb-pen" label="Edit this text" hint="Edit (or click the text twice)" icon="pen" size={18} onClick={() => setWriting(b.key)} />{more}</div></div>)
          : code && <div className="nb-code">{nb.python && <IconButton className="nb-run" label={r?.is === 'now' ? 'Running' : r?.is === 'wait' ? 'Waiting to run' : 'Run this cell'} hint="Run (Shift and Enter)" disabled={r?.is === 'now' || r?.is === 'wait'} onClick={() => run([b])}>{r?.is === 'now' || r?.is === 'wait' ? <i className="nb-dots" /> : <Icon name="play" size={18} />}</IconButton>}
            <CodeField value={b.text} fixed={!nb.python} live={python.on} words={() => codes.map(c => c.text)} help={(what, t, at) => python.help(what, t, what === 'mistake' ? '' : before(i), at)} onChange={t => edit(b, t)} onRun={() => run([b])} onNext={() => onward(b, i)} />
            {more}</div>}
        {(code || !b.code) && acts}
        {(code || !b.code) && !own && b.original !== null && b.changed && <Button variant="text" className="nb-back" onClick={() => edit(b, b.original!)}>Back to the original {what}</Button>}
        {b.code && <Outs list={list} onMove={python.send} />}
        {i < blocks.length - 1 && <div className="nb-between">{plus(i + 1, ' here')}</div>}</section>
    })}
      {!blocks.length && <p className="fine">This notebook is empty.</p>}
      <div className="nb-plus">{plus(blocks.length, ' at the end')}</div></div></div>
}

/** Writing in a text cell. Everything is kept while it is written, so there is nothing to cancel. */
function TextField({ value, onChange, onDone, more }: { value: string; onChange: (t: string) => void; onDone: () => void; more: ReactNode }) {
  return <div className="nb-write"><textarea autoFocus aria-label="Text" rows={3} value={value} placeholder="Write here" onChange={e => onChange(e.target.value)} onKeyDown={e => { if (!e.nativeEvent.isComposing && (e.key === 'Escape' || (e.key === 'Enter' && (e.shiftKey || e.ctrlKey || e.metaKey)))) { e.preventDefault(); e.stopPropagation(); onDone() } }} />
    <Row><Button variant="primary" onClick={onDone}>Done</Button><span className="fine">Markdown, and formulas between $ signs</span><span className="grow" />{more}</Row></div>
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
export function Outs({ list, onMove }: { list: Out[]; onMove: (key: string, v: Record<string, unknown>) => void }) {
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
