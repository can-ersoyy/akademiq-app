import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test, type Page } from '@playwright/test'

/* A figure that the AI cut out wrongly gets another cut and another size, which stay after loading again. */
const pdf = readFileSync(join(import.meta.dirname, '..', 'samples', 'exercise.pdf')).toString('base64')
const text = 'Before the picture.\n\n![A picture](fig:1:200,300,400,600)\n\nAfter the picture.'
async function open(page: Page, archived = false) {
  await page.goto('/#/')
  await page.waitForFunction(async () => (await indexedDB.databases()).some(d => d.name === 'akademiq-local'))
  await page.evaluate(async ([pdf, text, archived]) => {
    const d = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('akademiq-local'); q.onsuccess = () => r(q.result) }), tx = d.transaction(['records', 'blobs'], 'readwrite')
    const put = (kind: string, data: any) => tx.objectStore('records').put({ key: `${kind}:${data.id}`, kind, id: data.id, courseId: data.courseId ?? '', data, rev: 0, dirty: 1 })
    put('course', { id: 'c', title: 'Calculus', lang: 'en', moodleKey: null, createdAt: 1, importedAt: 1, ai: false, ...(archived ? { archived: 1 } : {}) })
    put('plan', { id: 'c', courseId: 'c', topics: [{ id: 't1', title: 'Slopes', summary: 'You know slopes.', sources: [], problems: [] }], model: 'm', at: 1 })
    put('lesson', { id: 'c/t1', courseId: 'c', sections: [{ kind: 'explanation', text }], cards: [], images: [{ sha: 's1', page: 1 }], extras: true, model: 'm', at: 1 })
    tx.objectStore('blobs').put(new Blob([Uint8Array.from(atob(pdf as string), c => c.charCodeAt(0))], { type: 'application/pdf' }), 's1')
    await new Promise(r => { tx.oncomplete = r }); d.close()
  }, [pdf, text, archived] as const)
  await page.goto('/#/c/c/t/t1'); await page.reload()
  await expect(page.locator('.fig canvas')).toHaveAttribute('style', /aspect-ratio/)
}
const ratio = (page: Page) => page.locator('.fig canvas').evaluate((c: HTMLCanvasElement) => c.width / c.height)

for (const touch of [false, true]) test.describe(touch ? 'on a phone' : 'on a computer', () => {
  test.use(touch ? { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true } : {})
  test('a figure gets another cut and another size', async ({ page }) => {
    await open(page)
    const fig = page.locator('.fig'), before = await ratio(page)
    await fig.scrollIntoViewIfNeeded(); await fig.hover()
    await page.screenshot({ path: test.info().outputPath('figure.png') })
    // The size: dragged at the corner, it grows on both sides.
    const wide = (await fig.boundingBox())!.width, knob = (await page.locator('.fig-size').boundingBox())!, x = knob.x + knob.width / 2, y = knob.y + knob.height / 2
    await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 30, y, { steps: 4 }); await page.mouse.up()
    await expect.poll(async () => Math.abs((await fig.boundingBox())!.width - wide - 60)).toBeLessThan(6)
    // The cut: the lower right corner of the frame.
    await page.getByRole('button', { name: 'Change what is cut out' }).click()
    const card = page.getByRole('dialog'), frame = card.locator('.crop-box'), sheet = (await card.locator('.crop-page').boundingBox())!
    await expect(frame).toBeVisible(); await page.waitForTimeout(500)
    const now = (await card.locator('.crop-page').boundingBox())!, se = (await card.locator('.crop-edge.se').boundingBox())!, was = (await frame.boundingBox())!
    expect(sheet).toBeTruthy(); expect(now.y + now.height).toBeLessThanOrEqual(page.viewportSize()!.height)
    await page.mouse.move(se.x + 18, se.y + 18); await page.mouse.down(); await page.mouse.move(se.x + 18, se.y + 18 + now.height * 0.3, { steps: 5 }); await page.mouse.up()
    expect(Math.abs((await frame.boundingBox())!.height - was.height - now.height * 0.3)).toBeLessThan(3)
    await page.screenshot({ path: test.info().outputPath('frame.png') })
    await card.getByRole('button', { name: 'Save' }).click(); await expect(card).toHaveCount(0)
    await expect.poll(() => ratio(page)).toBeLessThan(before * 0.6)
    await page.screenshot({ path: test.info().outputPath('after.png') })
    const cut = await ratio(page), size = (await fig.boundingBox())!.width
    await page.reload(); await expect(page.locator('.fig canvas')).toHaveAttribute('style', /aspect-ratio/)
    await expect.poll(async () => Math.abs((await ratio(page)) - cut)).toBeLessThan(0.02); expect(Math.abs((await fig.boundingBox())!.width - size)).toBeLessThan(2)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
    await fig.hover(); await page.getByRole('button', { name: 'Change what is cut out' }).click(); await card.getByRole('button', { name: 'Back to the original' }).click()
    await expect.poll(async () => Math.abs((await ratio(page)) - before)).toBeLessThan(0.02)
  })
})
test('an archived course cannot be changed', async ({ page }) => { await open(page, true); await expect(page.locator('.fig-crop')).toHaveCount(0) })
