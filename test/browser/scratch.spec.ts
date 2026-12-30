import { expect, test, type Locator, type Page } from '@playwright/test'
import { join } from 'node:path'

/* The scratchpad under aka: small paper beside the text and the questions. The server is only played here. */
const course = { id: 'c', title: 'Calculus', lang: 'en', moodleKey: null, createdAt: 1, importedAt: 1 }
const plan = { id: 'c', courseId: 'c', topics: [{ id: 't1', title: 'Slopes', summary: 'You know slopes.', sources: [], problems: [] }], model: 'm', at: 1 }
const lesson = { id: 'c/t1', courseId: 'c', sections: [{ kind: 'explanation', text: `${'A slope says how steep it is. '.repeat(90)}\n\nThe end.` }], cards: [], images: [], extras: true, model: 'm', at: 1 }
const quiz = { id: 'q', courseId: 'c', topicId: 't1', title: 'Quiz', questions: [{ type: 'number', q: 'What is 12 times 13?', answer: ['156'], why: '' }], tries: [], model: 'm', at: 1 }
const shot = (page: Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: join(process.env.SHOTS, name + '.png') }) : undefined)
const box = async (l: Locator) => (await l.boundingBox())!
const strokes = (page: Page) => page.evaluate(() => new Promise<number>(done => { const o = indexedDB.open('akademiq-u'); o.onsuccess = () => { const g = o.result.transaction('records').objectStore('records').getAll(); g.onsuccess = () => { o.result.close(); done(g.result.find((r: any) => r.kind === 'ink' && r.id === 's:c:0')?.data.strokes.length ?? 0) } } }))
async function write(page: Page) { const b = await box(page.locator('.pad .surface')); for (const dy of [60, 110]) { await page.mouse.move(b.x + 50, b.y + dy); await page.mouse.down(); await page.mouse.move(b.x + 120, b.y + dy + 25, { steps: 5 }); await page.mouse.move(b.x + 200, b.y + dy, { steps: 5 }); await page.mouse.up() } }

for (const [name, width, height] of [['a computer', 1200, 900], ['a tablet', 820, 1180], ['a phone', 390, 800]] as const) test(`side calculations on ${name}`, async ({ page }) => {
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  await page.setViewportSize({ width, height })
  await page.addInitScript(() => { localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}') })
  await page.route('**/api/**', async r => {
    const url = new URL(r.request().url()), path = url.pathname
    if (path.endsWith('/records')) return r.fulfill({ json: r.request().method() === 'POST' ? r.request().postDataJSON().map((x: any, i: number) => ({ kind: x.kind, id: x.id, rev: 100 + i })) : url.searchParams.get('since') === '0' ? [['course', course], ['plan', plan], ['lesson', lesson], ['quiz', quiz]].map(([kind, data]: any, i) => ({ kind, id: data.id, rev: i + 1, data })) : [] })
    return r.fulfill({ json: path.endsWith('/models') ? [] : {} })
  })
  await page.goto('/#/'); await expect(page.getByText('Calculus').first()).toBeVisible()
  await page.goto('/#/c/c/t/t1'); await expect(page.getByText('The end.')).toBeVisible(); await page.waitForTimeout(400)
  const aka = page.locator('button.aka'), bubble = page.locator('.pad-bubble'), pad = page.locator('.pad')
  const a = await box(aka), b = await box(bubble)
  expect(b.y).toBeGreaterThanOrEqual(a.y + a.height); expect(b.y + b.height).toBeLessThanOrEqual(height - 13); expect(Math.abs(b.x + b.width / 2 - a.x - a.width / 2)).toBeLessThan(1); await shot(page, `pad-bubble-${width}`)
  await bubble.click(); await expect(pad).toBeVisible(); await page.waitForTimeout(300); await write(page); await expect.poll(() => strokes(page)).toBe(2); await shot(page, `pad-open-${width}`)
  if (width > 600) { const p = await box(pad); expect(p.x + p.width).toBeLessThanOrEqual(b.x) }
  await pad.getByRole('button', { name: 'Undo' }).click(); await expect.poll(() => strokes(page)).toBe(1); await pad.getByRole('button', { name: 'Redo' }).click(); await expect.poll(() => strokes(page)).toBe(2)
  // It stays open from page to page, and what was written is there again.
  await page.evaluate(() => { location.hash = '#/c/c/quiz/q' }); await expect(page.getByText('They are graded on this device')).toBeVisible(); await expect(pad).toBeVisible(); await shot(page, `pad-quiz-${width}`)
  await page.reload(); await expect(bubble).toBeVisible(); await expect(pad).toHaveCount(0); await bubble.click(); await expect(pad.getByRole('button', { name: 'Clear the sheet' })).toBeEnabled()
  await pad.getByRole('button', { name: 'Clear the sheet' }).click(); await expect.poll(() => strokes(page)).toBe(0); await pad.getByRole('button', { name: 'Undo' }).click(); await expect.poll(() => strokes(page)).toBe(2)
  await pad.getByRole('button', { name: 'Close' }).click(); await expect(pad).toHaveCount(0)
  // Beside the chat with aka.
  await page.goto('/#/c/c/t/t1'); await aka.click(); await page.locator('.aka-panel').getByRole('button', { name: 'Scratchpad' }).click(); await expect(pad).toBeVisible(); await expect(page.locator('.aka-panel')).toHaveCount(width > 600 ? 1 : 0); await page.waitForTimeout(300); await shot(page, `pad-chat-${width}`)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true); expect(errors).toEqual([])
})
