import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from 'react'
import { marked } from 'marked'
import katex from 'katex'
import DOMPurify from 'dompurify'
import { readFormula } from '../lib/formulaLab'

const PATHS: Record<string, string> = {
  alert: 'M12 4L2.500 20h19zM12 10v4.500M12 17.300v.01',
  eye: 'M2.5 12S6 5.500 12 5.500 21.500 12 21.500 12 18 18.500 12 18.500 2.500 12 2.500 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', eyeoff: 'M4 4l16 16M9.900 5.800A9.500 9.500 0 0 1 12 5.500c6 0 9.500 6.500 9.500 6.500a17 17 0 0 1-3 3.700M6 7.500A17 17 0 0 0 2.500 12S6 18.500 12 18.500c1.500 0 2.900-.4 4.100-1',
  moon: 'M20 14.2A8.3 8.3 0 1 1 9.8 4a6.6 6.6 0 0 0 10.2 10.2z',
  globe: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c2.6 2.6 3.8 5.6 3.8 9s-1.2 6.4-3.8 9c-2.6-2.6-3.8-5.6-3.8-9s1.200-6.400 3.800-9z',
  up: 'M5 15l7-7 7 7', down: 'M5 9l7 7 7-7', home: 'M4 11l8-7 8 7M6 9.5V20h12V9.5M10 20v-6h4v6', grab: 'M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01',
  bulb: 'M9 18h6M10 21h4M8.5 14.5a6 6 0 1 1 7 0c-.7.6-1 1.2-1 2v1.5h-5V16.5c0-.8-.3-1.4-1-2z',
  clock: 'M12 3.5a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7.5v5l3.5 2M9 1.5h6', pause: 'M8 5v14M16 5v14',
  back: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7', pen: 'M4 20l1-5L16 4l4 4L9 19z', marker: 'M9 14l6-10 5 3-6 10zM9 14l5 3-3 3H5z', eraser: 'M4 15L14 5l6 6-8 8H8zM9 10l6 6',
  undo: 'M8 6L4 10l4 4M4 10h10a5 5 0 010 10h-3', redo: 'M16 6l4 4-4 4M20 10H10a5 5 0 000 10h3', fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5', plus: 'M12 5v14M5 12h14', gear: 'M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', sliders: 'M4 7h9M19 7h1M4 17h1M11 17h9M16 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8 14.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z',
  check: 'M5 13l4 4L19 7', close: 'M6 6l12 12M18 6L6 18', cloud: 'M7 18a4 4 0 010-8 6 6 0 0111-1 4.5 4.5 0 010 9z', more: 'M5 12h.01M12 12h.01M19 12h.01', file: 'M6 3h8l4 4v14H6zM14 3v4h4',
  spark: 'M12 3l2.200 6.800L21 12l-6.800 2.200L12 21l-2.200-6.800L3 12l6.800-2.200z', link: 'M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.700-5.700L12 7M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.700 5.700L12 17', play: 'M7 4.500v15l12-7.500z',
  layers: 'M12 3l9 5-9 5-9-5zM3 12.500l9 5 9-5M3 17l9 5 9-5',
  find: 'M11 4a7 7 0 100 14 7 7 0 000-14zM16.5 16.5L21 21',
  mic: 'M12 2a3 3 0 013 3v6a3 3 0 01-6 0V5a3 3 0 013-3zM5 11a7 7 0 0014 0M12 18v3M8 21h8',
  sound: 'M3 10v4h4l5 4V6l-5 4H3zM16 8a5 5 0 010 8M18.5 5.5a9 9 0 010 13',
  soundoff: 'M3 10v4h4l5 4V6l-5 4H3zM16 9l6 6M22 9l-6 6',
  shape: 'M4 4h9v9H4zM15.500 9.500a5.500 5.500 0 1 1-6 6', image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.500 8.500h.01', snip: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M9 12h6M12 9v6', shuffle: 'M3 7h4l10 10h4M18 14l3 3-3 3M3 17h4l3-3M14 10l3-3h4M18 4l3 3-3 3', days: 'M5 5h14v15H5zM5 10h14M9 3v4M15 3v4M9 15l2 2 4-4', star: 'M12 3.500l2.600 5.400 5.900.8-4.300 4.100 1 5.900-5.200-2.800-5.200 2.800 1-5.900-4.300-4.100 5.900-.8z',
  lasso: 'M14 3.5c3.9 0 7 2.2 7 5s-3.1 5-7 5c-1.2 0-2.4-.2-3.4-.6-.6 1.9-2 3.1-3.1 4.3-1 1.1-1.7 2-1.4 3.3.2.8 1 1.5 2 1.5',
}
export function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={PATHS[name]} /></svg>
}

/** Which formulas below here can be opened in the playground (FormulaLab.tsx): all equations, only the ones on their own line, or none. */
export const Playable = createContext<'all' | 'display' | null>(null)
/** The button has no text of its own, because marks and explained terms are found by the text around them. */
const explore = (display: boolean) => `<button type="button" class="explore no-print${display ? ' display' : ''}" data-explore aria-label="Explore this formula" title="Move its numbers and break it"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="${PATHS.sliders}"></path></svg></button>`

/** Markdown with LaTeX. AI text is untrusted, so the result is always sanitised. */
export function Rich({ text, inline }: { text: string; inline?: boolean }) {
  const play = useContext(Playable)
  const html = useMemo(() => {
    const maths: string[] = []
    const hold = (tex: string, displayMode: boolean) => { maths.push(`<span data-tex="${tex.trim().replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}">${katex.renderToString(tex, { displayMode, throwOnError: false, output: 'html' })}</span>${play && !inline && (displayMode || (play === 'all' && tex.includes('='))) && readFormula(tex.trim()) ? explore(displayMode) : ''}`); return `@@M${maths.length - 1}@@` }
    const src = text.replace(/(^|\n)\s*(\\begin\{(align|equation|gather|cases)\*?\}[\s\S]+?\\end\{\3\*?\})/g, (all, a, tex, _k, at) => (/\$\$\s*$/.test(text.slice(0, at)) ? all : `${a}$$${tex}$$`))
      .replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => hold(t, true)).replace(/\\\[([\s\S]+?)\\\]/g, (_, t) => hold(t, true))
      .replace(/\\\(([\s\S]+?)\\\)/g, (_, t) => hold(t, false)).replace(/\$([^$\n]+(?:\n(?!\s*\n)[^$\n]+)?)\$/g, (_, t) => hold(t, false))
    const md = (inline ? marked.parseInline(src) : marked.parse(src)) as string
    return DOMPurify.sanitize(md.replace(/@@M(\d+)@@/g, (_, i) => maths[Number(i)]), { FORBID_TAGS: ['img', 'style', 'form', 'input', 'iframe'] })
  }, [text, inline, play])
  return inline ? <span data-rich dangerouslySetInnerHTML={{ __html: html }} /> : <div className="rich" data-rich dangerouslySetInnerHTML={{ __html: html }} />
}

/** The score boxes from the margin of a TUM exam, crossed at the points reached. */
export function ScoreStrip({ score, of = 5, big }: { score: number; of?: number; big?: boolean }) {
  const full = Math.floor(score), half = score % 1 !== 0
  return <div className={'strip' + (big ? ' big' : '') + (of > 6 ? ' many' : '')} role="img" aria-label={`${score} of ${of} points`}>
    {Array.from({ length: of + 1 }, (_, n) => n).map(n => <span key={n} className={!half && n === full ? 'hit' : half && (n === full || n === full + 1) ? 'half' : ''}>{n}</span>)}
  </div>
}

export function Sheet({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  // Whoever uses a keyboard goes on at the button that opened it.
  useEffect(() => { const d = ref.current!, from = document.activeElement; if (!d.open) d.showModal(); return () => { if (document.activeElement === document.body && from?.isConnected && from.matches('button,a')) (from as HTMLElement).focus({ preventScroll: true }) } }, [])
  return <dialog ref={ref} className={wide ? 'wide' : ''} onCancel={e => { e.preventDefault(); onClose() }} onClick={e => { if (e.target === ref.current) onClose() }}>
    <div className="dialog-in">
      <header><h2>{title}</h2><button className="icon" aria-label="Close" onClick={onClose}><Icon name="close" /></button></header>
      {children}
    </div>
  </dialog>
}
