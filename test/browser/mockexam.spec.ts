import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'

/* A mock exam about chosen topics, from existing questions and with new ones. The server and the AI are only played here. */
const shot = (page: Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: join(process.env.SHOTS, name + '.png'), fullPage: true }) : undefined)
const course = { id: 'c', title: 'Machine learning', lang: 'en', moodleKey: null, createdAt: 1, importedAt: 1, ai: false }
const topic = (id: string, title: string, problems: string[]) => ({ id, title, summary: `About ${title}.`, sources: [], problems })
const plan = { id: 'c', courseId: 'c', topics: [topic('t1', 'Bayes', ['e/1']), topic('t2', 'Kernels', ['e/2', 'e/3']), topic('t3', 'Trees', [])], model: 'm', at: 1 }
const exam = { id: 'e', courseId: 'c', path: 'SS22.pdf', name: 'SS22.pdf', folder: '', order: 1, sha: 'x', size: 1, mime: 'application/pdf', category: 'exam', forId: null, sortedByHand: true, bands: [], splitByHand: true, markers: [1, 2, 3].map(i => ({ id: `${i}`, label: `${i}`, title: `Question ${i}`, points: 10, page: 1, y: i / 5 })) }
const typeset = [1, 2, 3].map(i => ({ id: `e/${i}`, courseId: 'c', sha: 'x', solutionSha: '', text: `The old question number ${i} about something.`, solution: '', images: [], doubt: false, model: 'm', at: 1 }))

async function start(page: Page, past = true) {
  const asked: any[] = []
  await page.addInitScript(() => { localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}') })
  const seed: [string, any][] = [['course', course], ['plan', plan], ...(past ? [['file', exam], ...typeset.map(t => ['typeset', t])] as [string, any][] : [])]
  await page.route('**/api/**', async r => {
    const url = new URL(r.request().url()), path = url.pathname
    if (path.endsWith('/ai')) { const ask = JSON.parse(r.request().postData()!.split('\n')[0]); asked.push(ask); return r.fulfill({ json: { text: [1, 2, 3].map(i => `=== PROBLEM ${i} ===\nTITLE: Fresh ${i}\nPOINTS: 10\nThe new question number ${i}.\n=== SOLUTION ${i} ===\nSolved.`).join('\n') + '\n=== END ===', model: 'played', cut: false } }) }
    if (path.endsWith('/records')) return r.fulfill({ json: r.request().method() === 'POST' ? r.request().postDataJSON().map((x: any, i: number) => ({ kind: x.kind, id: x.id, rev: 100 + i })) : url.searchParams.get('since') === '0' ? seed.map(([kind, data], i) => ({ kind, id: data.id, rev: i + 1, data })) : [] })
    return r.fulfill({ json: path.endsWith('/models') ? [{ id: 'gemini:gemini-pro' }, { id: 'openrouter:some/model:free' }] : {} })
  })
  await page.goto('/#/')
  await expect(page.getByText('Machine learning').first()).toBeVisible()
  await page.goto('/#/c/c/exams')
  await page.getByRole('button', { name: 'Make a mock exam' }).click()
  return asked
}

for (const phone of [false, true]) test(`existing questions about one topic become an exam${phone ? ', on a phone' : ''}`, async ({ page }) => {
  if (phone) await page.setViewportSize({ width: 360, height: 740 })
  const asked = await start(page), make = page.getByRole('button', { name: 'Make the exam' })
  await expect(make).toBeDisabled()
  await page.getByRole('checkbox', { name: /^Trees/ }).check(); await expect(make).toBeDisabled(); await page.getByRole('checkbox', { name: /^Trees/ }).uncheck()
  await page.getByRole('checkbox', { name: /^Kernels/ }).check(); await shot(page, phone ? 'reuse-phone' : 'reuse')
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await make.click(); await expect(page.getByText('The mock exam is ready, with 2 questions.')).toBeVisible()
  await page.getByRole('link', { name: 'Open it' }).click(); await expect(page.locator('.read')).toContainText('old question number 2'); expect(asked).toHaveLength(0)
})

test('AI writes new questions about the chosen topics, in the style of the past exams', async ({ page }) => {
  const asked = await start(page)
  await page.getByText('New questions written by AI').click(); await page.getByRole('checkbox', { name: 'Kernels' }).check(); await page.getByLabel('Number of questions').selectOption('3'); await shot(page, 'new')
  await page.getByRole('button', { name: 'Write the exam' }).click(); await expect(page.getByText('The mock exam is ready, with 3 questions.')).toBeVisible()
  expect(asked).toHaveLength(1); expect(asked[0]).toMatchObject({ mode: 'practice', base: 'exam' }); expect(asked[0].context).toContain('old question number 2'); expect(asked[0].context).not.toContain('old question number 1')
  await page.getByRole('link', { name: 'Open it' }).click(); await expect(page.locator('.read')).toContainText('new question number 1')
})

test('a course without past exams gets one too', async ({ page }) => {
  await start(page, false)
  await expect(page.getByRole('link', { name: 'Mock exams' })).toBeVisible()
  await page.getByText('New questions written by AI').click(); await page.getByRole('button', { name: 'Select all' }).click(); await page.getByLabel('Number of questions').selectOption('3')
  await page.getByRole('button', { name: 'Write the exam' }).click(); await expect(page.getByText('The mock exam is ready')).toBeVisible()
})

test('the chosen model writes the questions, also the own chatbot', async ({ page }) => {
  const asked = await start(page)
  await page.getByText('New questions written by AI').click(); await page.getByRole('checkbox', { name: 'Kernels' }).check(); await page.getByLabel('Number of questions').selectOption('3')
  const model = page.getByLabel('AI model'); await model.selectOption('gemini:gemini-pro')
  await page.getByRole('button', { name: 'Write the exam' }).click(); await expect(page.getByText('The mock exam is ready')).toBeVisible()
  expect(asked).toHaveLength(1); expect(asked[0].model).toBe('gemini:gemini-pro')
  await model.selectOption({ label: 'My own chatbot (copy and paste)' }); await page.getByRole('button', { name: 'Write the exam' }).click()
  await expect(page.getByRole('dialog')).toBeVisible(); expect(asked).toHaveLength(1)
})
