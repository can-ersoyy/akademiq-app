import { useMemo } from 'react'
import { marked } from 'marked'
import katex from 'katex'
import DOMPurify from 'dompurify'

export { Icon } from './kit'
export { Dialog as Sheet } from './kit'
/** Markdown with LaTeX. AI text is untrusted, so the result is always sanitised. */
export function Rich({ text, inline }: { text: string; inline?: boolean }) {
  const html = useMemo(() => {
    const maths: string[] = []
    const hold = (tex: string, displayMode: boolean) => { maths.push(`<span data-tex="${tex.trim().replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}">${katex.renderToString(tex, { displayMode, throwOnError: false, output: 'html' })}</span>`); return `@@M${maths.length - 1}@@` }
    const src = text.replace(/(^|\n)\s*(\\begin\{(align|equation|gather|cases)\*?\}[\s\S]+?\\end\{\3\*?\})/g, (all, a, tex, _k, at) => (/\$\$\s*$/.test(text.slice(0, at)) ? all : `${a}$$${tex}$$`))
      .replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => hold(t, true)).replace(/\\\[([\s\S]+?)\\\]/g, (_, t) => hold(t, true))
      .replace(/\\\(([\s\S]+?)\\\)/g, (_, t) => hold(t, false)).replace(/\$([^$\n]+(?:\n(?!\s*\n)[^$\n]+)?)\$/g, (_, t) => hold(t, false))
    const md = (inline ? marked.parseInline(src) : marked.parse(src)) as string
    return DOMPurify.sanitize(md.replace(/@@M(\d+)@@/g, (_, i) => maths[Number(i)]), { FORBID_TAGS: ['img', 'style', 'form', 'input', 'iframe'] })
  }, [text, inline])
  return inline ? <span data-rich dangerouslySetInnerHTML={{ __html: html }} /> : <div className="rich" data-rich dangerouslySetInnerHTML={{ __html: html }} />
}

/** The score boxes from the margin of a TUM exam, crossed at the points reached. */
export function ScoreStrip({ score, of = 5, big }: { score: number; of?: number; big?: boolean }) {
  const full = Math.floor(score), half = score % 1 !== 0
  return <div className={'strip' + (big ? ' big' : '') + (of > 6 ? ' many' : '')} role="img" aria-label={`${score} of ${of} points`}>
    {Array.from({ length: of + 1 }, (_, n) => n).map(n => <span key={n} className={!half && n === full ? 'hit' : half && (n === full || n === full + 1) ? 'half' : ''}>{n}</span>)}
  </div>
}
