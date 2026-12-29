import { useCallback, useEffect, useContext, useLayoutEffect, useRef, useState, type ReactNode, useSyncExternalStore } from 'react'
import { localState, onLocal, route, type By } from '../lib/local'
import { Which } from './Which'
import * as db from '../lib/db'
import { backend } from '../lib/backend'
import { aiError } from '../lib/check'
import { drawTerm, explain, forget, knownTerm, locate, MOST, wholeWords, type Picked, type Where } from '../lib/terms'
import { forgetSimpler, knownSimpler, PASSAGE, simplify } from '../lib/simpler'
import type { TermRec } from '../lib/types'
import { openChat } from '../lib/chat'
import { Citing, Rich } from './bits'
import { useLive } from './hooks'
import { Content } from './Reader'
import { AkaMark } from './AkaMark'
import { PASTE } from '../lib/paste'
import { ChatbotSwitch, useChatbot } from './PasteAsk'
import { Rework } from './Rework'
import { WebSearch } from './WebSearch'
import { seen } from '../lib/passage'
import type { Target } from '../lib/rework'
import { BLOCK } from '../lib/visuals'
import type { Kind } from '../lib/drawing'
import { Button, DIALOG, Icon, IconButton, Row } from './kit'
import { Resizable } from './Resizable'

type Box = { left: number; right: number; top: number; bottom: number }
type Open = { id: string; term: string } | { busy: true; term: string } | { error: string; term: string; /** What was asked, to try it again. */ was: Picked; /** The device failed: the cloud can still do it. */ retry?: Picked; simpler?: boolean } | { ask: Picked; term: string; simpler?: boolean }

/** Wraps some characters of rendered text. A formula is one unit and is wrapped as a whole. */
function mark(root: HTMLElement, start: number, length: number, id: string) {
  const texts = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), hits: { node: Text; a: number; b: number }[] = [], formulas = new Set<Element>()
  let at = 0
  for (let n = texts.nextNode() as Text | null; n; n = texts.nextNode() as Text | null) {
    const a = Math.max(0, start - at), b = Math.min(n.data.length, start + length - at)
    at += n.data.length
    if (a >= b) continue
    const f = n.parentElement?.closest('[data-tex]')
    if (f) formulas.add(f); else if (n.data.slice(a, b).trim()) hits.push({ node: n, a, b })
  }
  const wrap = () => { const s = document.createElement('span'); s.className = 'term'; s.dataset.term = id; return s }
  for (const h of hits) { const mid = h.a ? h.node.splitText(h.a) : h.node; if (h.b - h.a < mid.data.length) mid.splitText(h.b - h.a); const s = wrap(); mid.replaceWith(s); s.append(mid) }
  for (const f of formulas) { const s = wrap(); f.replaceWith(s); s.append(f) }
  // One stop for the keyboard, however many pieces there are.
  const first = root.querySelector<HTMLElement>(`[data-term="${id}"]`)
  if (first) { first.tabIndex = 0; first.setAttribute('role', 'button'); first.setAttribute('aria-haspopup', 'dialog') }
}
const roots = (el: HTMLElement) => [...el.querySelectorAll<HTMLElement>('[data-rich]')]
const texOf = (r: Range) => { const box = document.createElement('div'); box.append(r.cloneContents()); box.querySelectorAll<HTMLElement>('[data-tex]').forEach(f => f.replaceWith(`$${f.dataset.tex}$`)); return (box.textContent ?? '').replace(/\s+/g, ' ').trim() }
const boxOf = (r: Range | Element): Box => { const list = [...r.getClientRects()].filter(x => x.width > 0), b = r.getBoundingClientRect(), l = list[list.length - 1] ?? b; return { left: l.left, right: l.right, top: b.top, bottom: b.bottom } }

/**
 * Lets the person select a term in this text and have it explained. Explained terms stay underlined and
 * open their explanation again. `place` names the text, so that every term finds its way back. With `edit`, a
 * selected passage can also be written anew by the AI.
 */
export function Explain({ place, where, edit, children }: { place: string; where: Where; /** The saved text that is shown here, if its passages can be changed. Not while the AI is still writing it: the next step would undo the change. */ edit?: Target; children: ReactNode }) {
  const el = useRef<HTMLDivElement>(null), card = useRef<HTMLElement>(null)
  const [pick, setPick] = useState<{ p: Picked; box: Box; before: number } | null>(null), [fixing, setFixing] = useState<{ target: Target; selected: string; before: number; box: Box } | null>(null), [web, setWeb] = useState<{ query: string; lang?: string; box: Box } | null>(null), [open, setOpen] = useState<Open | null>(null), [box, setBox] = useState<Box | null>(null)
  const terms = useLive(async () => (await db.list('term', where.courseId)).filter(t => t.place.startsWith(place + '#')), ['term'], [place, where.courseId])
  const shown = open && 'id' in open ? terms?.find(t => t.id === open.id) : undefined

  // The text is drawn anew when its pages become links, and then the terms have to be marked again.
  useContext(Citing)
  // Only touches the text when something is missing or too much, because it would end a running selection.
  useLayoutEffect(() => {
    if (!el.current || !terms) return
    // A visual or tip that came in later moves the paragraphs, so a term looks in the others as well.
    const all = roots(el.current), texts = all.map(r => r.textContent ?? ''), home = new Map(terms.map(t => { const i = Number(t.place.slice(place.length + 1)); return [t.id, texts[i] !== undefined && locate(texts[i], t) >= 0 ? i : texts.findIndex(x => locate(x, t) >= 0)] }))
    all.forEach((root, i) => {
      const want = terms.filter(t => home.get(t.id) === i).sort((a, b) => b.quote.length - a.quote.length)
      const have = new Set([...root.querySelectorAll<HTMLElement>('[data-term]')].map(x => x.dataset.term))
      if (have.size === want.length && want.every(t => have.has(t.id))) return
      root.querySelectorAll('[data-term]').forEach(x => x.replaceWith(...x.childNodes)); root.normalize()
      for (const t of want) mark(root, locate(root.textContent ?? '', t), t.quote.length, t.id)
    })
  })

  const read = useCallback(() => {
    const s = getSelection(), host = el.current
    if (!s || s.isCollapsed || !s.rangeCount || !host) return null
    const range = s.getRangeAt(0).cloneRange(), list = roots(host), i = list.findIndex(r => r.contains(range.startContainer))
    if (i < 0) return null
    const root = list[i], text = root.textContent ?? ''
    if (!root.contains(range.endContainer)) range.setEnd(root, root.childNodes.length)
    const before = document.createRange(); before.selectNodeContents(root); before.setEnd(range.startContainer, range.startOffset)
    let [start, end] = wholeWords(text, before.toString().length, before.toString().length + range.toString().length)
    if (start >= end) return null
    // The final range: whole words, and formulas never cut in half.
    const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), out = document.createRange()
    let at = 0, begun = false
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
      const a = at, b = at + n.data.length; at = b
      if (b <= start || a >= end) continue
      const f = n.parentElement?.closest('[data-tex]')
      if (!begun) { if (f) out.setStartBefore(f); else out.setStart(n, start - a); begun = true }
      if (f) out.setEndAfter(f); else out.setEnd(n, Math.min(n.data.length, end - a))
    }
    if (!begun) return null
    before.setEnd(out.startContainer, out.startOffset); start = before.toString().length
    const quote = out.toString(); end = start + quote.length
    const term = texOf(out)
    if (!term || !/[\p{L}\p{N}]/u.test(term)) return null
    const near = document.createRange(); near.selectNodeContents(root)
    return { p: { place: `${place}#${i}`, start, quote, term, around: around(texOf(near), term) }, box: boxOf(out), before: seen([...list.slice(0, i).map(r => { const all = document.createRange(); all.selectNodeContents(r); return texOf(all) }), texOf(before)].join('')).length }
  }, [place])

  useEffect(() => {
    let t = 0
    // Slightly later, so that a tap on the button comes before the selection is gone.
    const look = () => { clearTimeout(t); t = window.setTimeout(() => { const r = read(); setPick(r) }, getSelection()?.isCollapsed ? 350 : 220) }
    document.addEventListener('selectionchange', look)
    return () => { clearTimeout(t); document.removeEventListener('selectionchange', look) }
  }, [read])

  const anchor = useCallback(() => { const id = open && 'id' in open ? open.id : ''; const m = id ? el.current?.querySelector(`[data-term="${CSS.escape(id)}"]`) : null; if (m) setBox(boxOf(m)) }, [open])
  useLayoutEffect(anchor, [anchor, terms])
  useEffect(() => {
    if (!open && !pick) return
    const moved = (e: Event) => { if (card.current?.contains(e.target as Node)) return; setPick(null); anchor() }
    // A question in front of the page belongs to the card, for example when the AI on this device got stuck.
    const asked = (e: Event) => !!document.querySelector(DIALOG) || !!(e.target as Element | null)?.closest?.(DIALOG)
    const away = (e: PointerEvent) => { if (!asked(e) && !card.current?.contains(e.target as Node)) setOpen(null) }
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !asked(e)) setOpen(null) }
    addEventListener('scroll', moved, true); addEventListener('resize', moved); if (open) { addEventListener('pointerdown', away); addEventListener('keydown', esc) }
    return () => { removeEventListener('scroll', moved, true); removeEventListener('resize', moved); removeEventListener('pointerdown', away); removeEventListener('keydown', esc) }
  }, [open, pick, anchor])

  const live = useRef(true), bot = useChatbot()
  useEffect(() => { live.current = true; return () => { live.current = false } }, [])
  async function run(p: Picked, again?: TermRec, by?: By, model?: string) {
    // A term that this course already explained needs no AI, so there is nothing to ask.
    const who = by ?? (!again && await knownTerm(where.courseId, p.term, p.place) ? 'cloud' : bot ? 'cloud' : route('explain')), own = bot && (!by || !!again)
    if (who === 'ask') { setOpen({ ask: p, term: p.term }); return }
    const mine: Open = { busy: true, term: p.term }
    setOpen(mine)
    // Closed or moved on in the meantime: the underline is enough then.
    const still = (next: Open) => { if (live.current) setOpen(now => (now === mine ? next : now)) }
    try { const r = await explain(p, where, who, again, own ? PASTE : model); still({ id: r.id, term: r.term }) } catch (e) { still({ error: (e as Error).message === 'signin' ? 'Sign in to have terms explained.' : aiError(e), term: p.term, was: p, ...(who === 'device' && backend.signedIn() ? { retry: p } : {}) }) }
  }
  const asPicked = (t: TermRec): Picked => ({ place: t.place, start: t.start, quote: t.quote, term: t.term, around: t.around })
  async function runSimpl(p: Picked, again?: TermRec, by?: By, model?: string) {
    // A wording that this course already has needs no AI, so there is nothing to ask.
    const who = by ?? (!again && await knownSimpler(where.courseId, p) ? 'cloud' : bot ? 'cloud' : route('simplify')), own = bot && (!by || !!again)
    if (who === 'ask') { setOpen({ ask: p, term: p.term, simpler: true }); return }
    const mine: Open = { busy: true, term: p.term }
    setOpen(mine)
    const still = (next: Open) => { if (live.current) setOpen(now => (now === mine ? next : now)) }
    try { const r = await simplify(p, where, who, again, own ? PASTE : model); still({ id: r.id, term: r.term }) } catch (e) { still({ error: (e as Error).message === 'signin' ? 'Sign in to have passages rewritten.' : aiError(e), term: p.term, was: p, simpler: true, ...(who === 'device' && backend.signedIn() ? { retry: p } : {}) }) }
  }
  // Counts what was opened, so that a card that was resized starts anew at the next term.
  const [turn, setTurn] = useState(0)
  const go = (simpler?: boolean) => {
    if (!pick || pick.p.quote.length > (simpler ? PASSAGE : MOST)) return
    const same = terms?.find(t => t.place === pick.p.place && t.start === pick.p.start && t.quote === pick.p.quote && (simpler ? t.simpler : !t.simpler))
    setBox(pick.box); setTurn(n => n + 1); setPick(null); getSelection()?.removeAllRanges()
    if (same) setOpen({ id: same.id, term: same.term })
    else if (simpler) void runSimpl(pick.p); else void run(pick.p)
  }
  async function search(term: string, at: Box) {
    setPick(null); getSelection()?.removeAllRanges()
    const course = await db.get('course', where.courseId).catch(() => undefined)
    // The signs around a formula would only confuse a search engine.
    if (live.current) setWeb({ query: term.replace(/\$/g, ''), lang: course?.lang, box: at })
  }
  const tap = (t: EventTarget) => { const m = (t as Element).closest?.<HTMLElement>('[data-term]'), r = m && terms?.find(x => x.id === m.dataset.term); if (!m || !r || !getSelection()?.isCollapsed) return false; setBox(boxOf(m)); setTurn(n => n + 1); setOpen({ id: r.id, term: r.term }); return true }

  // Drawing: first what kind, then which AI, then the result inside the explanation.
  const [draw, setDraw] = useState<{ id: string; kind?: Kind; busy?: boolean; error?: string; by?: By } | null>(null)
  const mineDraw = shown && draw?.id === shown.id ? draw : null
  async function sketch(t: TermRec, kind: Kind, by?: By, model?: string) {
    const who = by ?? route('draw')
    if (who === 'ask') { setDraw({ id: t.id, kind }); return }
    setDraw({ id: t.id, kind, busy: true })
    try { await drawTerm(t, where, kind, who, model); if (live.current) setDraw(null) } catch (e) { if (live.current) setDraw({ id: t.id, kind, by: who, error: (e as Error).message === 'nodrawing' ? 'The AI found no correct way to draw this. Try the other kind.' : (e as Error).message === 'signin' ? 'Sign in to have terms drawn.' : aiError(e) }) }
  }
  const drawing = shown && shown.text.search(BLOCK) >= 0, tall = drawing || !!mineDraw
  // The choice of the drawing is below the explanation, so it is brought into sight.
  useEffect(() => { if (mineDraw) card.current?.querySelector('.draw')?.scrollIntoView({ block: 'nearest' }) }, [mineDraw])
  const long = !!pick && pick.p.quote.length > MOST
  return <div className="explain" data-place={place} ref={el} onClick={e => { tap(e.target) }} onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ') && tap(e.target)) e.preventDefault() }}>
    {children}
    {pick && !open && !fixing && !web && <div className="explain-pick" style={under(pick.box, edit ? 490 : 420, 60)}><button className="explain-button" disabled={long} onPointerDown={e => e.preventDefault()} onClick={e => { e.stopPropagation(); go() }}><Icon name="bulb" size={18} />{long ? 'Select less text' : 'Explain'}</button><button className="mid" disabled={pick.p.quote.length > PASSAGE} onPointerDown={e => e.preventDefault()} onClick={e => { e.stopPropagation(); go(true) }}>{pick.p.quote.length > PASSAGE ? 'Select less text' : 'Simpler words'}</button>{edit && pick.p.quote.length <= PASSAGE && <button className="mid" title="Have the AI repair or rewrite only this passage" onPointerDown={e => e.preventDefault()} onClick={e => { e.stopPropagation(); setFixing({ target: edit, selected: pick.p.term, before: pick.before, box: pick.box }); setPick(null); getSelection()?.removeAllRanges() }}>Fix</button>}{!long && <button type="button" className="mid" title="Search the web, without AI" onPointerDown={e => e.preventDefault()} onClick={e => { e.stopPropagation(); void search(pick.p.term, pick.box) }}>Web</button>}{!long && <button className="ask-aka" onPointerDown={e => e.preventDefault()} onClick={e => { e.stopPropagation(); const t = pick.p.term; setPick(null); getSelection()?.removeAllRanges(); openChat(t) }}><AkaMark size={20} />Ask aka</button>}</div>}
    {fixing && <Rework {...fixing} style={beside(fixing.box, 460, 480)} onClose={() => setFixing(null)} />}
    {web && <WebSearch query={web.query} lang={web.lang} style={beside(web.box, 460, 560)} onClose={() => setWeb(null)} />}
    {open && box && <Resizable ref={card} min={{ width: 260, height: 140 }} place={turn} className={'explain-card' + (tall ? ' drawn' : '')} role="dialog" aria-label={`Explanation of ${open.term}`} style={beside(box, tall ? 460 : 360, tall ? 480 : 300)} onClick={e => e.stopPropagation()}>
      <header><b><Rich inline text={open.term.length > 90 ? open.term.slice(0, 88) + '…' : open.term} /></b><IconButton label="Close" icon="close" size={18} onClick={() => setOpen(null)} /></header>
      <div className="explain-text" aria-live="polite">{'busy' in open ? <p><Looking /></p> : 'ask' in open ? <Which device="Works offline. Knows less." onPick={(by, model) => void (open.simpler ? runSimpl(open.ask, undefined, by, model) : run(open.ask, undefined, by, model))} /> : 'error' in open ? <><p className="bad">{open.error}</p><Button onClick={() => void (open.simpler ? runSimpl(open.was) : run(open.was))}>Try again</Button>{open.retry && <Button onClick={() => void (open.simpler ? runSimpl(open.retry!, undefined, 'cloud') : run(open.retry!, undefined, 'cloud'))}>Ask the cloud AI</Button>}</> : shown && <><Content text={shown.text} images={[]} />{!shown.simpler && (mineDraw && <div className="draw">{mineDraw.busy ? <p><Looking what="Drawing it" /></p> : mineDraw.error ? <><p className="bad">{mineDraw.error}</p><Row><Button onClick={() => setDraw({ id: shown.id })}>Try again</Button>{mineDraw.by === 'device' && backend.signedIn() && <Button onClick={() => void sketch(shown, mineDraw.kind!, 'cloud')}>Ask the cloud AI</Button>}</Row></> : mineDraw.kind ? <Which device="Works offline. Often wrong." onPick={(by, model) => void sketch(shown, mineDraw.kind!, by, model)} /> : <Row><Button onClick={() => void sketch(shown, 'plot')}>Plot of a function</Button><Button onClick={() => void sketch(shown, 'diagram')}>Diagram</Button></Row>}</div>)}</>}</div>
      {(shown || 'error' in open) && <ChatbotSwitch />}
      {shown && (shown.simpler ? <footer><Button variant="text" disabled={!bot && !backend.signedIn()} onClick={() => void runSimpl(asPicked(shown), shown, 'cloud')}>{!bot && shown.model.startsWith('device:') ? 'Ask the cloud AI' : 'Say it simpler again'}</Button><Button variant="text" onClick={() => { const t = shown.term; setOpen(null); openChat(t) }}>Ask aka</Button><Button variant="text" onClick={() => { setOpen(null); void forgetSimpler(shown.id) }}>Remove</Button><span className="fine">{shown.model.startsWith('device:') ? 'From an AI on a device, can be wrong' : 'AI can be wrong'}</span></footer> : <footer><Button variant="text" disabled={!bot && !backend.signedIn()} onClick={() => void run(shown, shown, 'cloud')}>{!bot && shown.model.startsWith('device:') ? 'Ask the cloud AI' : 'Explain differently'}</Button><Button variant="text" onClick={() => { const t = shown.term; setOpen(null); openChat(t) }}>Ask aka</Button>{!where.problem && !mineDraw && <Button variant="text" onClick={() => setDraw({ id: shown.id })}>{drawing ? 'Draw it again' : 'Draw it'}</Button>}<Button variant="text" onClick={() => { setOpen(null); void forget(shown.id) }}>Remove</Button><span className="fine">{shown.model.startsWith('device:') ? 'From an AI on a device, can be wrong' : 'AI can be wrong'}</span></footer>)}
    </Resizable>}
  </div>
}

/** Starting the model on this device takes a moment the first time. */
function Looking({ what = 'Looking it up' }: { what?: string }) { const s = useSyncExternalStore(onLocal, localState); return <>{s.state === 'loading' ? 'Starting the AI on this device' : what}</> }
/** The text before and after the term, enough to know what is meant. */
function around(text: string, term: string) { const i = Math.max(0, text.indexOf(term)); return text.slice(Math.max(0, i - 700), i + term.length + 700) }
/** The same for a card, which also never grows beyond the window. */
function beside(b: Box, width: number, height: number): React.CSSProperties {
  const left = Math.max(8, Math.min(innerWidth - width - 8, (b.left + b.right) / 2 - width / 2)), below = innerHeight - b.bottom - 18, above = b.top - 18
  return below >= height || below >= above ? { left, top: b.bottom + 10, maxHeight: Math.min(height, below) } : { left, bottom: innerHeight - b.top + 10, maxHeight: Math.min(height, above) }
}
/** Below the text, or above it where there is no room. Phones get it at the bottom of the screen by CSS. */
function under(b: Box, width: number, height: number): React.CSSProperties {
  const left = Math.max(8, Math.min(innerWidth - width - 8, (b.left + b.right) / 2 - width / 2))
  return innerHeight - b.bottom > height + 16 || b.top < height ? { left, top: Math.min(b.bottom + 10, innerHeight - 120) } : { left, bottom: innerHeight - b.top + 10 }
}
