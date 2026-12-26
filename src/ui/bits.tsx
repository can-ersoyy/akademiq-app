import { createContext, useContext, useMemo } from 'react'
import { marked } from 'marked'
import katex from 'katex'
import DOMPurify from 'dompurify'
import { readFormula } from '../lib/formulaLab'
import { linkRefs } from '../lib/pageref'

export { Icon } from './kit'
export { Dialog as Sheet } from './kit'

/** Which formulas below here can be opened in the playground (FormulaLab.tsx): all equations, only the ones on their own line, or none. */
export const Playable = createContext<'all' | 'display' | null>(null)
/** Whether "slide 7" in a text can be clicked. See PageRefs.tsx, which shows the page. */
export const Citing = createContext(false)
/** The button has no text of its own, because marks and explained terms are found by the text around them. */
const explore = (display: boolean) => `<button type="button" class="explore no-print${display ? ' display' : ''}" data-explore aria-label="Explore this formula" title="Move its numbers and break it"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><path d="M4 7h9M19 7h1M4 17h1M11 17h9M16 4.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5zM8 14.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5z"></path></svg></button>`

/** Markdown with LaTeX. AI text is untrusted, so the result is always sanitised. */
export function Rich({ text, inline, cites }: { text: string; inline?: boolean; /** Pages can be clicked in this line too. Usually only in whole texts, because a line can stand inside of a link or button. */ cites?: boolean }) {
  const play = useContext(Playable), citing = useContext(Citing) && (!inline || !!cites)
  const html = useMemo(() => {
    const maths: string[] = []
    const hold = (tex: string, displayMode: boolean) => { maths.push(`<span data-tex="${tex.trim().replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')}">${katex.renderToString(tex, { displayMode, throwOnError: false, output: 'html' })}</span>${play && !inline && (displayMode || (play === 'all' && tex.includes('='))) && readFormula(tex.trim()) ? explore(displayMode) : ''}`); return `@@M${maths.length - 1}@@` }
    const src = text.replace(/(^|\n)\s*(\\begin\{(align|equation|gather|cases)\*?\}[\s\S]+?\\end\{\3\*?\})/g, (all, a, tex, _k, at) => (/\$\$\s*$/.test(text.slice(0, at)) ? all : `${a}$$${tex}$$`))
      .replace(/\$\$([\s\S]+?)\$\$/g, (_, t) => hold(t, true)).replace(/\\\[([\s\S]+?)\\\]/g, (_, t) => hold(t, true))
      .replace(/\\\(([\s\S]+?)\\\)/g, (_, t) => hold(t, false)).replace(/\$([^$\n]+(?:\n(?!\s*\n)[^$\n]+)?)\$/g, (_, t) => hold(t, false))
    const md = (inline ? marked.parseInline(src) : marked.parse(src)) as string, linked = citing ? linkRefs(md) : md
    return DOMPurify.sanitize(linked.replace(/@@M(\d+)@@/g, (_, i) => maths[Number(i)]), { FORBID_TAGS: ['img', 'style', 'form', 'input', 'iframe'] })
  }, [text, inline, play, citing])
  return inline ? <span data-rich dangerouslySetInnerHTML={{ __html: html }} /> : <div className="rich" data-rich dangerouslySetInnerHTML={{ __html: html }} />
}

/** The score boxes from the margin of a TUM exam, crossed at the points reached. */
export function ScoreStrip({ score, of = 5, big }: { score: number; of?: number; big?: boolean }) {
  const full = Math.floor(score), half = score % 1 !== 0
  return <div className={'strip' + (big ? ' big' : '') + (of > 6 ? ' many' : '')} role="img" aria-label={`${score} of ${of} points`}>
    {Array.from({ length: of + 1 }, (_, n) => n).map(n => <span key={n} className={!half && n === full ? 'hit' : half && (n === full || n === full + 1) ? 'half' : ''}>{n}</span>)}
  </div>
}
