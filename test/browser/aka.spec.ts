import { expect, test, type Locator, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/* aka can be put anywhere, holds long passages, and its broken formulas are repaired. The server is only played here. */
const here = dirname(import.meta.filename ?? '.')
const LONG = `The gradient ${'Donaudampfschifffahrtsgesellschaftskapitänsmütze'.repeat(3)} says $\\nabla f(x) = \\left(\\frac{\\partial f}{\\partial x_1}, \\frac{\\partial f}{\\partial x_2}, \\frac{\\partial f}{\\partial x_3}, \\frac{\\partial f}{\\partial x_4}\\right)$ and ${'it goes on and on with many more words '.repeat(5)}.`
const course = { id: 'c', title: 'Calculus', lang: 'en', moodleKey: null, createdAt: 1, importedAt: 1, ai: false }
const plan = { id: 'c', courseId: 'c', topics: [{ id: 't1', title: 'Slopes', summary: 'You know slopes.', sources: [], problems: [] }], model: 'm', at: 1 }
const lesson = { id: 'c/t1', courseId: 'c', sections: [{ kind: 'explanation', text: `${LONG}\n\nThe end.` }], cards: [], images: [], extras: true, model: 'm', at: 1 }
const shot = (page: Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: join(process.env.SHOTS, name + '.png') }) : undefined)
const box = async (l: Locator) => (await l.boundingBox())!
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(2)
async function drag(page: Page, x: number, y: number, tx: number, ty: number) { await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(tx, ty, { steps: 6 }); await page.mouse.up() }

async function start(page: Page, answers: string[] = []) {
  const asked: any[] = []
  await page.addInitScript(() => { localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}') })
  await page.route('**/api/**', async r => {
    const url = new URL(r.request().url()), path = url.pathname
    if (path.endsWith('/ai')) { asked.push(JSON.parse(r.request().postData()!.split('\n')[0])); return r.fulfill({ json: { text: answers.shift() ?? 'Fine.', model: 'played' } }) }
    if (path.endsWith('/records')) {
      if (r.request().method() === 'POST') return r.fulfill({ json: r.request().postDataJSON().map((x: any, i: number) => ({ kind: x.kind, id: x.id, rev: 100 + i })) })
      return r.fulfill({ json: url.searchParams.get('since') === '0' ? [['course', course], ['plan', plan], ['lesson', lesson]].map(([kind, data]: any, i) => ({ kind, id: data.id, rev: i + 1, data })) : [] })
    }
    return r.fulfill({ json: path.endsWith('/models') ? [] : {} })
  })
  await page.goto('/#/')
  await expect(page.getByText('Calculus').first()).toBeVisible()
  await page.goto('/#/c/c/t/t1')
  await expect(page.getByText('The end.')).toBeVisible()
  await page.waitForTimeout(400)
  return asked
}

for (const [name, width, height] of [['a computer', 1200, 900], ['an upright tablet', 820, 1180], ['a phone', 390, 800]] as const) test(`the bubble stays where it is dropped on ${name}`, async ({ page }) => {
  await page.setViewportSize({ width, height }); await start(page)
  const bubble = page.locator('button.aka'), a = await box(bubble)
  await expect(bubble).toHaveAccessibleName(/^Ask aka/); await expect(bubble.locator('svg')).toBeVisible()
  await drag(page, a.x + 10, a.y + 10, width / 2, 160)
  const b = await box(bubble); near(b.x, width / 2 - 10); near(b.y, 150)
  await expect(page.locator('.aka-panel')).toHaveCount(0); await shot(page, `bubble-${width}`)
  await page.reload(); await expect(bubble).toBeVisible(); near((await box(bubble)).x, b.x); near((await box(bubble)).y, b.y)
  await drag(page, b.x + 29, b.y + 29, -200, 5000)
  const c = await box(bubble); near(c.x, 14); near(c.y + c.height, height - 14)
  await bubble.focus(); await page.keyboard.press('ArrowRight'); expect((await box(bubble)).x).toBeGreaterThan(20)
})

test('the window is moved anywhere, stays on the screen and is there again', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 }); await start(page); await page.locator('button.aka').click()
  const panel = page.locator('.aka-panel'), a = await box(panel)
  await drag(page, a.x + 200, a.y + 20, a.x - 60, a.y - 10)
  const b = await box(panel); near(b.x, a.x - 260); near(b.y, a.y - 30); near(b.width, a.width); near(b.height, a.height); await shot(page, 'panel-moved')
  await page.reload(); await page.locator('button.aka').click(); near((await box(panel)).x, b.x); near((await box(panel)).y, b.y)
  await drag(page, b.x + 200, b.y + 20, 5000, 5000)
  const c = await box(panel); near(c.x + c.width, 1016); near(c.y + c.height, 760)
  await page.setViewportSize({ width: 768, height: 600 }); const d = await box(panel); expect(d.x).toBeGreaterThanOrEqual(8); expect(d.x + d.width).toBeLessThanOrEqual(761); expect(d.y + d.height).toBeLessThanOrEqual(593)
  await panel.getByRole('button', { name: 'Close' }).click(); await expect(panel).toHaveCount(0)
})

for (const [width, height] of [[1200, 800], [820, 520], [360, 640]] as const) test(`a long passage fits into the chat at ${width} x ${height}`, async ({ page }) => {
  await page.setViewportSize({ width, height })
  const asked = await start(page, ['A half is $\\frac{1}{2$ here.', '=== 1 ===\nA half is $\\frac{1}{2}$ here.\n=== END ===']), panel = page.locator('.aka-panel')
  await page.evaluate(() => { const p = document.querySelector('.lesson .explanation p, .lesson p:has(.katex)')!; const r = document.createRange(); r.selectNodeContents(p); getSelection()!.removeAllRanges(); getSelection()!.addRange(r) })
  const pick = page.locator('.explain-pick'); await expect(pick).toBeVisible(); await shot(page, `pick-${width}`)
  if (!await pick.getByRole('button', { name: 'Ask aka' }).count()) {
    await page.evaluate(() => { const p = document.querySelector('.lesson p:has(.katex)')!, r = document.createRange(); r.setStart(p.firstChild!, 0); r.setEndAfter(p.querySelector('[data-tex]')!); getSelection()!.removeAllRanges(); getSelection()!.addRange(r) })
  }
  await pick.getByRole('button', { name: 'Ask aka' }).click(); await expect(panel.locator('.aka-quote .katex')).toBeVisible()
  const fits = async () => {
    const o = await panel.evaluate(p => { const P = p.getBoundingClientRect(); return { out: [...p.querySelectorAll('.aka-list, .aka-quote, footer, form, .msg, .aka-set')].filter(e => { const r = e.getBoundingClientRect(); return r.left < P.left - 1 || r.right > P.right + 1 }).map(e => e.className), foot: p.querySelector('footer')!.getBoundingClientRect().bottom - P.bottom, list: p.querySelector('.aka-list')!.clientHeight, inner: p.querySelector('.aka-list')!.scrollWidth - p.querySelector('.aka-list')!.clientWidth } })
    expect(o.out).toEqual([]); expect(o.foot).toBeLessThanOrEqual(1); expect(o.list).toBeGreaterThan(80); expect(o.inner).toBeLessThanOrEqual(1)
  }
  await fits(); await shot(page, `quote-${width}`)
  await panel.getByLabel('Your question').fill('Why?'); await panel.getByRole('button', { name: 'Send' }).click()
  await expect(panel.locator('.msg:not(.mine) .katex')).toBeVisible(); await expect(panel.locator('.katex-error')).toHaveCount(0)
  expect(asked.map(a => a.mode)).toEqual(['chat', 'repair']); expect(asked[1].context).toContain('\\frac{1}{2$')
  await fits(); await shot(page, `answer-${width}`)
})

for (const [width, height] of [[1280, 800], [820, 1180]] as const) test(`the bar of an exercise has the export and aka as signs at ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height }); await page.goto('/#/new'); await page.getByLabel('Course name').fill('Bar')
  await page.setInputFiles('input[type=file]', [{ name: 'exercise5.pdf', mimeType: 'application/pdf', buffer: readFileSync(join(here, '..', 'samples', 'exercise.pdf')) }])
  await page.getByRole('button', { name: 'Create course' }).click(); await expect(page.getByRole('heading', { name: 'Bar' })).toBeVisible(); await page.getByRole('link', { name: 'Exercises' }).click()
  await page.goto((await page.locator('ul.sheets a.sheet-name').first().getAttribute('href'))!)
  const bar = page.locator('.study > .bar'), pdf = bar.getByRole('button', { name: 'Export as PDF' })
  await expect(pdf).toBeVisible(); expect((await pdf.innerText()).trim()).toBe(''); await expect(page.getByText('Export as PDF', { exact: true })).toHaveCount(0)
  const a = await box(bar.getByRole('button', { name: /^Ask aka/ })); expect(a.x + a.width).toBeLessThanOrEqual(width)
  await bar.getByRole('button', { name: /^Ask aka/ }).click()
  const panel = page.locator('.aka-panel'), p = await box(panel); near(p.x, 14)
  await drag(page, p.x + 200, p.y + 20, p.x + 330, p.y - 20); near((await box(panel)).x, 144); await shot(page, `study-${width}`)
  await panel.getByRole('button', { name: 'Move to the right' }).click(); const r = await box(panel); near(r.x + r.width, width - 14)
  await page.reload(); await expect(pdf).toBeVisible(); await bar.getByRole('button', { name: /^Ask aka/ }).click(); near((await box(panel)).x, r.x)
})
