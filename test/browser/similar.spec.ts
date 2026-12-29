import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/* Similar exercises, and choosing the model for one task. The AI is a stand-in, the page is real. */
const here = dirname(import.meta.filename ?? '.')
const shot = (page: Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: join(process.env.SHOTS, name + '.png') }) : undefined)
type Asked = { head: any; images: number }

async function start(page: Page, local = false, wait = 0): Promise<Asked[]> {
  const asked: Asked[] = []
  await page.addInitScript(local => {
    localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}')
    if (local) { localStorage.setItem('akademiq-local', 'bonsai'); Object.defineProperty(navigator, 'gpu', { configurable: true, value: { requestAdapter: async () => ({ features: { has: () => true } }) } }) }
  }, local)
  await page.route('**/api/**', async r => {
    const url = new URL(r.request().url())
    if (url.pathname.endsWith('/ai')) {
      const [head, ...images] = r.request().postData()!.split('\n'), ask = JSON.parse(head)
      asked.push({ head: ask, images: images.length })
      if (ask.base === 'variant') { if (wait) await new Promise(f => setTimeout(f, wait)); return r.fulfill({ json: { text: `=== PROBLEM 1 ===\nTITLE: Fresh numbers\nPOINTS: 4\nCompute $${asked.length + 6} \\cdot 3$ by hand.\n=== SOLUTION 1 ===\nThe secret is out.\n=== END ===`, model: 'played', cut: false } }) }
      return ask.mode === 'hint' ? r.fulfill({ json: { text: 'Think of the slope.', model: 'played' } }) : r.fulfill({ status: 503, json: { error: 'busy', retryAt: Date.now() + 9e6 } })
    }
    if (url.pathname.endsWith('/records')) return r.fulfill({ json: r.request().method() === 'POST' ? r.request().postDataJSON().map((x: any, i: number) => ({ kind: x.kind, id: x.id, rev: Date.now() + i })) : [] })
    return r.fulfill({ json: url.pathname.endsWith('/models') ? [{ id: 'gemini:gemini-pro' }, { id: 'openrouter:some/model:free' }] : url.pathname.endsWith('/limits') ? { limit: { courses: 9, bytes: 1e9 }, used: { courses: 0, bytes: 0 }, ai: { checks: { used: 3, limit: 40 }, writes: { used: 5, limit: 60 } } } : {} })
  })
  await page.goto('/#/new')
  await page.getByLabel('Course name').fill('Maths')
  await page.setInputFiles('input[type=file]', [{ name: 'exercise5.pdf', mimeType: 'application/pdf', buffer: readFileSync(join(here, '..', 'samples', 'exercise.pdf')) }])
  await page.getByRole('button', { name: 'Create course' }).click()
  await expect(page.getByRole('heading', { name: 'Maths' })).toBeVisible()
  await page.getByRole('link', { name: 'Exercises' }).click()
  await page.goto((await page.locator('ul.sheets a.sheet-name').first().getAttribute('href'))!)
  await expect(page.getByLabel('Your paper').first()).toBeAttached()
  return asked
}

test('a similar exercise is made with a chosen model, opens, and leads back to the original', async ({ page }) => {
  await page.setViewportSize({ width: 1340, height: 800 })
  const asked = await start(page), original = page.url()
  await page.waitForTimeout(500); await shot(page, 'header')
  await page.getByRole('button', { name: 'Similar', exact: true }).click()
  const dialog = page.getByRole('dialog', { name: 'Similar exercise' })
  await dialog.getByText('The setup too').click(); await dialog.getByLabel('AI model').selectOption('gemini:gemini-pro'); await page.waitForTimeout(400); await shot(page, 'dialog')
  await dialog.getByRole('button', { name: 'Make exercise' }).click()
  await expect(page.locator('.read')).toContainText('by hand'); await expect(dialog).toHaveCount(0); await expect(page.getByText('The secret is out.')).toHaveCount(0)
  const a = asked.find(x => x.head.base === 'variant')!; expect(a.head).toMatchObject({ twist: 'setup', model: 'gemini:gemini-pro' }); expect(a.images).toBeGreaterThan(0)
  await page.getByRole('button', { name: 'Solution', exact: true }).click(); await expect(page.getByText('The secret is out.')).toBeVisible()
  await page.getByRole('button', { name: 'Similar', exact: true }).click(); await page.waitForTimeout(400); await shot(page, 'versions')
  await page.setViewportSize({ width: 1010, height: 700 }); expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await dialog.getByRole('link', { name: 'Original' }).click(); await expect(dialog).toHaveCount(0); expect(page.url()).toBe(original); 
  // Nothing in the bar lies on top of its neighbour, down to the width where the menu takes over.
  for (const width of [1240, 1100, 1010]) {
    await page.setViewportSize({ width, height: 700 }); await page.waitForTimeout(200); await shot(page, `bar-${width}`)
    expect(await page.evaluate(() => { const b = [...document.querySelectorAll('.study > .bar > *')].map(x => x.getBoundingClientRect()).filter(r => r.width > 0).sort((a, b) => a.left - b.left); return b.every((r, i) => !i || r.left >= b[i - 1].right - 1) }), `${width}`).toBe(true)
  }
})
test('the dialog can be closed while the AI writes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 }); await start(page, false, 1500)
  await page.getByRole('button', { name: 'More', exact: true }).click(); await page.getByRole('button', { name: 'Similar exercise' }).click()
  const dialog = page.getByRole('dialog', { name: 'Similar exercise' })
  await page.waitForTimeout(400); await shot(page, 'similar-phone')
  await dialog.getByRole('button', { name: 'Make exercise' }).click(); await dialog.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.getByText('AI is writing a similar exercise.')).toBeVisible(); const at = page.url()
  await expect(page.getByText('Your similar exercise is ready.')).toBeVisible(); expect(page.url()).toBe(at); await shot(page, 'ready')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByRole('button', { name: 'Open it' }).click(); await expect(page.locator('.read')).toContainText('by hand')
})
test('a third choice beside cloud and device picks the cloud model', async ({ page }) => {
  await page.setViewportSize({ width: 1340, height: 800 }); const asked = await start(page, true)
  await page.getByRole('button', { name: 'Hint', exact: true }).click(); await page.waitForTimeout(400); await shot(page, 'which')
  await page.getByRole('button', { name: /^Choose a model/ }).click()
  const dialog = page.getByRole('dialog', { name: 'Choose a model' })
  await dialog.getByLabel('AI model').selectOption('openrouter:some/model:free'); await page.waitForTimeout(400); await shot(page, 'choose')
  await dialog.getByRole('button', { name: 'Use this model' }).click()
  await expect(page.getByText('Think of the slope.')).toBeVisible(); await expect(dialog).toHaveCount(0)
  expect(asked.find(x => x.head.mode === 'hint')!.head.model).toBe('openrouter:some/model:free')
})
