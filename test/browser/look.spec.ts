import { expect, test } from '@playwright/test'

/* The two designs: the choice counts at once, is there before the app starts, and leaves the classic one as it was. */
const look = () => document.documentElement.dataset.look
test('the studio design is chosen in the settings, stays after loading again and can be left', async ({ page }) => {
  await page.goto('/#/settings')
  const designs = page.getByRole('radiogroup', { name: 'Design' }), classic = designs.getByRole('radio', { name: /Classic/ }), studio = designs.getByRole('radio', { name: /Studio/ })
  await expect(classic).toHaveAttribute('aria-checked', 'true')
  const before = await page.evaluate(() => { const s = getComputedStyle(document.documentElement); return [s.fontFamily, s.backgroundColor] })
  await studio.click()
  await expect(studio).toHaveAttribute('aria-checked', 'true'); expect(await page.evaluate(look)).toBe('studio')
  await expect.poll(() => page.evaluate(() => getComputedStyle(document.documentElement).fontFamily)).toContain('Lexend')
  // Every theme goes with it.
  await page.getByRole('radio', { name: 'Dark' }).click(); expect(await page.evaluate(look)).toBe('studio')
  await page.getByRole('radio', { name: 'Light', exact: true }).click()
  // Without the program itself, only boot.js runs: the look is there before anything is drawn.
  await page.route('**/static/*.js', r => r.abort())
  await page.goto('/?again#/settings', { waitUntil: 'commit' }); await page.waitForFunction(() => document.documentElement.dataset.look)
  expect(await page.evaluate(look)).toBe('studio')
  await page.unroute('**/static/*.js'); await page.goto('/#/settings')
  await classic.click(); expect(await page.evaluate(look)).toBe('classic')
  expect(await page.evaluate(() => { const s = getComputedStyle(document.documentElement); return [s.fontFamily, s.backgroundColor] })).toEqual(before)
})
for (const width of [1100, 360]) test(`no page of the studio design is wider than ${width} pixels`, async ({ page }) => {
  await page.setViewportSize({ width, height: 740 })
  await page.addInitScript(() => localStorage.setItem('akademiq-theme', '{"theme":"dark","design":"studio"}'))
  for (const at of ['welcome', 'settings', 'new', 'inbox', 'daily', 'analytics']) {
    await page.goto(`/#/${at}`); await expect(page.locator('h1').first()).toBeAttached()
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), at).toBeLessThanOrEqual(0)
  }
})
