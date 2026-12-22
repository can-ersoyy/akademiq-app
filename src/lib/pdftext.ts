import type { DocText, TextLine } from './split'

/** Turns PDF text into lines with positions. Takes any pdf.js document, so tests can run it in Node. */
export async function readText(pdf: any, maxPages = 400, from = 1): Promise<DocText> {
  const lines: TextLine[] = []
  const fonts = new Map<string, number>()
  const sizes = new Map<number, number>()
  let landscape = false
  const n = Math.min(pdf.numPages, from + maxPages - 1)
  for (let p = from; p <= n; p++) {
    const page = await pdf.getPage(p)
    const vp = page.getViewport({ scale: 1 })
    if (p === from) landscape = vp.width > vp.height
    const content = await page.getTextContent()
    const items: { x: number; y: number; h: number; w: number; s: string; font: string }[] = []
    for (const it of content.items) {
      if (!it.str || !it.str.trim()) continue
      // Apply the page's own rotation, so text on turned pages reads left to right too.
      const [a, b, c, d] = vp.transform, t = it.transform
      const [x, y] = vp.convertToViewportPoint(t[4], t[5])
      const h = Math.hypot(t[2], t[3]) || it.height || 10
      if (Math.abs(b * t[0] + d * t[1]) > Math.abs(a * t[0] + c * t[1])) continue
      items.push({ x, y, h, w: it.width, s: it.str, font: it.fontName })
    }
    items.sort((a, b) => a.y - b.y || a.x - b.x)
    const rows: (typeof items)[] = []
    for (const it of items) {
      const row = rows[rows.length - 1]
      if (row && Math.abs(row[0].y - it.y) < Math.min(row[0].h, it.h) * 0.35) row.push(it)
      else rows.push([it])
    }
    for (const row of rows) {
      row.sort((a, b) => a.x - b.x)
      let text = '', end = -1
      for (const it of row) {
        if (text && it.x - end > it.h * 0.16) text += ' '
        text += it.s
        end = it.x + it.w
        const len = it.s.length
        fonts.set(it.font, (fonts.get(it.font) ?? 0) + len)
        const s = Math.round(it.h * 2) / 2
        sizes.set(s, (sizes.get(s) ?? 0) + len)
      }
      const first = row.find(r => /[A-Za-zÄÖÜäöü]{2}/.test(r.s)) ?? row[0]
      const h = Math.max(...row.map(r => r.h))
      lines.push({
        page: p, x: first.x / vp.width, top: (first.y - h * 0.85) / vp.height, bottom: (first.y + h * 0.25) / vp.height,
        text: text.replace(/¨\s?([aouAOU])/g, '$1\u0308').normalize('NFC').replace(/\s+/g, ' ').trim(), font: first.font, size: Math.round(first.h * 2) / 2, lead: { font: row[0].font, x: row[0].x / vp.width },
      })
    }
    page.cleanup?.()
  }
  const top = <T,>(m: Map<T, number>, d: T) => [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? d
  return { pages: pdf.numPages, lines, bodyFont: top(fonts, ''), bodySize: top(sizes, 10), landscape }
}
