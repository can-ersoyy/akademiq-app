import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'

const here = dirname(import.meta.filename ?? '.')
const shot = (page: Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: join(process.env.SHOTS, name + '.png') }) : undefined)

async function open(page: Page) {
  await page.goto('/#/new')
  await page.getByLabel('Course name').fill('Typed course')
  await page.setInputFiles('input[type=file]', [{ name: 'exercise5.pdf', mimeType: 'application/pdf', buffer: readFileSync(join(here, '..', 'samples', 'exercise.pdf')) }])
  await page.getByRole('button', { name: 'Create course' }).click()
  await expect(page.getByRole('heading', { name: 'Typed course' })).toBeVisible()
  await page.getByRole('link', { name: 'Exercises' }).click()
  await page.goto((await page.locator('ul.sheets a.sheet-name').first().getAttribute('href'))!)
}

test('an answer is typed with the LaTeX buttons, shown, kept and ready to check', async ({ page }) => {
  await open(page)
  const check = page.getByRole('button', { name: 'Check my work' }), field = page.getByLabel('Your typed answer')
  await expect(page.getByLabel('Your paper').first()).toBeVisible(); await expect(check).toBeDisabled()
  await page.getByRole('button', { name: 'Type', exact: true }).click()
  await expect(field).toBeFocused()
  await page.keyboard.type('So ')
  await page.getByRole('button', { name: 'Fraction' }).click()
  await page.keyboard.type('a+b'); await page.keyboard.press('Tab'); await page.keyboard.type('2'); await page.keyboard.press('Tab'); await page.keyboard.type(' holds.')
  await expect(field).toHaveValue('So $\\frac{a+b}{2}$ holds.')
  await expect(page.getByRole('region', { name: 'Preview of your answer' }).locator('.katex .mfrac')).toBeVisible()
  await expect(check).toBeEnabled()
  await page.keyboard.press('Enter')
  await page.getByRole('button', { name: 'Blocks' }).click()
  await page.getByRole('button', { name: '2 by 2 matrix' }).click()
  await page.keyboard.type('1')
  await expect(page.locator('.typed-view .mtable')).toContainText('1')
  await shot(page, 'desktop')
  const before = await field.inputValue()
  // A click on a preset can be undone like typing.
  await page.keyboard.press('ControlOrMeta+z'); await expect(field).not.toHaveValue(before); await page.keyboard.press('ControlOrMeta+Shift+z'); await expect(field).toHaveValue(before)
  await page.reload()
  // It opens with the keyboard, because the work is there.
  await expect(field).toHaveValue(before)
  await page.getByRole('group', { name: 'How you answer' }).getByRole('button', { name: 'Pen' }).click()
  await expect(field).toHaveCount(0); await expect(check).toBeEnabled(); await expect(page.getByLabel('Your paper').first()).toBeVisible()
  await shot(page, 'pen')
})

test('on a phone the field fits and nothing scrolls sideways', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 780 })
  await open(page)
  await page.getByRole('button', { name: 'My work' }).click()
  await page.getByRole('button', { name: 'Type', exact: true }).click()
  await page.getByRole('button', { name: 'Sum' }).or(page.getByRole('button', { name: 'Square root' })).first().click()
  await page.keyboard.type('x')
  await expect(page.getByLabel('Your typed answer')).toHaveValue('$\\sqrt{x}$')
  await expect(page.getByRole('toolbar', { name: 'Writing tools' })).toHaveCount(0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await expect(page.getByRole('button', { name: 'Check', exact: true })).toBeEnabled(); await page.waitForTimeout(400)
  await expect(page.getByRole('button', { name: 'Preview' })).toBeInViewport({ ratio: 1 })
  await shot(page, 'phone')
})

test('an exam is answered with the keyboard, and the answer can be read afterwards', async ({ page }) => {
  await open(page)
  await expect(page.getByLabel('Your paper').first()).toBeVisible()
  const [, , course, , file] = new URL(page.url()).hash.split('/')
  await page.goto(`/#/c/${course}/x/${file}`)
  await page.getByRole('button', { name: 'Start exam' }).click()
  await page.getByRole('button', { name: 'Type', exact: true }).click()
  await page.keyboard.type('It is $w = 0.8$.')
  await page.getByRole('button', { name: 'Next problem' }).click()
  // The next problem has an answer of its own.
  await expect(page.getByLabel('Your typed answer')).toHaveValue('')
  await page.getByRole('button', { name: 'Hand in' }).click()
  await expect(page.getByText('1 still empty')).toBeVisible()
  await page.getByRole('dialog').getByRole('button', { name: 'Hand in' }).click()
  await page.locator('ul.marks a').first().click()
  await expect(page.locator('.typed-view .katex')).toBeVisible(); await expect(page.getByLabel('Your typed answer')).toHaveCount(0)
  await expect(page.locator('.work-dot')).toHaveCount(0)
  await shot(page, 'exam')
})
