import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { marked } from 'marked'
import katex from 'katex'
import DOMPurify from 'dompurify'

const PATHS: Record<string, string> = {
  back: 'M15 5l-7 7 7 7', next: 'M9 5l7 7-7 7', pen: 'M4 20l1-5L16 4l4 4L9 19z', marker: 'M9 14l6-10 5 3-6 10zM9 14l5 3-3 3H5z', eraser: 'M4 15L14 5l6 6-8 8H8zM9 10l6 6',
  undo: 'M8 6L4 10l4 4M4 10h10a5 5 0 010 10h-3', redo: 'M16 6l4 4-4 4M20 10H10a5 5 0 000 10h3', fit: 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5', plus: 'M12 5v14M5 12h14', gear: 'M12 9a3 3 0 100 6 3 3 0 000-6zM12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1',
  check: 'M5 13l4 4L19 7', close: 'M6 6l12 12M18 6L6 18', cloud: 'M7 18a4 4 0 010-8 6 6 0 0111-1 4.5 4.5 0 010 9z', more: 'M5 12h.01M12 12h.01M19 12h.01', file: 'M6 3h8l4 4v14H6zM14 3v4h4',
}
export function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={PATHS[name]} /></svg>
}

/** Markdown with LaTeX. AI text is untrusted, so the result is always sanitised. */
export function Rich({ text, inline }: { text: string; inline?: boolean }) {
  const html = useMemo(() => {
    const maths: string[] = []
    const hold = (tex: string, displayMode: boolean) => { maths.push(katex.renderToString(tex, { displayMode, throwOnError: false, output: 'html' })); return `@@M${maths.length - 1}@@` }
    const src = text.replace(/(^|\n)\s*(\\begin\{(align|equation|gather|cases)\*?\}[\s\S]+?\\end\{\3\*?\})/g, (all, a, tex, _k, at) => (/\$\$\s*$/.test(text.slice(0, at)) ? all : `${a}$$${tex}$$`))
      .replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => hold(t, true)).replace(/\\\[([\s\S]+?)\\\]/g, (_, t) => hold(t, true))
      .replace(/\\\(([\s\S]+?)\\\)/g, (_, t) => hold(t, false)).replace(/\$([^$\n]+(?:\n(?!\s*\n)[^$\n]+)?)\$/g, (_, t) => hold(t, false))
    const md = (inline ? marked.parseInline(src) : marked.parse(src)) as string
    return DOMPurify.sanitize(md.replace(/@@M(\d+)@@/g, (_, i) => maths[Number(i)]), { FORBID_TAGS: ['img', 'style', 'form', 'input', 'iframe'] })
  }, [text, inline])
  return inline ? <span dangerouslySetInnerHTML={{ __html: html }} /> : <div className="rich" dangerouslySetInnerHTML={{ __html: html }} />
}

/** The score boxes from the margin of a TUM exam, crossed at the points reached. */
export function ScoreStrip({ score, big }: { score: number; big?: boolean }) {
  const full = Math.floor(score), half = score % 1 !== 0
  return <div className={'strip' + (big ? ' big' : '')} role="img" aria-label={`${score} of 5 points`}>
    {[0, 1, 2, 3, 4, 5].map(n => <span key={n} className={!half && n === full ? 'hit' : half && (n === full || n === full + 1) ? 'half' : ''}>{n}</span>)}
  </div>
}

export function Sheet({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => { const d = ref.current!; if (!d.open) d.showModal() }, [])
  return <dialog ref={ref} className={wide ? 'wide' : ''} onCancel={e => { e.preventDefault(); onClose() }} onClick={e => { if (e.target === ref.current) onClose() }}>
    <div className="dialog-in">
      <header><h2>{title}</h2><button className="icon" aria-label="Close" onClick={onClose}><Icon name="close" /></button></header>
      {children}
    </div>
  </dialog>
}
