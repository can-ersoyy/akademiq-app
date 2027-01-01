import { expect, test } from '@playwright/test'
import { join } from 'node:path'

/* Choosing how hard new problems and quizzes should be, and seeing it afterwards. The AI is only played here. */
const course = { id: 'c', title: 'Calculus', lang: 'en', moodleKey: null, createdAt: 1, importedAt: 1, ai: false, web: false }
const plan = { id: 'c', courseId: 'c', topics: [{ id: 't1', title: 'Slopes', summary: 'You know slopes.', sources: [], problems: [] }], model: 'm', at: 1 }
const lesson = { id: 'c/t1', courseId: 'c', sections: [{ kind: 'explanation', text: 'The slope is important.' }], cards: [], images: [], extras: true, model: 'm', at: 1 }
const old = { id: 'zold', courseId: 'c', topicId: 't1', title: 'Old quiz', questions: [{ type: 'true', q: 'Yes?', right: [0], why: '' }], tries: [], model: 'm', at: 1 }

for (const phone of [false, true]) test(`the difficulty is chosen and shown${phone ? ', on a phone' : ''}`, async ({ page }) => {
  await page.setViewportSize(phone ? { width: 360, height: 740 } : { width: 1280, height: 860 })
  const asked: any[] = [], shot = (name: string) => (process.env.SHOTS ? page.screenshot({ path: join(process.env.SHOTS, `${name}${phone ? '-phone' : ''}.png`), fullPage: true }) : undefined), fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  await page.addInitScript(() => { localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}') })
  await page.route('**/api/**', async r => {
    const url = new URL(r.request().url()), path = url.pathname, seed = [['course', course], ['plan', plan], ['lesson', lesson], ['quiz', old]] as [string, any][]
    if (path.endsWith('/ai')) { const a = JSON.parse(r.request().postData()!.split('\n')[0]); asked.push(a); return r.fulfill({ json: { model: 'played', cut: false, text: a.mode === 'quiz' ? '=== QUESTION 1 ===\nTYPE: TRUE\nIt is so.\nANSWER: true\nWHY: Yes.\n=== END ===' : '=== PROBLEM 1 ===\nTITLE: Fresh\nPOINTS: 3\nCompute it by hand.\n=== SOLUTION 1 ===\n$2$\n=== END ===' } }) }
    if (path.endsWith('/records')) return r.fulfill({ json: r.request().method() === 'POST' ? r.request().postDataJSON().map((x: any, i: number) => ({ kind: x.kind, id: x.id, rev: 100 + i })) : url.searchParams.get('since') === '0' ? seed.map(([kind, data], i) => ({ kind, id: data.id, rev: i + 1, data })) : [] })
    return r.fulfill({ json: path.endsWith('/models') ? [] : {} })
  })
  await page.goto('/#/'); await expect(page.getByText('Calculus').first()).toBeVisible(); await page.goto('/#/c/c/t/t1')
  const level = page.getByLabel('Difficulty'); await expect(level).toHaveValue('medium'); expect(await level.locator('option').allTextContents()).toEqual(['Easy', 'Medium', 'Hard', 'Advanced'])
  await level.selectOption('advanced'); await expect(page.getByText('Goes beyond the course')).toBeVisible()
  await page.getByRole('button', { name: 'Make problems' }).click(); const tags = page.locator('.level-tag'); await expect(tags).toHaveText(['Advanced']); expect(asked[0]).toMatchObject({ mode: 'practice', level: 'advanced' })
  await level.selectOption('hard'); await page.getByLabel('Type').selectOption('truth'); await page.getByRole('button', { name: 'Make quiz' }).click()
  await expect(page).toHaveURL(/\/quiz\//); await expect(tags).toHaveText(['Hard']); await shot('quiz'); expect(asked[1]).toMatchObject({ mode: 'quiz', level: 'hard' })
  await page.goto('/#/c/c/t/t1'); await expect(tags).toHaveText(['Advanced', 'Hard']); await page.waitForTimeout(300); await shot('topic'); expect(await fits()).toBe(true)
  // A quiz from before there was a choice shows none.
  await expect(page.locator('.files li', { hasText: 'Old quiz' }).locator('.level-tag')).toHaveCount(0)
  await page.goto('/#/c/c/exercises'); await expect(tags).toHaveText(['Advanced']); await shot('sheets'); expect(await fits()).toBe(true)
  await page.locator('a.sheet-name').first().click(); await expect(page.locator('.read')).toContainText('by hand')
  if (phone) await page.getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('button', { name: phone ? 'Similar exercise' : 'Similar', exact: true }).click()
  const d = page.getByRole('dialog', { name: 'Similar exercise' }); await expect(d.getByLabel('Difficulty')).toHaveCount(0); await d.getByText('The setup too').click(); await d.getByLabel('Difficulty').selectOption('easy'); await page.waitForTimeout(400); await shot('similar')
})
