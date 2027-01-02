import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from '@playwright/test'

/* A course from its website: the files are found, chosen, loaded and sorted into a course. The server is only played here. */
const pdf = readFileSync(join(import.meta.dirname, '../samples/exercise.pdf'))
const html = `<title>Group - Vision</title><h1>University</h1><h1>Vision</h1><p>${'About images. '.repeat(40)}</p><h2>Lectures</h2><a href="/m/lecture1.pdf" title="lecture1.pdf (1.4 MB)">Chapter 1: ${'A long name about cameras '.repeat(4)}</a>
<h2>Exercises</h2><a href="/m/ex01.pdf">Exercise 1</a><a href="/m/ex01_solution.pdf">Solution 1</a><a href="/m/locked.pdf">Exercise 2</a><h4>News</h4><a href="/m/news.pdf">ten papers</a>`
for (const phone of [false, true]) test(`a course is made from its website${phone ? ', on a phone' : ''}`, async ({ page }) => {
  if (phone) await page.setViewportSize({ width: 360, height: 740 })
  const got: string[] = []
  await page.addInitScript(() => { localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}') })
  await page.route('**/api/**', async r => {
    const url = new URL(r.request().url()), path = url.pathname
    if (path.endsWith('/page')) {
      const d = r.request().postDataJSON()
      if (!d.file) return r.fulfill({ body: html, contentType: 'application/octet-stream', headers: { 'X-Page-Url': d.url } })
      got.push(d.url.split('/').pop())
      // Each one a little different, or they would be one file.
      return d.url.includes('locked') ? r.fulfill({ status: 502, json: { error: 'nofile' } }) : r.fulfill({ body: Buffer.concat([pdf, Buffer.from(`\n%${d.url}`)]), contentType: 'application/octet-stream' })
    }
    if (path.endsWith('/limits')) return r.fulfill({ json: { limit: { courses: 9, bytes: 1e9 }, used: { courses: 0, bytes: 0 } } })
    if (path.endsWith('/records')) return r.fulfill({ json: r.request().method() === 'POST' ? r.request().postDataJSON().map((x: any, i: number) => ({ kind: x.kind, id: x.id, rev: 100 + i })) : [] })
    return r.fulfill({ json: path.endsWith('/models') ? [] : {} })
  })
  await page.goto('/#/new/link')
  await page.getByLabel(/course website address/).fill('uni.example.org/vision')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.getByLabel('Course name')).toHaveValue('Vision')
  await expect(page.getByText('5 files on 1 page')).toBeVisible()
  await expect(page.getByRole('checkbox', { name: /ten papers/ })).not.toBeChecked()
  await page.screenshot({ path: test.info().outputPath('found.png'), fullPage: true })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await page.getByRole('button', { name: 'Get 4 files' }).click()
  const box = page.getByRole('dialog')
  await expect(box.getByText('Vision', { exact: true })).toBeVisible()
  expect(got.sort()).toEqual(['ex01.pdf', 'ex01_solution.pdf', 'lecture1.pdf', 'locked.pdf'])
  await expect(page.getByText('Exercise 2: it needs a sign-in')).toBeVisible()
  await box.getByText(/Write the course with AI/).click()
  await box.getByRole('button', { name: 'Create course' }).click()
  await expect(box.getByText(/3 new files/)).toBeVisible({ timeout: 30_000 })
  await box.getByRole('button', { name: 'Check the sorting' }).click()
  await expect(page.getByText('ex01_solution', { exact: false }).first()).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('sorted.png'), fullPage: true })
})
