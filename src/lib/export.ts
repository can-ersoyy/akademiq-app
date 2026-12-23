import { snapshot, type PageSpec } from '../pen/surface'
import type { Stroke } from './types'

/*
 * The problem and everything written on it, one page after the other, as a PDF: the browser prints them,
 * and whoever exports chooses "Save as PDF". Nothing is uploaded.
 */

/** Puts the pictures of the pages into the document and lets the browser print them. */
export async function printPages(images: string[]): Promise<void> {
  const host = document.createElement('div')
  host.className = 'print-pages'
  host.innerHTML = images.map(s => `<img alt="" src="data:image/jpeg;base64,${s}">`).join('')
  document.body.append(host); document.body.classList.add('print-export')
  // Printed before they are decoded, pictures can come out as blank pages.
  await Promise.all([...host.querySelectorAll('img')].map(i => i.decode().catch(() => {})))
  let late = 0
  // Also ends the timer, so that it cannot cut into a second export.
  const done = () => { clearTimeout(late); removeEventListener('afterprint', done); host.remove(); document.body.classList.remove('print-export') }
  addEventListener('afterprint', done)
  print()
  late = window.setTimeout(done, 60_000)
}

/** The pages of a problem: the statement as it is printed, then every page written on. */
export async function pagesOf(pages: PageSpec[], written: { page: PageSpec; strokes: Stroke[] }[]): Promise<string[]> {
  const out: string[] = []
  for (const p of pages) out.push(await snapshot(p, []))
  for (const m of written) if (!m.page.pdf) out.push(await snapshot(m.page, m.strokes))
  return out
}
