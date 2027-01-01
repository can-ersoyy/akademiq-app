import { expect, test } from '@playwright/test'
import { join } from 'node:path'

test('a phone has the pocket home and a tab bar, wider screens are as before', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await page.goto('/'); await page.getByRole('button', { name: 'Start now' }).first().click()
  for (const name of ['Analysis and a rather long name of a course that has to wrap', 'Algebra', 'Physics', 'Logic']) {
    await page.goto('/#/new'); await page.getByLabel('Course name').fill(name); await page.getByRole('button', { name: 'Create course' }).click()
    await expect(page.getByRole('heading', { name })).toBeVisible()
  }
  await page.goto('/#/')
  const bar = page.getByRole('navigation', { name: 'Tab bar' }), fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  await expect(page.locator('a.pocket-hero')).toBeVisible()
  for (const b of await bar.locator('a, button').all()) { await expect(b).toBeInViewport({ ratio: 1 }); expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44) }
  expect(await fits()).toBe(true)
  const shot = (n: string) => (process.env.SHOTS ? page.screenshot({ path: join(process.env.SHOTS, n + '.png') }) : undefined)
  await shot('pocket-360')
  await page.evaluate(() => scrollTo({ top: 1e6, behavior: 'instant' }))
  const add = (await page.getByRole('button', { name: 'Add course' }).boundingBox())!
  expect(add.y + add.height).toBeLessThanOrEqual((await bar.boundingBox())!.y)
  await shot('pocket-360-end')
  await bar.getByRole('button', { name: 'Search' }).click()
  await expect(page.getByRole('combobox', { name: 'Search and jump' })).toBeVisible()
  await page.keyboard.press('Escape')
  for (const [tab, heading] of [['Today', 'Today'], ['Inbox', 'Inbox']]) {
    await bar.getByRole('link', { name: tab }).click()
    await expect(page.getByRole('heading', { name: heading, level: 1 })).toBeVisible()
    await expect(bar.getByRole('link', { name: tab })).toHaveAttribute('aria-current', 'page'); expect(await fits()).toBe(true)
  }
  await page.setViewportSize({ width: 1024, height: 768 }); await page.goto('/#/')
  await expect(page.locator('ul.courses')).toBeVisible(); await expect(bar).toHaveCount(0); await expect(page.locator('.pocket')).toHaveCount(0)
  expect(await fits()).toBe(true)
  await shot('home-1024')
})
