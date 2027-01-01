import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'

const here = dirname(import.meta.filename ?? '.')

test('on a phone a problem can be solved on paper: done in one tap, a photo goes onto the work page', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/#/new')
  await page.getByLabel('Course name').fill('Paper course')
  await page.setInputFiles('input[type=file]', [{ name: 'exercise5.pdf', mimeType: 'application/pdf', buffer: readFileSync(join(here, '..', 'samples', 'exercise.pdf')) }])
  await page.getByRole('button', { name: 'Create course' }).click()
  await expect(page.getByRole('heading', { name: 'Paper course' })).toBeVisible()
  await page.getByRole('link', { name: 'Exercises' }).click()
  await page.goto((await page.locator('ul.sheets a.sheet-name').first().getAttribute('href'))!)
  const bar = page.getByRole('group', { name: 'Solving on paper' }), check = page.getByRole('button', { name: 'Check', exact: true })
  await expect(bar).toBeVisible(); await expect(check).toBeDisabled()
  for (const b of await bar.getByRole('button').all()) { await expect(b).toBeInViewport({ ratio: 1 }); expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44) }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, 'paper-bar.png') })
  await bar.getByRole('button', { name: 'Mark done' }).click()
  await expect(bar.getByRole('button', { name: 'Done' })).toHaveAttribute('aria-pressed', 'true')
  await bar.getByRole('button', { name: 'Solution' }).click()
  await expect(bar.getByRole('button', { name: 'Solution' })).toHaveAttribute('aria-pressed', 'true')
  await bar.getByRole('button', { name: 'Solution' }).click()
  const png = await page.evaluate(() => { const c = document.createElement('canvas'); c.width = 300; c.height = 400; c.getContext('2d')!.fillRect(20, 20, 100, 100); return c.toDataURL().split(',')[1] })
  await page.getByLabel('Photo of your paper').setInputFiles({ name: 'paper.png', mimeType: 'image/png', buffer: Buffer.from(png, 'base64') })
  await expect(page.getByRole('button', { name: 'My work' })).toHaveAttribute('aria-pressed', 'true')
  await expect(check).toBeEnabled()
  await page.getByRole('button', { name: 'Problem', exact: true }).first().click()
  await expect(bar).toHaveCount(0)
  await page.setViewportSize({ width: 900, height: 1200 })
  await expect(page.locator('.phone-bottom')).toHaveCount(0)
})
