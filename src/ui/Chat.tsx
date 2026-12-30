import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { backend } from '../lib/backend'
import { addNote, askTutor, chatsOf, chatState, closeChat, deleteChat, dropQuote, forgetNote, MODES, onChat, openChat, remember, seen, setMode, type Mode } from '../lib/chat'
import * as db from '../lib/db'
import { localState, onLocal, route as routeOf, type By } from '../lib/local'
import { PASTE } from '../lib/paste'
import { canListen, listen, shutUp, speak, speechLang, type Mic as Listener } from '../lib/voice'
import { chooseSpeech, speechChoice, speechReady, speechState, onSpeech, transcribe, turnOnSpeech, SPEECH } from '../lib/speech'
import { record, type Saying } from '../lib/mic'
import { allowed, spotOf, type Spot } from '../lib/tutor'
import type { ChatMessage } from '../lib/types'
import { newId } from '../pen/ink'
import { useLive } from './hooks'
import { useSwipeDown } from './Phone'
import { leftOf } from '../lib/quota'
import { Left, useQuota } from './Quota'
import { Content } from './Reader'
import { Explain } from './Explain'
import { answerLang } from '../lib/translate'
import { howOfPick, modelName, ModelSelect } from './Which'
import { Button, Check, DIALOG, Icon, IconButton } from './kit'
import { Resizable } from './Resizable'
import { AkaMark } from './AkaMark'
import { Rich } from './bits'
import { nudged, readSeat, seatAt, seatStyle, type Seat } from '../lib/seat'
import { openScratch, scratchOf, scratchState, tellSeat } from '../lib/scratch'

const IDEAS: Record<Spot['kind'], string[]> = {
  course: ['What should I do next?', 'Where am I weak in this course?', 'Quiz me on what I have done so far'],
  topic: ['Explain this more simply', 'Give me another example', 'Why does this matter for the exam?', 'Quiz me on this topic'],
  problem: ['How do I start?', 'Is what I wrote right so far?', 'What does the problem ask for?', 'Which topic do I need for this?'],
  file: ['Explain this page', 'What is important here?', 'Summarise this in 3 points'],
  exam: ['Where did I lose the most points?', 'What should I practise now?'],
}
const inBar = (spot: Spot) => ['problem', 'file', 'exam'].includes(spot.kind)
const seatKey = (spot: Spot) => `akademiq-aka-${inBar(spot) ? 'desk' : 'page'}`
/** On the desk it starts on the left, because most hands write on the right. */
const seatOf = (spot: Spot): Seat => { try { const s = readSeat(localStorage.getItem(seatKey(spot)), innerHeight); if (s) return s } catch { /* private mode */ } return { x: inBar(spot) ? 0 : 1, y: 1 } }

/** Opens and closes the chat from the bar of a page with paper. A bubble there would lie on what is written. */
export function AkaButton({ courseId }: { courseId: string }) {
  const s = useSyncExternalStore(onChat, chatState), busy = s.busy.includes(courseId), fresh = s.fresh.includes(courseId)
  return <button className={'aka-button' + (busy ? ' busy' : '') + (fresh ? ' fresh' : '')} aria-expanded={s.open} title="Ask aka" aria-label={`Ask aka, your helper for this course${busy ? '. It is thinking' : fresh ? '. There is an answer' : ''}`} onClick={() => (s.open ? closeChat() : openChat())}><AkaMark size={28} /></button>
}

/** aka, the helper of a course: a bubble that can be moved, and the chat behind it. */
export function Aka({ route }: { route: string }) {
  const at = spotOf(route), courseId = at?.courseId ?? '', spot = at?.spot ?? { kind: 'course' as const }
  const s = useSyncExternalStore(onChat, chatState)
  const ok = useLive(async () => { const c = courseId ? await db.get('course', courseId) : undefined; return !!c && !c.deleted && allowed(spot, spot.kind === 'exam' ? await db.get('attempt', spot.attemptId) : undefined) ? route : '' }, ['course', 'attempt'], [route])
  const [seat, setSeat] = useState(() => seatOf(spot)), [held, setHeld] = useState(false), from = useRef<{ x: number; y: number; /** Where in the bubble it is held. */ dx: number; dy: number; moved: boolean } | null>(null), moved = useRef(false), key = seatKey(spot)
  useEffect(() => setSeat(seatOf(spot)), [key])
  useEffect(() => { if (s.open && courseId) seen(courseId) }, [s.open, courseId])
  // On pages with paper it is a button in the bar. Elsewhere it stays wherever it was put. In the lower half, the page gets room at its end, so that everything can be moved out from under it.
  const bar = inBar(spot), at0 = seatStyle(seat), bubble = !!at && ok === route && !s.open && !bar, low = seat.y >= 0.5
  useEffect(() => { if (!bubble || !low) return; const r = document.documentElement; r.style.setProperty('--aka-room', `calc(100dvh - ${at0.top} + 14px)`); return () => { r.style.removeProperty('--aka-room') } }, [bubble, low, at0.top])
  useEffect(() => { if (at && !bar) tellSeat(seat) }, [seat, !!at, bar])
  // Waits for the answer to this address, so that it never shows up for a moment in an exam.
  if (!at || ok !== route) return null
  const place = (n: Seat) => { setSeat(n); try { localStorage.setItem(key, JSON.stringify(n)) } catch { /* private mode */ } }
  const under = (e: React.PointerEvent, f: { dx: number; dy: number }) => seatAt(e.clientX - f.dx, e.clientY - f.dy, { width: document.documentElement.clientWidth, height: innerHeight })
  const move = (e: React.PointerEvent) => { const f = from.current; if (!f || (!f.moved && Math.hypot(e.clientX - f.x, e.clientY - f.y) < 8)) return; f.moved = true; setHeld(true); setSeat(under(e, f)) }
  const end = (e: React.PointerEvent) => { const f = from.current; from.current = null; setHeld(false); moved.current = !!f?.moved; if (f?.moved) place(under(e, f)) }
  const busy = s.busy.includes(courseId), fresh = s.fresh.includes(courseId), right = seat.x >= 0.5
  if (s.open) return <Panel key={courseId} courseId={courseId} spot={spot} right={right} onSide={bar ? () => place({ ...seat, x: right ? 0 : 1 }) : undefined} />
  if (bar) return null
  const STEPS: Record<string, [number, number]> = { ArrowUp: [0, -0.08], ArrowDown: [0, 0.08], ArrowLeft: [-0.08, 0], ArrowRight: [0.08, 0], Home: [-1, 0], End: [1, 0] }
  return <button className={'aka' + (right ? ' right' : '') + (busy ? ' busy' : '') + (fresh ? ' fresh' : '') + (held ? ' held' : '')} aria-label={`Ask aka, your helper for this course${busy ? '. It is thinking' : fresh ? '. There is an answer' : ''}`} title="Ask aka. Drag to move." style={at0}
    onPointerDown={e => { if (e.button) return; e.currentTarget.setPointerCapture(e.pointerId); const b = e.currentTarget.getBoundingClientRect(); from.current = { x: e.clientX, y: e.clientY, dx: e.clientX - b.left, dy: e.clientY - b.top, moved: false } }} onPointerMove={move} onPointerUp={end} onPointerCancel={() => { from.current = null; setHeld(false); setSeat(seatOf(spot)) }}
    onClick={() => { if (moved.current) moved.current = false; else openChat() }}
    onKeyDown={e => { const d = STEPS[e.key]; if (d) { e.preventDefault(); place(nudged(seat, ...d)) } }}><AkaMark size={42} /></button>
}

function Panel({ courseId, spot, right, onSide }: { courseId: string; spot: Spot; right: boolean; onSide?: () => void }) {
  const s = useSyncExternalStore(onChat, chatState), here = useSyncExternalStore(onLocal, localState), sp = useSyncExternalStore(onSpeech, speechState)
  const d = useLive(async () => ({ chats: await chatsOf(courseId), notes: await db.get('notes', courseId), course: await db.get('course', courseId) }), ['chat', 'notes', 'course'], [courseId])
  const [id, setId] = useState(''), [text, setText] = useState(''), [screen, setScreen] = useState(() => localStorage.getItem('akademiq-aka-screen') !== 'off'), [side, setSide] = useState<'' | 'memory'>('')
  const signedIn = backend.signedIn()
  const [model, setModel] = useState<string>(() => {
    if (routeOf() === 'device' && here.size) return 'device'
    if (signedIn) return ''
    return here.size ? 'device' : PASTE
  })
  const effectiveModel = model === 'device' && !here.size ? (signedIn ? '' : PASTE) : (!signedIn && (!model || (!model.startsWith('own:ollama:') && model !== PASTE && model !== 'device')) ? (here.size ? 'device' : PASTE) : model)
  const how = howOfPick(effectiveModel), who: By = how.by
  const [voice, setVoice] = useState(() => localStorage.getItem('akademiq-aka-voice') === 'on')
  const [listener, setListener] = useState<Listener | null>(null), [hearing, setHearing] = useState(false), [micNote, setMicNote] = useState('')
  const spoken = useRef(new Set<string>()), talking = useRef<Saying | null>(null), [writing, setWriting] = useState(false)
  const mic = useRef<HTMLButtonElement>(null), list = useRef<HTMLDivElement>(null), input = useRef<HTMLTextAreaElement>(null), box = useRef<HTMLElement>(null), swipe = useSwipeDown(closeChat)
  // The newest conversation goes on until a new one is started.
  useEffect(() => { if (d && !id) setId(d.chats[0]?.id ?? newId()) }, [d, id])
  const chat = d?.chats.find(c => c.id === id), messages = chat?.messages ?? [], busy = s.busy.includes(courseId), error = s.error?.courseId === courseId ? s.error.text : '', mode: Mode = d?.notes?.mode ?? 'direct'
  const last = messages[messages.length - 1], open = !busy && last?.role === 'user' ? last.id : '', [stuck, setStuck] = useState('')
  // An answer needs a moment from the database to the screen. Only a question that stays without one can be asked again.
  useEffect(() => { if (!open) return; const t = setTimeout(() => setStuck(open), 900); return () => clearTimeout(t) }, [open])
  useLayoutEffect(() => { const l = list.current; if (l) { const m = l.querySelector('.msg:last-of-type'); if (last?.role === 'ai' && m && !busy) l.scrollTop = (m as HTMLElement).offsetTop - 12; else l.scrollTop = l.scrollHeight } }, [id, last?.id, busy, error, side])
  useEffect(() => { if (matchMedia('(pointer:fine)').matches || s.quote) input.current?.focus() }, [s.quote])
  // Escape closes only what is in front. A dialog is already gone when the key arrives here, so this looks for it before.
  useEffect(() => {
    let covered = false
    const look = () => { covered = !!document.querySelector(DIALOG) }, esc = (e: KeyboardEvent) => { if (e.key === 'Escape' && !covered) closeChat() }
    addEventListener('keydown', look, true); addEventListener('keydown', esc)
    return () => { removeEventListener('keydown', look, true); removeEventListener('keydown', esc) }
  }, [])
  // Closing gives the keyboard back to the button that opened it.
  useEffect(() => () => { setTimeout(() => { if (document.activeElement === document.body) document.querySelector<HTMLElement>('.aka-button,.aka')?.focus({ preventScroll: true }) }) }, [])
  // The keyboard of a phone covers what is at the bottom, so the chat stays above it.
  useEffect(() => { const v = visualViewport; if (!v) return; const fit = () => { box.current?.style.setProperty('--keys', `${Math.max(0, innerHeight - v.height - v.offsetTop)}px`) }; fit(); v.addEventListener('resize', fit); v.addEventListener('scroll', fit); return () => { v.removeEventListener('resize', fit); v.removeEventListener('scroll', fit) } }, [])
  const ask = (t: string) => { if (busy || !id || !t.trim()) return; setText(''); setMicNote(''); void askTutor({ courseId, chatId: id, text: t.trim(), quote: s.quote, spot, screen, by: how.by, model: how.model }) }
  // Speaking and hearing. What the browser hears stays there; what Whisper hears never leaves the device at all.
  const lang = speechLang(answerLang(d?.course)), onDevice = speechChoice() === 'device'
  const stopHearing = () => { listener?.stop(); talking.current?.cancel(); talking.current = null; setListener(null); setHearing(false) }
  useEffect(() => () => { stopHearing(); shutUp() }, [])
  const talk = async () => {
    setMicNote('')
    if (talking.current) {
      // The second tap: what was said until now is written down and asked.
      const r = talking.current; talking.current = null
      setHearing(false); setWriting(true)
      try {
        const said = await transcribe(await r.stop(), answerLang(d?.course))
        if (said.trim()) ask(said.trim()); else setMicNote('Nothing understood.')
      } catch { setMicNote('Hearing on the device did not work. Try again, or use the browser to listen.') }
      setWriting(false)
      return
    }
    if (hearing) { stopHearing(); return }
    if (onDevice && sp.size) {
      try { talking.current = await record(); setHearing(true); setTimeout(() => { if (talking.current) mic.current?.click() }, 60_000) } catch (e) { setMicNote((e as Error).name === 'NotAllowedError' ? 'The browser does not let aka hear. Allow the microphone for this site.' : 'No microphone was found.') }
      return
    }
    if (!canListen()) { setMicNote('This browser cannot hear by itself. Whisper tiny can be turned on in the settings.'); return }
    const m = listen(lang, said => { stopHearing(); ask(said) }, why => { setListener(null); setHearing(false); if (why === 'denied') setMicNote('The browser does not let aka hear. Allow the microphone for this site.'); else if (why === 'quiet') setMicNote('Nothing heard.'); else if (why === 'no') setMicNote('Listening does not work here.') })
    if (m) { setListener(m); setHearing(true) }
  }
  // Reads an answer out loud, once each.
  useEffect(() => {
    if (!voice || !last || last.role !== 'ai' || spoken.current.has(last.id)) return
    spoken.current.add(last.id); speak(last.text, lang)
  }, [voice, last?.id])
  useEffect(() => { if (!voice) shutUp() }, [voice])
  // The requests of the day are used up. They come back at midnight, UTC. The AI on this device, own keys/Ollama, and copy-paste are not counted.
  const q = useQuota(), today = new Date().toISOString().slice(0, 10), freeOrOwn = who === 'device' || how.model === PASTE || !!how.model?.startsWith('own:')
  const out = !freeOrOwn && ((s.error?.courseId === courseId && (s.error.until ?? 0) > Date.now()) || (!!q && q.day === today && leftOf(q.checks) === 0))
  // An answer needs a moment from the database to the screen. Only a question that stays without one can be asked again.
  useEffect(() => { if (!open) return; const t = setTimeout(() => setStuck(open), 900); return () => clearTimeout(t) }, [open])
  const can = signedIn || who === 'device' || how.model === PASTE || !!how.model?.startsWith('own:ollama:'), phone = innerWidth <= 600
  return <Resizable as="aside" ref={box} min={{ width: 320, height: 420 }} place={right} handle=".aka-panel > header" remember="akademiq-aka-size" className={'aka-panel ' + (right ? 'right' : 'left')} role="dialog" aria-label="aka, your helper for this course" onClick={e => { if (phone && (e.target as Element).closest('a[href^="#/"]')) closeChat() }}>
    <header {...(phone ? swipe : { title: 'Drag to move' })}><b className="aka-name"><AkaMark size={30} />aka</b><span className="fine">{side ? 'Memory and earlier chats' : 'Helper for this course'}</span><span className="grow" />
      {!side && messages.length > 0 && <IconButton label="New chat" icon="plus" disabled={busy} onClick={() => { setId(newId()); input.current?.focus() }} />}
      {!!scratchOf(location.hash.slice(1)) && <IconButton label="Scratchpad" icon="pen" onClick={() => { if (phone) closeChat(); openScratch(phone || !scratchState().open) }} />}
      {onSide && !phone && <IconButton label={`Move to the ${right ? 'left' : 'right'}`} icon={right ? 'back' : 'next'} onClick={onSide} />}
      <IconButton label="Memory and earlier chats" icon="more" aria-pressed={!!side} onClick={() => setSide(side ? '' : 'memory')} /><IconButton label="Close" icon="close" onClick={closeChat} /></header>
    {side ? <Memory courseId={courseId} notes={d?.notes} chats={d?.chats ?? []} onOpen={c => { setId(c); setSide('') }} onGone={c => { if (c === id) setId('') }} /> : <>
      <div className="aka-list" ref={list} aria-live="polite">
        {!messages.length && <div className="aka-start"><p>Ask me anything about this course. I know its topics and problems, how far you are, and {screen ? 'what is on your screen.' : 'nothing about your screen, because that is off.'}</p><div className="aka-ideas">{IDEAS[spot.kind].map(t => <Button key={t} disabled={!can || busy} onClick={() => ask(t)}>{t}</Button>)}</div></div>}
        {messages.map((m, i) => <Message key={m.id} m={m} courseId={courseId} chatId={id} index={i} />)}
        {busy && <p className="aka-wait" role="status">{here.state === 'loading' && who === 'device' ? 'Starting the AI on this device' : 'aka is thinking'}<i /><i /><i /></p>}
        {error && <p className="bad" role="alert">{error}</p>}
        {open && !out && (error || stuck === open) && <Button onClick={() => void askTutor({ courseId, chatId: id, spot, screen, by: how.by, model: how.model })}>Try again</Button>}
      </div>
      <footer>
        <div className="aka-modes" role="radiogroup" aria-label="How aka helps">{(Object.keys(MODES) as Mode[]).map(m => <Button key={m} role="radio" aria-checked={mode === m} title={MODES[m].about} onClick={() => void setMode(courseId, m)}>{MODES[m].name}</Button>)}</div>
        {mode !== 'direct' && <p className="fine">{MODES[mode].about}</p>}
        {can && messages.length > 0 && !busy && !out && !s.quote && !text && <div className="aka-more" role="group" aria-label="Questions you could ask">{IDEAS[spot.kind].slice(0, 3).map(t => <Button key={t} onClick={() => ask(t)}>{t}</Button>)}</div>}
        {s.quote && <div className="aka-quote"><div tabIndex={0} role="group" aria-label="The text that the question is about"><Rich inline text={s.quote} /></div><IconButton label="Remove the quoted text" icon="close" size={16} onClick={dropQuote} /></div>}
        {can ? <form onSubmit={e => { e.preventDefault(); ask(text) }}><textarea ref={input} rows={1} maxLength={4000} aria-label="Your question" placeholder={s.quote ? 'What about it?' : 'Ask aka'} value={text} onChange={e => setText(e.target.value)} onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !phone) { e.preventDefault(); ask(text) } }} />
          {canListen() || sp.size ? <button ref={mic} type="button" className={'icon' + (hearing ? ' on' : '')} aria-label={hearing ? 'Stop listening' : 'Say the question'} aria-pressed={hearing} title={onDevice && sp.size ? 'Heard by Whisper on this device' : 'Heard by the browser'} disabled={busy || writing} onClick={() => void talk()}><Icon name="mic" size={18} /></button> : null}
          <button className="main icon" aria-label="Send" disabled={busy || !text.trim()}><Icon name="up" /></button></form> : <p>Sign in to talk to aka.</p>}
        {hearing && <p className="fine" role="status">{onDevice && sp.size ? 'Listening on this device. Tap the microphone again when you are done.' : 'Listening …'}</p>}
        {writing && <p className="fine" role="status">Writing down what you said</p>}
        {micNote && <p className="bad" role="alert">{micNote}</p>}
        {onDevice && sp.state === 'loading' && <p className="fine" role="status">Getting Whisper tiny: {sp.of ? `${sp.got} of ${sp.of} MB` : Math.round(sp.progress * 100) + ' %'}. Keep this page open.</p>}
        <div className="aka-set"><button className="aka-eye" aria-pressed={screen} title={screen ? 'aka sees the text, page and handwriting on your screen when you ask' : 'aka does not see your screen'} onClick={() => { setScreen(!screen); try { localStorage.setItem('akademiq-aka-screen', screen ? 'off' : 'on') } catch { /* private mode */ } }}><Icon name={screen ? 'eye' : 'eyeoff'} size={18} />{screen ? 'Sees your screen' : 'Screen is off'}</button>
          <ModelSelect value={effectiveModel} onChange={setModel} kind="checks" showNote={false} />
          {(canListen() || sp.size) && <select aria-label="Where the voice comes from" value={speechChoice()} onChange={e => { const c = e.target.value as 'browser' | 'device'; chooseSpeech(c); if (c === 'device' && !speechReady()) void turnOnSpeech() }}><option value="browser">Voice: browser</option><option value="device">{sp.size ? 'Voice: on this device (Whisper)' : `Voice: this device (${SPEECH.tiny.mb} MB)`}</option></select>}
          <button className="aka-eye" aria-pressed={voice} title={voice ? 'aka reads the answers out loud' : 'aka stays silent'} onClick={() => setVoice(!voice)}><Icon name={voice ? 'sound' : 'soundoff'} size={18} />{voice ? 'Reads out loud' : 'Silent'}</button>
          <span className="fine">{who === 'device' ? 'Knows less, cannot see images' : how.model === PASTE ? 'Copy and paste' : how.model?.startsWith('own:') ? 'Your own model' : <Left />}</span></div>
      </footer></>}
  </Resizable>
}
function Message({ m, courseId, chatId, index }: { m: ChatMessage; courseId: string; chatId: string; index: number }) {
  if (m.role === 'user') return <div className="msg mine">{m.quote && <blockquote><Rich inline text={m.quote} /></blockquote>}<p>{m.text}</p></div>
  return <div className="msg"><Explain place={`chat/${chatId}/${index}`} where={{ courseId, title: 'Chat' }} edit={{ kind: 'chat', id: chatId, msg: index, courseId, title: 'Chat' }}><Content text={m.text} images={[]} /></Explain><p className="fine">{!!m.saw?.length && <><Rich inline cites text={`Looked at: ${m.saw.join(', ')}.`} /> </>}Can be wrong. {modelName(m.model ?? '')}</p></div>
}
type Notes = Awaited<ReturnType<typeof db.get<'notes'>>>
function Memory({ courseId, notes, chats, onOpen, onGone }: { courseId: string; notes: Notes; chats: Awaited<ReturnType<typeof chatsOf>>; onOpen: (id: string) => void; onGone: (id: string) => void }) {
  const [text, setText] = useState(''), [sure, setSure] = useState(''), on = !notes?.off
  return <div className="aka-list aka-memory">
    <section><h3>What aka remembers</h3><Check checked={on} onChange={e => { if (e.target.checked || !notes?.notes.length || confirm('Turn it off and delete what aka remembers about you in this course?')) void remember(courseId, e.target.checked) }}><span>Remember how I learn in this course</span></Check>
      {on && <>{notes?.notes.length ? <ul>{notes.notes.map(n => <li key={n.id}><span>{n.text}</span><IconButton label={`Forget: ${n.text}`} icon="close" size={16} onClick={() => void forgetNote(courseId, n.id)} /></li>)}</ul> : <p className="fine">Nothing yet. aka notes only what helps with this course, for example what you find hard or when your exam is.</p>}
        <form onSubmit={e => { e.preventDefault(); if (text.trim()) { void addNote(courseId, text); setText('') } }}><input aria-label="Tell aka something to remember" placeholder="My exam is on 12 February" maxLength={220} value={text} onChange={e => setText(e.target.value)} /><Button disabled={!text.trim()}>Add</Button></form></>}</section>
    <section><h3>Earlier chats</h3>{chats.length ? <ul>{chats.map(c => <li key={c.id}><Button variant="text" onClick={() => onOpen(c.id)}>{c.messages[0].text.slice(0, 70)}<small>{new Date(c.at).toLocaleDateString([], { day: 'numeric', month: 'short' })}</small></Button>{sure === c.id ? <Button variant="danger" onClick={() => { onGone(c.id); void deleteChat(c) }}>Delete</Button> : <IconButton label="Delete this chat" icon="close" size={16} onClick={() => setSure(c.id)} />}</li>)}</ul> : <p className="fine">None yet.</p>}</section>
    <p className="fine">In the app, only you can open your chats and this memory. When you ask something, your question, the memory, fitting parts of the course, your progress and, if it is on, your screen go to the AI provider. Free providers may use what they receive to improve their products.</p>
  </div>
}
