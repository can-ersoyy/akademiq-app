import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'

/* "Slide 7" in a text opens that slide. The server is only played here. */
/** A PDF with some words on every page. */
function pdf(name: string, pages: number, w = 960, h = 540) {
  const list = Array.from({ length: pages }, (_, i) => `BT /F1 60 Tf 80 ${h / 2} Td (${name}, slide ${i + 1}) Tj ET`)
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', `<< /Type /Pages /Count ${pages} /Kids [${list.map((_, i) => `${4 + i * 2} 0 R`).join(' ')}] >>`, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...list.flatMap((s, i) => [`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + i * 2} 0 R >>`, `<< /Length ${s.length} >>\nstream\n${s}\nendstream`])]
  let out = '%PDF-1.4\n'
  const at = objects.map((o, i) => { const a = out.length; out += `${i + 1} 0 obj\n${o}\nendobj\n`; return a }), x = out.length
  return Buffer.from(`${out}xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${at.map(a => `${String(a).padStart(10, '0')} 00000 n \n`).join('')}trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${x}\n%%EOF`)
}
const blobs: Record<string, Buffer> = { aa: pdf('One', 9), bb: pdf('Two', 5) }
const file = (id: string, name: string, sha: string, order: number) => ({ id, courseId: 'c', path: name, name, folder: '', order, sha, size: 1, mime: 'application/pdf', category: 'lecture', forId: null, markers: [], bands: [] })
const course = { id: 'c', title: 'Calculus', lang: 'en', moodleKey: null, createdAt: 1, importedAt: 1, ai: false }
const plan = { id: 'c', courseId: 'c', topics: [{ id: 't1', title: 'Slopes', summary: 'You know slopes.', sources: [{ fileId: 'f1', from: 1, to: 9 }], problems: [] }], known: ['f1', 'f2', 'f3'], model: 'm', at: 1 }
const text = 'Slide 7 explains this with $x^2$. Slides 2–3 of Lecture 2 go on. Slide 40 is not there, and Lecture 3, page 1 cannot be loaded. `slide 4` is code.\n\nThe end.'
const lesson = { id: 'c/t1', courseId: 'c', sections: [{ kind: 'explanation', text }], cards: [], images: [], extras: true, model: 'm', at: 1 }
const chat = { id: 'h', courseId: 'c', at: 1, messages: [{ id: '1', role: 'user', text: 'Where?', at: 1 }, { id: '2', role: 'ai', text: 'On slide 5.', at: 2, model: 'm', saw: ['Lecture 2, page 4'] }] }
const shot = (page: Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: join(process.env.SHOTS, name + '.png') }) : undefined)

async function start(page: Page, files = [file('f1', 'Lecture 1.pdf', 'aa', 1), file('f2', 'Lecture 2.pdf', 'bb', 2), file('f3', 'Lecture 3.pdf', 'cc', 3)]) {
  await page.addInitScript(() => { localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}') })
  await page.route('**/api/**', async r => {
    const url = new URL(r.request().url()), path = url.pathname, sha = /files\/(\w+)\/0$/.exec(path)?.[1]
    if (sha) return blobs[sha] ? r.fulfill({ body: blobs[sha], contentType: 'application/pdf' }) : r.fulfill({ status: 404, json: { error: 'missing' } })
    if (path.endsWith('/records')) {
      if (r.request().method() === 'POST') return r.fulfill({ json: r.request().postDataJSON().map((x: any, i: number) => ({ kind: x.kind, id: x.id, rev: 100 + i })) })
      const all = [['course', course], ['plan', plan], ['lesson', lesson], ['chat', chat], ...files.map(f => ['file', f]), ...['aa', 'bb', 'cc'].map(id => ['blob', { id, size: 1, parts: 1, mime: 'application/pdf' }])]
      return r.fulfill({ json: url.searchParams.get('since') === '0' ? all.map(([kind, data]: any, i) => ({ kind, id: data.id, rev: i + 1, data })) : [] })
    }
    return r.fulfill({ json: path.endsWith('/models') ? [] : {} })
  })
  await page.goto('/#/')
  await expect(page.getByText('Calculus').first()).toBeVisible()
  await page.goto('/#/c/c/t/t1')
  await expect(page.getByText('The end.')).toBeVisible()
}
const inked = (page: Page) => page.locator('.page-sheet:not(.busy) canvas').evaluate((c: HTMLCanvasElement) => { const d = c.getContext('2d')!.getImageData(0, 0, c.width, c.height).data; let n = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 128) n++; return n })

for (const [name, width, height] of [['a computer', 1200, 900], ['a phone', 390, 800]] as const) test(`a slide opens from the text on ${name}`, async ({ page }) => {
  await page.setViewportSize({ width, height }); await start(page)
  const dialog = page.getByRole('dialog'), lessonRef = (n: string) => page.locator('.lesson').getByRole('button', { name: n, exact: true })
  await expect(page.locator('.lesson .content .page-ref')).toHaveText(['Slide 7', 'Slides 2–3', 'Slide 40', 'page 1'])
  await shot(page, `text-${width}`)
  await lessonRef('Slide 7').click()
  await expect(dialog.getByRole('heading', { name: 'Lecture 1' })).toBeVisible(); await expect(dialog.getByRole('status')).toHaveText('7 / 9')
  await expect(dialog.getByRole('img', { name: 'Page 7 of Lecture 1' })).toBeVisible(); await expect.poll(() => inked(page)).toBeGreaterThan(100)
  await shot(page, `slide-${width}`)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await dialog.getByRole('button', { name: 'Next page' }).click(); await expect(dialog.getByRole('status')).toHaveText('8 / 9')
  await page.keyboard.press('ArrowRight'); await expect(dialog.getByRole('status')).toHaveText('9 / 9'); await expect(dialog.getByRole('button', { name: 'Next page' })).toBeDisabled()
  await dialog.getByLabel('File').selectOption('Lecture 2'); await expect(dialog.getByText('there is no page 7')).toBeVisible()
  await page.keyboard.press('Escape'); await expect(dialog).toHaveCount(0); await expect(lessonRef('Slide 7')).toBeFocused()

  await page.keyboard.press('Tab'); await page.keyboard.press('Enter')
  await expect(dialog.getByRole('heading', { name: 'Lecture 2' })).toBeVisible(); await expect(dialog.getByText('The text means 2 pages')).toBeVisible()
  await dialog.getByRole('button', { name: 'Close' }).click()

  await lessonRef('Slide 40').click(); await expect(dialog.getByText('Lecture 1 has only 9 pages')).toBeVisible()
  await dialog.getByRole('button', { name: 'Previous page' }).click(); await expect(dialog.getByRole('status')).toHaveText('9 / 9')
  await dialog.getByRole('button', { name: 'Close' }).click()

  await lessonRef('page 1').click(); await expect(dialog.getByRole('alert')).toContainText('could not be loaded'); await shot(page, `missing-${width}`)
  await dialog.getByRole('button', { name: 'Close' }).click()
  // The line below the text, which names the file.
  await page.locator('.lesson .fine .page-ref', { hasText: 'pages 1 to 9' }).click(); await expect(dialog.getByRole('status')).toHaveText('1 / 9')
})

test('aka names slides too, and closing one leaves the chat open', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 }); await start(page)
  await page.locator('button.aka').click()
  const panel = page.locator('.aka-panel'), view = page.locator('.dialog')
  await panel.getByRole('button', { name: 'slide 5' }).click(); await expect(view.getByRole('heading', { name: 'Lecture 1' })).toBeVisible()
  await expect(view.getByRole('status')).toHaveText('5 / 9'); await shot(page, 'chat')
  await page.keyboard.press('Escape'); await expect(view).toHaveCount(0); await expect(panel).toBeVisible()
  await panel.getByRole('button', { name: 'page 4' }).click(); await expect(view.getByRole('heading', { name: 'Lecture 2' })).toBeVisible()
})

test('without slides in the course the words stay words', async ({ page }) => {
  await start(page, []); await page.waitForTimeout(400)
  await expect(page.locator('.page-ref')).toHaveCount(0)
})
