import { expect, test } from '@playwright/test'

/* A notebook of the AI for several topics and for the whole course, against a server that is only played here. */
const course = { id: 'c', title: 'Calculus', lang: 'en', moodleKey: null, createdAt: 1, importedAt: 1, ai: false }
const topics = ['Slopes', 'Areas', 'Series', 'Limits', 'Vectors'].map((title, i) => ({ id: `t${i + 1}`, title, summary: `You know ${title}.`, sources: [], problems: [] }))
const plan = { id: 'c', courseId: 'c', topics, model: 'm', at: 1 }
const lesson = { id: 'c/t2', courseId: 'c', sections: [{ kind: 'explanation', text: 'Text\n### Sums\nMany.\n### Limits\nOne.' }], cards: [], images: [], extras: true, model: 'm', at: 1 }

for (const phone of [false, true]) test(`a notebook for one topic, several, or the whole course${phone ? ', on a phone' : ''}`, async ({ page }) => {
  if (phone) await page.setViewportSize({ width: 360, height: 740 })
  const asked: any[] = [], pushed: any[] = []
  await page.addInitScript(() => { localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}') })
  await page.route('**/api/**', async r => {
    const path = new URL(r.request().url()).pathname, body = r.request().postData() ?? ''
    if (path.endsWith('/ai')) { asked.push(JSON.parse(body.split('\n')[0])); return r.fulfill({ json: { text: `TITLE: Book ${asked.length}\n=== TEXT ===\nHello\n=== CODE ===\nprint(1)\n=== END ===`, model: 'played', cut: false } }) }
    if (path.endsWith('/records')) {
      if (r.request().method() === 'POST') { const list = JSON.parse(body); pushed.push(...list); return r.fulfill({ json: list.map((x: any, i: number) => ({ kind: x.kind, id: x.id, rev: 100 + pushed.length + i })) }) }
      return r.fulfill({ json: new URL(r.request().url()).searchParams.get('since') === '0' ? [['course', course], ['plan', plan], ['lesson', lesson]].map(([kind, data]: any, i) => ({ kind, id: data.id, rev: i + 1, data })) : [] })
    }
    return r.fulfill({ json: path.endsWith('/models') ? [] : {} })
  })
  await page.goto('/#/')
  await expect(page.getByText('Calculus').first()).toBeVisible()
  const write = page.getByRole('button', { name: 'Write notebook' }), box = (name: string | RegExp) => page.getByRole('checkbox', { name }), all = box(/Whole course/)
  const open = async () => { await page.goto('/#/c/c/notebooks'); await page.getByRole('button', { name: 'Write one with AI' }).click(); await expect(all).toBeVisible() }

  await open()
  await expect(write).toBeDisabled()
  await box('2. Areas').check()
  await expect(page.locator('.nb-make label', { hasText: 'The whole topic' })).toBeVisible()
  await box('1. Slopes').check()
  await expect(page.locator('.nb-make label', { hasText: 'The whole topic' })).toHaveCount(0)
  expect(await all.evaluate((e: HTMLInputElement) => e.indeterminate)).toBe(true)
  await expect(page.getByText('2 of 5 topics chosen')).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('some.png') })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
  await write.click()
  await expect(page).toHaveURL(/\/f\/nb-/)
  // In the order of the course, not in that of the clicks.
  expect(asked[0]).toMatchObject({ mode: 'notebook', title: 'Slopes, Areas', several: true }); expect(asked[0].context).toContain('2. Areas: You know Areas.')

  await open()
  await all.check()
  for (const [i, t] of topics.entries()) await expect(box(`${i + 1}. ${t.title}`)).toBeChecked()
  await write.click()
  await expect(page).toHaveURL(/\/f\/nb-/)
  expect(asked[1]).toMatchObject({ title: 'Calculus', several: true }); expect(asked[1].context).toContain('5. Vectors')

  await open()
  await box('3. Series').check()
  await write.click()
  await expect(page).toHaveURL(/\/f\/nb-/)
  expect(asked[2].title).toBe('Series'); expect(asked[2]).not.toHaveProperty('several')

  await page.goto('/#/c/c/notebooks')
  await expect(page.locator('.nb-about', { hasText: 'for Slopes, Areas' })).toBeVisible()
  await expect(page.locator('.nb-about', { hasText: 'for the whole course' })).toBeVisible()
  await page.screenshot({ path: test.info().outputPath('list.png') })
  const saved = () => pushed.filter(x => x.kind === 'file').map(x => (x.data.topicIds ?? [x.data.topicId]).length)
  await expect.poll(saved, { timeout: 20_000 }).toEqual(expect.arrayContaining([1, 2, 5]))
})
