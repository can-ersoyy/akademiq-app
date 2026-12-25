import { expect, test, type Locator, type Page } from '@playwright/test'

/* The floating windows are resized at their edges and corners. The server is only played here. */
const course = { id: 'c', title: 'Calculus', lang: 'en', moodleKey: null, createdAt: 1, importedAt: 1, ai: false }
const plan = { id: 'c', courseId: 'c', topics: [{ id: 't1', title: 'Slopes', summary: 'You know slopes.', sources: [], problems: [] }], model: 'm', at: 1 }
const lesson = { id: 'c/t1', courseId: 'c', sections: [{ kind: 'explanation', text: 'The slope is important here.\n\nIt says how steep a line is.' }], cards: [], images: [], extras: true, model: 'm', at: 1 }
const results = Array.from({ length: 9 }, (_, i) => ({ title: `Slope ${i}`, url: `https://example.org/${i}`, snippet: 'A slope says how steep a line is. '.repeat(3), domain: 'example.org' }))

async function start(page: Page) {
  await page.addInitScript(() => { localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}') })
  await page.route('**/api/**', async r => {
    const url = new URL(r.request().url()), path = url.pathname
    if (path.endsWith('/websearch')) return r.fulfill({ json: { query: '', provider: 'ddg', results } })
    if (path.endsWith('/ai')) return r.fulfill({ json: { text: 'How steep a line is. '.repeat(60), model: 'played' } })
    if (path.endsWith('/records')) {
      if (r.request().method() === 'POST') return r.fulfill({ json: r.request().postDataJSON().map((x: any, i: number) => ({ kind: x.kind, id: x.id, rev: 100 + i })) })
      return r.fulfill({ json: url.searchParams.get('since') === '0' ? [['course', course], ['plan', plan], ['lesson', lesson]].map(([kind, data]: any, i) => ({ kind, id: data.id, rev: i + 1, data })) : [] })
    }
    return r.fulfill({ json: path.endsWith('/models') ? [] : {} })
  })
  await page.goto('/#/')
  await expect(page.getByText('Calculus').first()).toBeVisible()
  await page.goto('/#/c/c/t/t1')
  await expect(page.getByText('It says how')).toBeVisible()
  await page.waitForTimeout(400)
}
async function pick(page: Page, button: string) {
  await page.evaluate(() => { const n = [...document.querySelectorAll('.lesson p')].find(p => p.textContent!.includes('The slope'))!.firstChild!; getSelection()!.setBaseAndExtent(n, 4, n, 9) })
  await page.locator('.explain-pick').getByRole('button', { name: button, exact: true }).click()
}
const box = async (l: Locator) => (await l.boundingBox())!
/** Drags the middle of a handle. */
async function drag(page: Page, card: Locator, edge: string, dx: number, dy: number) {
  const h = await box(card.locator(`.resize.${edge}`)), x = h.x + h.width / 2, y = h.y + h.height / 2
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + dx, y + dy, { steps: 5 }); await page.mouse.up()
}
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1.5)

for (const easier of [false, true]) for (const [button, name] of [['Explain', /^Explanation/], ['Fix', 'Fix this passage'], ['Web', 'Web search']] as const) test(`the ${button} card is resized${easier ? ' in the easier reading mode' : ''}`, async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 })
  await start(page)
  if (easier) await page.evaluate(() => { document.documentElement.dataset.read = 'easier' })
  await pick(page, button)
  const card = page.getByRole('dialog', { name })
  await expect(card).toBeVisible()
  await page.waitForTimeout(500)
  const a = await box(card)
  // All of it is on the screen from the start, or its handles could not be reached.
  expect(a.x + a.width).toBeLessThanOrEqual(1192); expect(a.y + a.height).toBeLessThanOrEqual(893)
  await drag(page, card, 'se', 80, 60)
  await expect(card).toBeVisible()
  const b = await box(card)
  near(b.x, a.x); near(b.y, a.y); near(b.width, a.width + 80); near(b.height, Math.min(a.height + 60, 892 - a.y))
  await drag(page, card, 'w', -50, 30)
  const c = await box(card)
  near(c.x, b.x - 50); near(c.width, b.width + 50); near(c.height, b.height)
  await drag(page, card, 'se', 3000, 3000)
  const d = await box(card)
  near(d.x + d.width, 1192); near(d.y + d.height, 892)
  await drag(page, card, 'se', -3000, -3000)
  const e = await box(card)
  expect(e.width).toBeGreaterThan(250); expect(e.height).toBeGreaterThan(130)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/${button}-${easier}.png` })
  // What does not fit is still scrolled inside.
  if (button !== 'Fix') { await card.locator('.explain-text').first().hover(); await page.mouse.wheel(0, 200); await expect.poll(() => card.locator('.explain-text').first().evaluate(x => x.scrollTop)).toBeGreaterThan(0) }
  if (button === 'Explain') { await page.mouse.click(5, 895); await expect(card).toHaveCount(0) }
})

test('aka keeps its size, on both sides', async ({ page }) => {
  await page.setViewportSize({ width: 1200, height: 900 })
  await start(page)
  const panel = page.locator('.aka-panel'), bubble = page.locator('button.aka')
  await bubble.click()
  const a = await box(panel)
  await drag(page, panel, 'nw', -100, -40)
  const b = await box(panel)
  near(b.x, a.x - 100); near(b.y, a.y - 40); near(b.width, a.width + 100); near(b.height, a.height + 40)
  if (process.env.SHOTS) await page.screenshot({ path: `${process.env.SHOTS}/aka.png` })
  await page.reload()
  await bubble.click()
  const c = await box(panel)
  near(c.x, b.x); near(c.y, b.y); near(c.width, b.width); near(c.height, b.height)
  // On the left it is the same window, resized at its other side.
  await panel.getByRole('button', { name: 'Close' }).click()
  await bubble.focus(); await page.keyboard.press('ArrowLeft')
  await bubble.click()
  const d = await box(panel)
  near(d.x, 14); near(d.width, b.width)
  await drag(page, panel, 'e', 70, 0)
  near((await box(panel)).width, b.width + 70); near((await box(panel)).x, 14)
  // As small as it gets, there is still room for the messages.
  await drag(page, panel, 'ne', -3000, 3000)
  near((await box(panel)).width, 320); near((await box(panel)).height, 420)
  expect((await box(panel.locator('.aka-list'))).height).toBeGreaterThan(80)
  // A smaller window takes it along, and a phone gets its sheet.
  await page.setViewportSize({ width: 620, height: 500 })
  const e = await box(panel)
  expect(e.x).toBeGreaterThanOrEqual(8); expect(e.x + e.width).toBeLessThanOrEqual(612); expect(e.y).toBeGreaterThanOrEqual(8); expect(e.y + e.height).toBeLessThanOrEqual(492)
  await page.setViewportSize({ width: 360, height: 740 })
  await page.waitForTimeout(300)
  const f = await box(panel)
  near(f.x, 0); near(f.width, 360); near(f.y + f.height, 740)
  await expect(panel.locator('.resize')).toHaveCount(0)
})
