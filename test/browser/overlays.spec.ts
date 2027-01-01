import { expect, test, type Page } from '@playwright/test'

/* Dialogs, menus and the page behind them. */
const make = async (page: Page, names: string[]) => {
  await page.goto('/')
  await page.getByRole('button', { name: 'Start now' }).first().click()
  for (const name of names) {
    await page.goto('/#/new')
    await page.getByLabel('Course name').fill(name)
    await page.getByRole('button', { name: 'Create course' }).click()
    await expect(page.getByRole('heading', { name })).toBeVisible()
  }
  await page.goto('/#/')
}

test('a dialog keeps the focus, the page and what was typed', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 420 })
  await make(page, ['Algebra', 'Biology', 'Control', 'Dynamics'])
  const dialog = page.getByRole('dialog'), options = page.getByRole('button', { name: 'Options for Algebra' })
  await options.scrollIntoViewIfNeeded()
  const before = await page.evaluate(() => scrollY); expect(before).toBeGreaterThan(0)
  await options.click()
  await expect(dialog).toBeVisible()
  expect(await page.evaluate(() => scrollY)).toBe(before)

  // Selecting text and letting go outside is not a click outside.
  const box = (await dialog.getByLabel('Name').boundingBox())!
  await page.mouse.move(box.x + 20, box.y + box.height / 2); await page.mouse.down(); await page.mouse.move(box.x + 60, 8, { steps: 4 }); await page.mouse.up()
  await expect(dialog).toBeVisible()

  // Tab stays inside.
  for (let i = 0; i < 12; i++) { await page.keyboard.press('Tab'); expect(await page.evaluate(() => !!document.activeElement?.closest('[role=dialog]'))).toBe(true) }

  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(options).toBeFocused()
  expect(await page.evaluate(() => scrollY)).toBe(before)

  await options.click(); await expect(dialog).toBeVisible()
  await page.mouse.click(195, 8)
  await expect(dialog).toHaveCount(0)
})

for (const width of [320, 390, 1280]) test(`nothing is wider than the page at ${width}`, async ({ page }) => {
  await page.setViewportSize({ width, height: 740 })
  await make(page, ['Donaudampfschifffahrtsgesellschaftskapitänsmützen'])
  const fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  for (const at of ['#/', '#/new', '#/new/topic', '#/settings', '#/inbox', '#/analytics', '#/nowhere']) {
    await page.goto(`/${at}`); await expect(page.locator('main').first()).toBeVisible(); expect(await fits(), at).toBe(true)
  }
  await page.goto('/#/'); await page.locator('.courses a, .pocket-courses a').first().click()
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible(); expect(await fits(), 'course').toBe(true)
})
