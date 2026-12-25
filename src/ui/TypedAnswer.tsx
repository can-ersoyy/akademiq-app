import { useDeferredValue, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import katex from 'katex'
import * as db from '../lib/db'
import { insertPreset, MOST_TYPED, nextGap, PRESETS, type Preset } from '../lib/latex'
import { saveTyped, unsaved } from '../lib/typed'
import { Rich } from './bits'
import { useLive } from './hooks'
import { Button, Icon, Segmented } from './kit'
import './typed.css'

const read = (k: string) => { try { return localStorage.getItem(k) } catch { return null } }
const keep = (k: string, v: string) => { try { localStorage.setItem(k, v) } catch { /* private mode */ } }
const MODE = 'akademiq-answer', PREVIEW = 'akademiq-typed-preview', GROUP = 'akademiq-typed-group'

export interface Typed { id: string; /** What is saved. */ text: string; at: number; /** False until it was read. */ loaded: boolean; /** There was ink on the paper when the problem was opened. */ paper: boolean; typing: boolean; /** The person just chose the keyboard. */ chosen: boolean; setTyping: (on: boolean) => void }
/** The typed answer of a problem, and whether pen or keyboard is in use. `ink` is how the pages of its paper begin. */
export function useTyped(id: string, ink: string): Typed {
  const rec = useLive(async () => ({ id, rec: await db.get('typed', id) }), ['typed'], [id])
  const paper = useLive(async () => ({ id, used: (await db.range('ink', ink)).some(i => i.strokes.length) }), [], [id, ink])
  const [pick, setPick] = useState<{ id: string; typing: boolean }>()
  const loaded = rec?.id === id, text = (loaded && rec.rec?.text) || ''
  // Opens with whatever holds the work. With both or neither, the last choice counts. This is decided once for each problem.
  const first = useRef({ id: '', typing: false })
  if (first.current.id !== id && loaded && paper?.id === id) first.current = { id, typing: !!text.trim() !== paper.used ? !paper.used : read(MODE) === 'type' }
  const [setTyping] = useState(() => (on: boolean) => { keep(MODE, on ? 'type' : 'pen'); setPick({ id: now.current, typing: on }) })
  const now = useRef(id); now.current = id
  const chosen = pick?.id === id
  return { id, text, at: (loaded && rec.rec?.at) || 0, loaded, paper: paper?.id === id && paper.used, typing: chosen ? pick.typing : first.current.id === id && first.current.typing, chosen, setTyping }
}

/** Above the paper: pen or keyboard. A dot shows that there is work on the other side too. */
export function WorkHead({ answer: { typing, text, setTyping }, inked, locked }: { answer: Typed; inked: boolean; locked?: boolean }) {
  const dot = <><i className="work-dot" aria-hidden /><span className="unseen">, has work</span></>
  return <div className="work-head" role="group" aria-label="How you answer"><Segmented>
    <Button aria-pressed={!typing} onClick={() => setTyping(false)}><Icon name="pen" size={18} />{locked ? 'Paper' : 'Pen'}{typing && inked && dot}</Button>
    <Button aria-pressed={typing} onClick={() => setTyping(true)}><b className="work-key" aria-hidden>T</b>{locked ? 'Typed' : 'Type'}{!typing && !!text.trim() && dot}</Button></Segmented></div>
}

const drawn = new Map<string, string>()
const draw = (p: Preset) => { const tex = p.show ?? p.tex; let html = drawn.get(tex); if (!html) drawn.set(tex, (html = katex.renderToString(tex, { throwOnError: false, output: 'html' }))); return html }

/** The answer as text with formulas: buttons for LaTeX, the field, and below or next to it how it reads. */
export function TypedAnswer({ answer, courseId, locked, frozen, onWrote }: { answer: Typed; courseId: string; locked?: boolean; /** There is a copy of what was there when the time of the exam was up. */ frozen?: boolean; onWrote?: () => void }) {
  const { id } = answer, field = useRef<HTMLTextAreaElement>(null), last = useRef(0)
  const [text, setText] = useState(answer.text), shown = useDeferredValue(text)
  const [group, setGroup] = useState(() => Math.min(PRESETS.length - 1, Number(read(GROUP)) || 0)), [preview, setPreview] = useState(() => read(PREVIEW) !== 'off'), [full, setFull] = useState(false)
  // Another device or window can change the answer too. What is being typed here is never taken back.
  useEffect(() => { if (answer.loaded && !unsaved(id) && answer.at >= last.current) setText(answer.text) }, [answer.loaded, answer.text, answer.at, id])
  useEffect(() => { if (answer.chosen && !locked) field.current?.focus() }, [])
  if (locked) return <Handed id={id} text={answer.text} frozen={!!frozen} />

  const change = (s: string) => { last.current = Date.now(); setText(s); setFull(s.length >= MOST_TYPED); saveTyped(id, courseId, s); if (s.trim()) onWrote?.() }
  const insert = (p: Preset) => {
    const el = field.current!
    if (el.readOnly) return
    const c = insertPreset(el.value, el.selectionStart, el.selectionEnd, p)
    if (el.value.length - (c.to - c.from) + c.put.length > MOST_TYPED) { setFull(true); return }
    el.focus(); el.setSelectionRange(c.from, c.to)
    // Typed in like this, it can be undone with the keyboard.
    if (!document.execCommand('insertText', false, c.put)) { el.setRangeText(c.put, c.from, c.to, 'end'); change(el.value) }
    el.setSelectionRange(c.start, c.end)
  }
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const el = e.currentTarget
    if (e.key !== 'Tab' || e.shiftKey || e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing || el.selectionStart !== el.selectionEnd) return
    const to = nextGap(el.value, el.selectionStart)
    if (to !== null) { e.preventDefault(); el.setSelectionRange(to, to) }
  }
  return <div className="typed">
    <div className="typed-tools">
      <div className="typed-groups" role="group" aria-label="Kinds of formulas">{PRESETS.map((g, i) => <button key={g.name} aria-pressed={i === group} onMouseDown={e => e.preventDefault()} onClick={() => { setGroup(i); keep(GROUP, String(i)) }}>{g.name}</button>)}
        <button className="typed-eye" aria-pressed={preview} onMouseDown={e => e.preventDefault()} onClick={() => { setPreview(!preview); keep(PREVIEW, preview ? 'off' : 'on') }}>Preview</button></div>
      <div className="typed-presets" role="group" aria-label={`Insert: ${PRESETS[group].name}`}>{PRESETS[group].list.map(p => <button key={p.name} aria-label={p.name} title={p.tex ? `${p.name}: ${p.tex.replace('▮', '')}` : p.name} onMouseDown={e => e.preventDefault()} onClick={() => insert(p)}><span aria-hidden dangerouslySetInnerHTML={{ __html: draw(p) }} /></button>)}</div>
    </div>
    <div className={'typed-fields' + (preview ? '' : ' alone')}>
      <textarea ref={field} aria-label="Your typed answer" placeholder="Type your answer. Formulas go between $ signs, or pick one above. Tab jumps to the next gap." value={text} readOnly={!answer.loaded} maxLength={MOST_TYPED} spellCheck onChange={e => change(e.target.value)} onKeyDown={key} />
      {preview && <div className="typed-view" role="region" aria-label="Preview of your answer" tabIndex={0}>{shown.trim() ? <Rich text={shown} /> : <p className="fine">Your answer appears here as it will read.</p>}</div>}
    </div>
    {full && <p className="typed-full" role="status">This answer is as long as it can get: {MOST_TYPED.toLocaleString()} characters.</p>}
  </div>
}

/** What was typed in an exam that is over. */
function Handed({ id, text, frozen }: { id: string; text: string; frozen: boolean }) {
  const early = useLive(async () => ({ text: frozen ? (await db.get('typed', 't' + id))?.text ?? '' : null }), ['typed'], [id, frozen])
  if (!early) return null
  const more = early.text !== null && early.text.trim() !== text.trim()
  return <div className="typed"><div className="typed-view">
    {more && <><h3>In time</h3>{early.text!.trim() ? <Rich text={early.text!} /> : <p className="fine">Nothing was typed in time.</p>}<h3 className="typed-late">With the extra time</h3></>}
    <Rich text={text} /></div></div>
}
