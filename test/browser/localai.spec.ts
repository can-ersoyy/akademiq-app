import { expect, test, type Page } from '@playwright/test'

/* The question that appears when the AI on this device repeats itself. The model is a stand-in, the page is real. */
const at = 1, course = { id: 'c', title: 'Calculus', lang: 'en', createdAt: at, importedAt: at }, plan = { id: 'c', courseId: 'c', model: 'x', at, known: [], topics: [{ id: 't1', title: 'Derivatives', summary: 'Slopes.', sources: [], problems: [] }] }
const lesson = { id: 'c/t1', courseId: 'c', model: 'x', at, images: [], cards: [], sections: [{ kind: 'idea', text: 'About slopes.' }, { kind: 'explanation', text: 'The gradient points uphill. The end.' }] }
const worker = `let n = 0; onmessage = e => { const m = e.data; if (m.load) postMessage({ ready: true, window: m.window }); else postMessage(m.again ? { ask: m.ask, answer: 'A second and better local answer.' } : { ask: m.ask, answer: 'It is the slope of the tangent line. '.repeat(20) }) }`

async function start(page: Page) {
  await page.addInitScript(() => {
    localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}'); localStorage.setItem('akademiq-local', 'bonsai'); localStorage.setItem('akademiq-local-choice', 'device')
    Object.defineProperty(navigator, 'gpu', { configurable: true, value: { requestAdapter: async () => ({ features: { has: () => true } }) } })
  })
  await page.route('**/static/bit.worker-*.js', r => r.fulfill({ contentType: 'text/javascript', body: worker }))
  await page.route('**/api/**', async r => {
    const url = new URL(r.request().url())
    if (url.pathname.endsWith('/ai')) return r.fulfill({ json: { text: 'An answer from the cloud.', model: 'played' } })
    if (url.pathname.endsWith('/records')) return r.fulfill({ json: r.request().method() === 'POST' ? r.request().postDataJSON().map((x: any, i: number) => ({ kind: x.kind, id: x.id, rev: 100 + i })) : url.searchParams.get('since') === '0' ? [['course', course], ['plan', plan], ['lesson', lesson]].map(([kind, data]: any, i) => ({ kind, id: data.id, rev: i + 1, data })) : [] })
    return r.fulfill({ json: url.pathname.endsWith('/models') ? [] : {} })
  })
  await page.goto('/#/'); await expect(page.getByText('Calculus').first()).toBeVisible()
  await page.goto('/#/c/c/t/t1'); await expect(page.getByText('The end.')).toBeVisible()
  await page.evaluate(() => { const w = document.createTreeWalker(document.querySelector('.explanation [data-rich]')!, NodeFilter.SHOW_TEXT); for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) { const i = n.data.indexOf('gradient'); if (i >= 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 8); getSelection()!.removeAllRanges(); getSelection()!.addRange(r); return } } })
  await page.locator('.explain-button').click()
  await expect(page.getByRole('dialog', { name: 'The AI on this device got stuck' })).toBeVisible()
}

test('the cloud takes over, and the card stays open', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 }); await start(page)
  await page.waitForTimeout(400); await page.screenshot({ path: 'test-results/loop-phone.png' })
  expect(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth)).toBe(false)
  await page.getByRole('button', { name: /^Use cloud AI/ }).click()
  await expect(page.locator('.explain-card')).toContainText('An answer from the cloud.')
})
test('the local AI tries again', async ({ page }) => {
  await start(page); await page.waitForTimeout(400); await page.screenshot({ path: 'test-results/loop.png' })
  await page.getByRole('button', { name: /^Retry with local AI/ }).click()
  await expect(page.locator('.explain-card')).toContainText('A second and better local answer.')
})
for (const how of ['Cancel', 'Close']) test(`${how} says why there is no answer`, async ({ page }) => {
  await start(page)
  await page.getByRole('dialog', { name: 'The AI on this device got stuck' }).getByRole('button', { name: how, exact: true }).click()
  await expect(page.getByRole('dialog', { name: 'The AI on this device got stuck' })).toHaveCount(0)
  await expect(page.locator('.explain-card')).toContainText('kept repeating itself')
})
