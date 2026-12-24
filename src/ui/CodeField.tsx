import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { colours, inCode, simple, wordAt, type Mistake, type Signature, type Suggestions } from '../lib/notebook'

export type Help = <T>(what: 'suggest' | 'signature' | 'mistake', code: string, at: number) => Promise<T | null>
const SIGN: Record<string, string> = { function: 'ƒ', class: 'C', module: 'M', keyword: 'K', param: '=' }

/** Where a letter of the coloured text stands on the screen. */
function placeOf(pre: HTMLElement, at: number): DOMRect | null {
  const walk = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT), r = document.createRange()
  let left = at
  for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) {
    if (left < n.length) { r.setStart(n, left); r.setEnd(n, left + 1); return r.getClientRects()[0] ?? null }
    left -= n.length
  }
  return null
}

/** Code that can be changed. The coloured text lies under the field and gives it its size. */
export function CodeField({ value, fixed, live, help, words, onChange, onRun, onNext }: { value: string; fixed: boolean; /** Python runs. */ live: boolean; help: Help; words: () => string[]; onChange: (s: string) => void; onRun: () => void; onNext: () => void }) {
  const pieces = useMemo(() => colours(value), [value]), out = useRef(false), field = useRef<HTMLTextAreaElement>(null), pre = useRef<HTMLPreElement>(null), id = useId()
  const [list, setList] = useState<(Suggestions & { at: number; code: string; pick: number }) | null>(null), [sign, setSign] = useState<(Signature & { spot: number }) | null>(null), [wrong, setWrong] = useState<Mistake | null>(null)
  const turn = useRef(0), timer = useRef(0), typing = useRef(false), ask = useRef(help); ask.current = help
  const close = () => { turn.current++; clearTimeout(timer.current); setList(null); setSign(null) }
  useEffect(() => () => { turn.current++; clearTimeout(timer.current) }, [])

  const look = (now = false) => {
    const el = field.current
    if (!el) return
    const code = el.value, at = el.selectionStart, mine = ++turn.current, still = () => turn.current === mine && field.current?.selectionStart === at && field.current.value === code
    clearTimeout(timer.current)
    if (el.selectionEnd !== at || !inCode(code, at)) { setList(null); setSign(null); return }
    const word = wordAt(code, at), dot = code[at - word.length - 1] === '.' && !/\d\.$/.test(code.slice(0, at)), want = now || word.length > 1 || dot
    if (!want) setList(null)
    timer.current = window.setTimeout(() => {
      const show = (s: Suggestions | null) => { if (still()) setList(s?.items.length && !(s.items.length === 1 && s.items[0].text === word) ? { ...s, at, code, pick: 0 } : null) }
      if (want) {
        const own = () => simple(code, at, words())
        // Python can be slow the first time. Until then the simple suggestions have to do.
        const slow = setTimeout(() => show(own()), 500)
        void help<Suggestions>('suggest', code, at).then(s => { clearTimeout(slow); show(s?.items.length ? s : own()) })
      }
      void help<Signature>('signature', code, at).then(s => { if (still()) setSign(s && { ...s, spot: at }) })
    }, now ? 0 : 120)
  }
  useEffect(() => { if (typing.current) { typing.current = false; look() } })
  // Mistakes are shown once the person pauses, not in the middle of a word.
  useEffect(() => {
    setWrong(null)
    if (!live || fixed || !value.trim()) return
    let on = true
    const t = setTimeout(() => void ask.current<Mistake>('mistake', value, 0).then(m => { if (on) setWrong(m) }), 900)
    return () => { on = false; clearTimeout(t) }
  }, [value, live, fixed])

  const write = (s: string, a: number, b: number) => { const el = field.current!; el.focus(); el.setSelectionRange(a, b); if (!document.execCommand('insertText', false, s)) { el.setRangeText(s, a, b, 'end'); onChange(el.value) } }
  const take = (i: number) => { if (!list || field.current?.value !== list.code) return; const t = list.items[i].text, to = list.at; close(); write(t, to - list.typed, to); typing.current = false }
  const key = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    const { selectionStart: a, selectionEnd: b } = e.currentTarget, put = (s: string) => { e.preventDefault(); write(s, a, b) }
    // Letters that are still being put together belong to the keyboard.
    if (e.nativeEvent.isComposing) return
    if (list && !e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const n = list.items.length, step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
      if (step) { e.preventDefault(); setList({ ...list, pick: (list.pick + step + n) % n }); return }
      // A word that is complete needs no suggestion, so Enter starts a new line.
      const whole = list.items.some(x => x.text === wordAt(value, a)) && list.pick === 0
      if (e.key === 'Tab' || (e.key === 'Enter' && !whole)) { e.preventDefault(); take(list.pick); return }
    }
    if (e.key === 'Escape' && (list || sign)) { e.preventDefault(); e.stopPropagation(); close() }
    else if (e.key === ' ' && e.ctrlKey) { e.preventDefault(); look(true) }
    else if (e.key === 'Enter' && (e.shiftKey || e.ctrlKey || e.metaKey)) { e.preventDefault(); close(); if (e.shiftKey) onNext(); else onRun() }
    else if (e.key === 'Escape') out.current = true
    // After Escape, Tab moves on as everywhere else, so nobody without a mouse is caught in here.
    else if (e.key === 'Tab' && !e.shiftKey && !out.current) put('    ')
    else if (e.key === 'Enter') { const line = value.slice(value.lastIndexOf('\n', a - 1) + 1, a); put('\n' + (/^[ \t]*/.exec(line)?.[0] ?? '') + (/:\s*(#.*)?$/.test(line) ? '    ' : '')) }
    else if (/^(Arrow|Home|End|Page)/.test(e.key)) close()
  }
  return <><div className="nb-edit"><div className="nb-size"><pre ref={pre} aria-hidden={!fixed}>{pieces.map((p, i) => (p.kind ? <span key={i} className={'c-' + p.kind}>{p.text}</span> : p.text))}{'\n'}</pre>
    {!fixed && <textarea ref={field} aria-label="Code" aria-autocomplete="list" aria-controls={list ? id : undefined} aria-activedescendant={list ? `${id}-${list.pick}` : undefined} value={value} wrap="off" spellCheck={false} autoCapitalize="off" autoCorrect="off" autoComplete="off" onFocus={() => { out.current = false }} onBlur={close} onPointerDown={close} onChange={e => { typing.current = true; onChange(e.target.value) }} onKeyDown={key} />}</div>
    {wrong && <p className="nb-wrong" role="status">Line {wrong.line}: {wrong.text}</p>}</div>
    {(list || sign) && <Hints pre={pre} at={list ? list.at - list.typed : sign!.spot} list={list} sign={sign} id={id} onTake={take} onAway={close} />}</>
}

/** The list of suggestions and the hint for a function. It lies above everything, so that no box cuts it off. */
function Hints({ pre, at, list, sign, id, onTake, onAway }: { pre: { current: HTMLElement | null }; at: number; list: (Suggestions & { pick: number }) | null; sign: Signature | null; id: string; onTake: (i: number) => void; onAway: () => void }) {
  const box = useRef<HTMLDivElement>(null), [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; room: number } | null>(null), away = useRef(onAway); away.current = onAway
  useLayoutEffect(() => {
    const r = pre.current && placeOf(pre.current, at)
    if (!r) return
    // The keyboard of a phone covers the lower part of the page.
    const v = visualViewport, top = v?.offsetTop ?? 0, end = top + (v?.height ?? innerHeight), width = Math.min(360, innerWidth - 16), below = end - r.bottom - 10, over = r.top - top - 10
    const left = Math.max(8, Math.min(r.left - 34, innerWidth - width - 8))
    setPos(below >= 190 || below >= over ? { left, top: r.bottom + 4, room: below } : { left, bottom: innerHeight - r.top + 4, room: over })
  }, [at, pre, list, sign])
  // It would stay behind when the page moves. A field that scrolls along with the writing is no reason to close.
  useEffect(() => {
    const gone = (e: Event) => { const t = e.target; if (t instanceof Node && (box.current?.contains(t) || (t instanceof Element && t.closest('.nb-edit')))) return; away.current() }
    addEventListener('scroll', gone, true); addEventListener('resize', gone)
    return () => { removeEventListener('scroll', gone, true); removeEventListener('resize', gone) }
  }, [])
  useEffect(() => { box.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' }) }, [list?.pick])
  return createPortal(<div ref={box} className="nb-hints" style={{ visibility: pos ? 'visible' : 'hidden', left: pos?.left, top: pos?.top, bottom: pos?.bottom, maxHeight: Math.min(300, Math.max(110, pos?.room ?? 0)) }} onMouseDown={e => e.preventDefault()}>
    {sign && <div className="nb-sign"><code>{sign.name}({sign.params.map((p, i) => <span key={i}>{i > 0 && ', '}{i === sign.at ? <b>{p}</b> : p}</span>)})</code>{sign.about && !list && <p>{sign.about}</p>}</div>}
    {list && <ul id={id} role="listbox" aria-label="Suggestions">{list.items.map((x, i) => <li key={x.text} id={`${id}-${i}`} role="option" aria-selected={i === list.pick} onClick={() => onTake(i)}><i aria-hidden>{SIGN[x.kind] ?? 'x'}</i><span><b>{x.text.slice(0, list.typed)}</b>{x.text.slice(list.typed)}</span></li>)}</ul>}</div>, document.body)
}
