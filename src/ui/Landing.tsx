import { AkaMark } from './AkaMark'
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { outline } from '../pen/ink'
import type { Stroke } from '../lib/types'
import { Rich, ScoreStrip } from './bits'
import '../landing.css'
import { Content } from './Reader'
import { Looks, ThemeButton } from './Theme'
import { Button, ButtonLink, Row } from './kit'

/*
 * The page for people who do not know akademiq yet. One exercise goes all the way through it: from a pile of files to a
 * solution with a red pen on it. The scenes move with the scrolling, so everybody sets the pace.
 */
const still = () => matchMedia('(prefers-reduced-motion:reduce)').matches

/** Writes into --p how far a tall section has been scrolled through, from 0 to 1. Its content stays on the screen meanwhile. */
function Pinned({ className, label, children }: { className: string; label: string; children: ReactNode }) {
  const ref = useRef<HTMLElement>(null)
  useEffect(() => {
    const el = ref.current!
    if (still()) { el.style.setProperty('--p', '1'); return }
    let frame = 0
    const run = () => { frame = 0; const r = el.getBoundingClientRect(), way = r.height - innerHeight; el.style.setProperty('--p', String(way > 0 ? Math.min(1, Math.max(0, -r.top / way)).toFixed(4) : 1)) }
    const ask = () => { frame ||= requestAnimationFrame(run) }
    run(); addEventListener('scroll', ask, { passive: true }); addEventListener('resize', ask)
    return () => { cancelAnimationFrame(frame); removeEventListener('scroll', ask); removeEventListener('resize', ask) }
  }, [])
  return <section ref={ref} className={`lp-pin ${className}`} aria-label={label}><div className="lp-stay">{children}</div></section>
}
/** From when, and how fast, something in a pinned scene happens. */
const from = (s: number, k: number, more: object = {}) => ({ '--s': s, '--k': k, ...more }) as CSSProperties

/** The opening page is paper: a mouse or a pen can write on it. Fingers scroll. Nothing of it is kept. */
function usePaper() {
  const cv = useRef<HTMLCanvasElement>(null), [wrote, setWrote] = useState(false)
  useEffect(() => {
    const c = cv.current!, host = c.parentElement!, g = c.getContext('2d')!, strokes: Stroke[] = []
    let now: Stroke | null = null, id = -1
    const paint = () => { const d = Math.min(2, devicePixelRatio); g.setTransform(d, 0, 0, d, 0, 0); g.clearRect(0, 0, c.width, c.height); g.fillStyle = getComputedStyle(host).getPropertyValue('--blue'); for (const s of now ? [...strokes, now] : strokes) g.fill(outline(s, true)) }
    const size = () => { const r = host.getBoundingClientRect(), d = Math.min(2, devicePixelRatio); c.width = r.width * d; c.height = r.height * d; paint() }
    const at = (e: PointerEvent) => { const r = c.getBoundingClientRect(); return [(e.clientX - r.left) * 10, (e.clientY - r.top) * 10, 50] }
    const down = (e: PointerEvent) => { if (e.pointerType === 'touch' || e.button || (e.target as Element).closest('a,button')) return; e.preventDefault(); id = e.pointerId; now = { id: '', t: 'pen', c: '', w: 5, p: at(e) }; host.setPointerCapture(id) }
    const move = (e: PointerEvent) => { if (!now || e.pointerId !== id) return; for (const x of e.getCoalescedEvents?.() ?? [e]) now.p.push(...at(x)); paint() }
    const up = (e: PointerEvent) => { if (!now || e.pointerId !== id) return; if (now.p.length > 9) { strokes.push(now); setWrote(true) } now = null; paint() }
    size(); const ro = new ResizeObserver(size); ro.observe(host); const look = new MutationObserver(paint); look.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    host.addEventListener('pointerdown', down); host.addEventListener('pointermove', move); host.addEventListener('pointerup', up); host.addEventListener('pointercancel', up)
    return () => { ro.disconnect(); look.disconnect(); host.removeEventListener('pointerdown', down); host.removeEventListener('pointermove', move); host.removeEventListener('pointerup', up); host.removeEventListener('pointercancel', up) }
  }, [])
  return { cv, wrote }
}

// The pile of files: where a sheet lies at first, and its place in the course. In hundredths of the stage.
const FILES: { raw: string; name: string; x: number; y: number; r: number; col: number; row: number; back?: boolean }[] = [
  { raw: 'VL02_linreg_v3.pdf', name: 'Linear regression', x: 4, y: 8, r: -9, col: 0, row: 0 }, { raw: 'lecture-03-OPTIM.pdf', name: 'Convex optimization', x: 58, y: 2, r: 7, col: 0, row: 1 }, { raw: 'L04 kernels (1).pdf', name: 'Kernels', x: 27, y: 58, r: 12, col: 0, row: 2 },
  { raw: 'ex06_sol_FINAL.pdf', name: 'Solution', x: 70, y: 55, r: -14, col: 1, row: 1, back: true }, { raw: 'Exercise 5.pdf', name: 'Exercise 5', x: 37, y: 22, r: -4, col: 1, row: 0 }, { raw: 'ex06.pdf', name: 'Exercise 6', x: 13, y: 38, r: 6, col: 1, row: 1 }, { raw: 'sheet7 new.pdf', name: 'Exercise 7', x: 72, y: 28, r: 11, col: 1, row: 2 },
  { raw: 'Klausur_SS25.pdf', name: 'Exam summer 25', x: 48, y: 42, r: -11, col: 2, row: 0 }, { raw: 'ws2425 exam scan.pdf', name: 'Exam winter 24', x: 0, y: 70, r: -5, col: 2, row: 1 },
]
const LESSON = `A function is **convex** if the line between any two of its points never runs below its graph. Two convex functions, one after the other, are not always convex again.

\`\`\`plot
{"title":"f and g are convex. g after f is not","x":[-2,2],"y":[-4,4],"xlabel":"x","ylabel":"","curves":[{"name":"f(x) = x²","f":"x^2"},{"name":"g(x) = −x","f":"-x"},{"name":"g(f(x))","f":"-x^2"}]}
\`\`\`

\`\`\`tip
**To disprove, one example is enough.** Try the simplest functions first.
\`\`\``
const TASK: Record<string, [string, string]> = {
  English: ['en', 'Let $f$ and $g$ be convex functions. Prove or disprove: $h(x) = g(f(x))$ is always convex.'],
  Deutsch: ['de', 'Seien $f$ und $g$ konvexe Funktionen. Beweise oder widerlege: $h(x) = g(f(x))$ ist immer konvex.'],
  Türkçe: ['tr', '$f$ ve $g$ konveks fonksiyonlar olsun. İspatlayın veya çürütün: $h(x) = g(f(x))$ her zaman konvekstir.'],
  Español: ['es', 'Sean $f$ y $g$ funciones convexas. Demuestra o refuta: $h(x) = g(f(x))$ siempre es convexa.'],
  日本語: ['ja', '$f$ と $g$ を凸関数とする。$h(x) = g(f(x))$ は常に凸関数か。証明するか、反例を挙げよ。'],
}
const AKA = {
  Direct: 'In line 4. The second derivative of $-x^2$ is $-2$, not $2$, so $h$ is concave. That is already your counterexample: the statement is false.',
  Guided: 'Lines 1 to 3 are right, so your idea works. Look at line 4 in two steps. First only this: what is the first derivative of $-x^2$?',
  Socratic: 'Sketch $-x^2$ between $-1$ and $1$ and connect two of its points with a line. Where does the line run, and where would it have to run?',
}

export function Landing({ onStart, onSignIn }: { onStart: () => void; onSignIn?: () => void }) {
  const { cv, wrote } = usePaper(), [lang, setLang] = useState('English'), [mode, setMode] = useState<keyof typeof AKA>('Guided')
  const start = <Button variant="primary" className="lp-start" onClick={onStart}>Start now</Button>
  return <main className="lp">
    <div className="lp-hero">
      <canvas ref={cv} aria-hidden />
      <header className="lp-top"><img src="/icon.svg" alt="" width="34" height="34" /><b>akademiq</b><span className="grow" /><ThemeButton />{onSignIn && <Button variant="text" onClick={onSignIn}>Sign in</Button>}</header>
      <div className="lp-open"><h1>Study with a pen, not with a pile of PDFs.</h1>
        <p>akademiq turns your course files into topics to read, problems to solve by hand, and answers that show you where you went wrong.</p>
        <Row>{start}<ButtonLink href="#how" onClick={e => { e.preventDefault(); document.getElementById('how')?.scrollIntoView({ behavior: still() ? 'auto' : 'smooth' }) }}>See how it works</ButtonLink></Row></div>
      <svg className="lp-sketch" viewBox="0 0 420 360" aria-hidden><g fill="none" strokeLinecap="round" strokeLinejoin="round"><path pathLength="1" className="a" d="M34 306C140 301 270 309 398 303M386 294c6 3 10 6 14 9-5 4-9 7-15 11" /><path pathLength="1" className="b" d="M206 342C209 240 203 130 207 26M197 40c4-6 7-10 10-15 4 5 7 9 11 14" /><path pathLength="1" className="c" d="M74 44C104 190 150 298 207 300 266 302 312 186 342 46" /><path pathLength="1" className="d" d="M96 126C160 128 250 124 320 127" /></g><text className="lp-hand" x="352" y="70">x²</text><text className="lp-hand small" x="222" y="113">above</text></svg>
      <p className={'lp-hand lp-hint' + (wrote ? ' gone' : '')}>This is paper. Write on it.</p>
    </div>

    <div id="how" />
    <Pinned className="lp-files" label="Your files become a course">
      <div className="lp-say"><h2>Drop in the whole mess</h2><p>The zip from Moodle, single PDFs, a book, or only the name of a topic. akademiq finds out what is a lecture, a sheet, a solution or an exam.</p></div>
      <div className="lp-stage" aria-hidden><div className="lp-cols">{['Topics', 'Exercises', 'Past exams'].map(c => <b key={c}>{c}</b>)}</div>
        {FILES.map((f, i) => <div key={f.raw} className={'lp-file' + (f.back ? ' back' : '')} style={from(0.1 + i * 0.055, 2.6, { '--x0': f.x, '--y0': f.y, '--r': f.r, '--x1': f.col * 35.5, '--y1': 17 + f.row * 28 + (f.back ? -5 : 0) })}><span>{f.raw}</span><b>{f.name}</b></div>)}</div>
    </Pinned>

    <section className="lp-read"><div className="lp-say"><h2>Read a chapter written for your course</h2><p>Every topic is explained from your own lecture, with examples, exact plots and questions to test yourself. Move over the plot to read its values. In a real course, select any word to have it explained or drawn.</p></div>
      <div className="lp-lesson"><h3>Convex optimization</h3><Content text={LESSON} images={[]} /></div></section>

    <Pinned className="lp-solve" label="Solve by hand and have it checked">
      <div className="lp-say"><h2>Solve it by hand. Then ask for the red pen.</h2></div>
      <div className="lp-desk">
        <div className="lp-task"><b>Exercise 6, problem 4</b><Rich text={TASK.English[1]} /><div className="lp-verdict" style={from(0.86, 9)}><ScoreStrip score={3} big /><p>The second derivative has the wrong sign. It is −2, so h is not convex, and you have found a counterexample.</p></div><span className="button lp-check" aria-hidden>Check my work</span></div>
        <div className="lp-sheet" role="img" aria-label="A handwritten solution with a mistake in line 4, marked in red">
          {['f(x) = x²   is convex', 'g(x) = -x   is convex', "h(x) = g(f(x)) = -x²"].map((t, i) => <span key={t} className="lp-hand lp-line" style={from(0.02 + i * 0.13, 8, { '--row': i })}>{t}</span>)}
          <span className="lp-hand lp-line" style={from(0.41, 8, { '--row': 3 })}>h''(x) = <i className="lp-wrong" style={from(0.76, 12)}>2<svg viewBox="0 0 60 60"><path pathLength="1" d="M44 12C28 2 8 12 8 31c0 17 18 24 33 18 15-7 15-31 1-39" /></svg></i> &gt; 0<em className="lp-red" style={from(0.82, 10)}>-2</em></span><span className="lp-hand lp-line" style={from(0.54, 8, { '--row': 4 })}>so h is always convex<svg className="lp-strike" style={from(0.9, 12)} viewBox="0 0 200 20" preserveAspectRatio="none"><path pathLength="1" d="M2 12C50 5 120 15 198 7" /></svg></span>
          <svg className="lp-graph" viewBox="0 0 200 170"><path pathLength="1" style={from(0.3, 9)} d="M8 40C70 37 130 42 192 38M100 8C102 60 98 110 101 162" /><path pathLength="1" style={from(0.36, 9)} d="M34 156C52 82 78 40 100 39 123 38 150 84 167 154" /></svg>
        </div>
      </div>
    </Pinned>

    <section className="lp-aka"><div className="lp-say"><h2>Stuck? Ask aka.</h2><p>aka is the helper in every course. It knows the problem in front of you, reads your handwriting, and remembers what you find hard. You decide how much it gives away.</p></div>
      <div className="lp-chat"><div className="aka-modes" role="radiogroup" aria-label="How aka helps">{(Object.keys(AKA) as (keyof typeof AKA)[]).map(m => <Button key={m} role="radio" aria-checked={mode === m} onClick={() => setMode(m)}>{m}</Button>)}</div>
        <div className="msg mine"><p>Where is my mistake?</p></div><div className="msg" key={mode} aria-live="polite"><b className="aka-name"><AkaMark size={30} />aka</b><Rich text={AKA[mode]} /></div></div></section>

    <section className="lp-way"><div className="lp-say"><h2>Read it your way</h2><p>Translate a course into 15 languages, with every formula left as it is. Choose a look that suits the hour: this page changes with it.</p></div>
      <div className="lp-lesson" lang={TASK[lang][0]}><div className="lp-tongues" role="radiogroup" aria-label="Language">{Object.keys(TASK).map(l => <Button key={l} role="radio" aria-checked={lang === l} lang={TASK[l][0]} onClick={() => setLang(l)}>{l}</Button>)}</div><div className="lp-text"><Rich text={TASK[lang][1]} /></div></div>
      <div className="lp-looks"><Looks /></div></section>

    <section className="lp-end"><h2>Pick a course. Pick up a pen.</h2>
      <div className="lp-two"><div><h3>Right now, without an account</h3><ul><li>Turn a zip or PDFs into a sorted course</li><li>Write next to every problem, with zoom, palm rejection and an eraser</li><li>Practise past exams against the clock</li><li>Go on offline, or install it like an app</li></ul></div>
        <div><h3>With an account</h3><ul><li>Chapters, hints, checks and aka, all by AI</li><li>Courses from a topic, a book or papers</li><li>Courses in other languages</li><li>The same course on phone, tablet and laptop</li></ul><p className="fine">Accounts need an invitation at the moment.</p></div></div>
      <Row>{start}{onSignIn && <Button onClick={onSignIn}>Sign in</Button>}</Row></section>
    <footer className="lp-foot"><img src="/icon.svg" alt="" width="26" height="26" /><span>akademiq</span><span className="fine">AI can make mistakes. Check what matters.</span></footer>
  </main>
}
/** Remembers that somebody has gone on to the app, so that this page does not stand in the way again. */
const KEY = 'akademiq-started'
export const started = () => { try { return !!localStorage.getItem(KEY) } catch { return false } }
export const setStarted = () => { try { localStorage.setItem(KEY, '1') } catch { /* private mode */ } }
