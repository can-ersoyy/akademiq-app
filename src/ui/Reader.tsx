import { useEffect, useMemo, useRef, useState } from 'react'
import { pdfOf } from '../lib/pdf'
import type { Source } from '../lib/types'
import { Rich } from './bits'

const FIG = /!\[([^\]]*)\]\(fig:\s*(\d+)\s*:\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/g

/** Text written by the AI, with its figures cut out of the original PDF pages. */
export function Content({ text, images }: { text: string; images: Source[] }) {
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
  return <div className="content">{parts.map((p, i) => 'text' in p ? p.text.trim() ? <Rich key={i} text={p.text} /> : null : <Figure key={i} {...p} />)}</div>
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
