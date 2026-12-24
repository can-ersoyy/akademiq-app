import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { pdfOf } from '../lib/pdf'
import type { Source } from '../lib/types'
import { boxName, isBox, readBox, type BoxKind } from '../lib/boxes'
import type { Lang } from '../lib/languages'
import { BLOCK, readVisual, type Visual as Drawn } from '../lib/visuals'
import { Icon, Rich } from './bits'
import Visual from './Visual'

const FIG = /!\[([^\]]*)\]\(fig:\s*(\d+)\s*:\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/g

type Piece = { text: string } | { box: BoxKind; title: string; body: string } | { visual: Drawn }
/** Separates tips and visuals from the text around them. */
function pieces(text: string): Piece[] {
  const out: Piece[] = []
  let at = 0
  for (const m of text.matchAll(BLOCK)) {
    out.push({ text: text.slice(at, m.index) }); at = m.index + m[0].length
    if (isBox(m[1])) { const b = readBox(m[2]); if (b.text) out.push({ box: m[1], title: b.title, body: b.text }) } else { const visual = readVisual(m[1], m[2]); if (visual) out.push({ visual }) }
  }
  return [...out, { text: text.slice(at) }]
}
/** The parts of a long text, to jump to. */
export function Jump({ text }: { text: string }) {
  const parts = useMemo(() => [...text.replace(/^[ \t]*```[\s\S]*?^[ \t]*```/gm, '').matchAll(/^###\s+(.+)$/gm)].map(m => m[1].trim()), [text])
  if (parts.length < 3) return null
  return <nav className="jump" aria-label="Parts of this topic"><ol>{parts.map((p, i) => <li key={i}><button className="text" onClick={e => e.currentTarget.closest('section')?.querySelectorAll('.content h3')[i]?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })}><Rich text={p} inline /></button></li>)}</ol></nav>
}
/** Text written by the AI, with tips, drawn visuals, and figures cut out of the original PDF pages. */
export function Content({ text, images, lang = 'en' }: { text: string; images: Source[]; lang?: Lang }) {
  const parts = useMemo(() => pieces(text), [text])
  return <div className="content">{parts.map((p, i) => 'box' in p ? p.box === 'tip' ? <aside key={i} className="tip"><Icon name="bulb" size={20} /><Rich text={p.body} /></aside> : <Box key={i} kind={p.box} title={p.title} name={boxName(p.box, lang)}><Pages text={p.body} images={images} /></Box> : 'visual' in p ? <Visual key={i} v={p.visual} /> : p.text.trim() ? <Pages key={i} text={p.text} images={images} /> : null)}</div>
}
const SIGNS: Record<Exclude<BoxKind, 'tip'>, string> = { trick: 'spark', proof: 'check', example: 'pen', deep: 'layers' }
/** A proof, example, trick or deep dive. It can be folded away, for example to try a proof alone first. */
function Box({ kind, title, name, children }: { kind: BoxKind; title: string; name: string; children: ReactNode }) {
  return <details className={`box ${kind}`} open><summary><Icon name={SIGNS[kind as keyof typeof SIGNS]} size={18} /><span className="box-kind">{name}</span>{title && <b><Rich text={title} inline /></b>}</summary><div className="box-in">{children}</div></details>
}
function Pages({ text, images }: { text: string; images: Source[] }) {
  const parts = useMemo(() => {
    const out: ({ text: string } | { alt: string; src: Source; box: [number, number, number, number] })[] = []
    let at = 0
    for (const m of text.matchAll(FIG)) {
      out.push({ text: text.slice(at, m.index) }); at = m.index + m[0].length
      const src = images[Number(m[2]) - 1], [y0, x0, y1, x1] = m.slice(3, 7).map(n => Math.min(1000, Number(n)))
      if (src && y1 - y0 > 8 && x1 - x0 > 8) out.push({ alt: m[1], src, box: [y0, x0, y1, x1] })
    }
    out.push({ text: text.slice(at) })
    return out
  }, [text, images])
  return <>{parts.map((p, i) => 'text' in p ? p.text.trim() ? <Rich key={i} text={p.text} /> : null : <Figure key={i} {...p} />)}</>
}

function Figure({ alt, src, box }: { alt: string; src: Source; box: [number, number, number, number] }) {
  const cv = useRef<HTMLCanvasElement>(null)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null)
  const [bad, setBad] = useState(false)
  const key = box.join()
  useEffect(() => {
    let live = true
    const run = async () => {
      const page = await (await pdfOf(src.sha)).getPage(src.page), v = page.getViewport({ scale: 1 })
      // A little margin, because models tend to cut boxes too tight.
      const x = Math.max(0, box[1] / 1000 - 0.012) * v.width, y = Math.max(0, box[0] / 1000 - 0.01) * v.height
      const w = Math.min(v.width, (box[3] / 1000 + 0.012) * v.width) - x, h = Math.min(v.height, (box[2] / 1000 + 0.01) * v.height) - y
      const share = w / v.width, scale = Math.min(4, 1500 / w)
      const c = cv.current
      if (!live || !c) return
      setSize({ w: Math.min(100, share * 125), h: h / w })
      c.width = Math.round(w * scale); c.height = Math.round(h * scale)
      await page.render({ canvas: c, viewport: page.getViewport({ scale, offsetX: -x * scale, offsetY: -y * scale }) }).promise
    }
    run().catch(() => { if (live) setBad(true) })
    return () => { live = false }
    // eslint-disable-next-line
  }, [src.sha, src.page, key])
  return <figure className="fig" style={size ? { width: `${size.w}%` } : undefined}><canvas ref={cv} role="img" aria-label={alt} style={size ? { aspectRatio: `${1 / size.h}` } : undefined} />{bad && <figcaption>This figure could not be loaded: {alt}</figcaption>}</figure>
}
