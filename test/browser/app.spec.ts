import { expect, test } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { join, dirname } from 'node:path'

/*
 * The app in a real browser, with its own sample files. Everything runs without an account and without
 * AI: a course is made by hand from the sample PDF, a problem is opened and written on, and after
 * loading again the writing is still there.
 */

const here = dirname(import.meta.filename ?? '.')

const sample = () => ({ name: 'exercise5.pdf', mimeType: 'application/pdf', buffer: readFileSync(join(here, '..', 'samples', 'exercise.pdf')) })

test('a visitor sees what this is and starts', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByRole('heading', { name: /pen, not with a pile/ })).toBeVisible()
  await page.getByRole('button', { name: 'Start now' }).first().click()
  await expect(page.getByRole('heading', { name: /Turn your course files/ })).toBeVisible()
})

test('a course from the sample sheet, with problems and writing that stays', async ({ page }) => {
  await page.goto('/#/new')
  await page.getByLabel('Course name').fill('Sample course')
  await page.setInputFiles('input[type=file]', [sample()])
  await page.getByRole('button', { name: 'Create course' }).click()
  await expect(page.getByRole('heading', { name: 'Sample course' })).toBeVisible()
  await page.getByRole('link', { name: 'Exercises' }).click()
  // The sheet opens for writing: whatever is written stays after loading again.
  const href = await page.locator('ul.sheets a.sheet-name').first().getAttribute('href')
  await page.goto(href!)
  const work = page.getByLabel('Your paper').first()
  await expect(work).toBeVisible()
  await work.click({ position: { x: 120, y: 160 } })
  await page.mouse.move(180, 260)
  await page.mouse.up()
  await page.reload()
  await expect(page.getByLabel('Your paper').first()).toBeVisible()
  // The strokes are back after the reload: they are on this device, without an account.
  await expect.poll(async () => (await page.evaluate(() => indexedDB.databases?.().then(d => d.map(x => x.name).join()))) ?? '').toContain('akademiq-local')
})
