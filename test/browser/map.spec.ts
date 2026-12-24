import { expect, test } from '@playwright/test'

/* The map of a course, against a server that is only played here. */
const course = { id: 'c', title: 'Calculus', lang: 'en', moodleKey: null, createdAt: 1, importedAt: 1, ai: false }
const topic = (id: string, title: string, summary = '', problems: string[] = []) => ({ id, title, summary, sources: [], problems })
const plan = { id: 'c', courseId: 'c', known: ['s'], model: 'm', at: 1, topics: [topic('t1', 'Limits', 'What a function comes close to.', ['s/1']), topic('t2', 'Derivatives', 'Slopes as limits of secants.', ['s/2']), topic('t3', 'Sequences and series', 'Adding up without end, with limits.'), topic('t4', 'Integrals', 'The area under a curve.'), topic('t5', 'Taylor series', 'Series from derivatives.')] }
const file = { id: 's', courseId: 'c', path: 's.pdf', name: 's.pdf', folder: '', order: 0, sha: 'x', size: 1, mime: 'application/pdf', category: 'exercise', forId: null, bands: [], markers: ['1', '2'].map(id => ({ id, label: id, title: 'P', points: null, page: 1, y: 0 })) }
const did = (id: string) => ({ id, courseId: 'c', status: 'done', pages: 1, at: 1 })
const check = { id: 'k', courseId: 'c', problemId: 's/2', at: 1, score: 2, good: [], wrong: [], summary: '', model: 'm', official: false }

for (const [name, width, theme] of [['on a computer', 1100, 'light'], ['on a phone, in the dark', 360, 'dark']] as const) test(`the map of a course ${name}`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 740 })
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  await page.addInitScript(() => { localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}') })
  await page.route('**/api/**', r => {
    const url = new URL(r.request().url())
    if (!url.pathname.endsWith('/records')) return r.fulfill({ json: url.pathname.endsWith('/models') ? [] : {} })
    if (r.request().method() === 'POST') return r.fulfill({ json: JSON.parse(r.request().postData()!).map((x: any, i: number) => ({ kind: x.kind, id: x.id, rev: 100 + i })) })
    return r.fulfill({ json: url.searchParams.get('since') === '0' ? ([['course', course], ['plan', plan], ['file', file], ['progress', did('s/1')], ['progress', did('s/2')], ['check', check]] as [string, any][]).map(([kind, data], i) => ({ kind, id: data.id, rev: i + 1, data })) : [] })
  })
  await page.goto('/#/'); await expect(page.getByText('Calculus').first()).toBeVisible()
  await page.evaluate(t => { document.documentElement.dataset.theme = t }, theme)
  await page.goto('/#/c/c'); await page.getByRole('link', { name: 'Map', exact: true }).click()
  const node = (t: string) => page.locator('.map-node', { hasText: t }), card = page.locator('.map-card'), stage = page.locator('.map-stage')
  await expect(page.locator('.map-node')).toHaveCount(5)
  await expect(node('Limits')).toContainText('Mastered'); await expect(node('Derivatives')).toContainText('Needs review'); await expect(node('Integrals')).toContainText('Not started')
  await page.screenshot({ path: info.outputPath('map.png') })
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  // Dragging moves the map and opens nothing, also when it begins on a topic.
  await node('Derivatives').scrollIntoViewIfNeeded()
  const at = (await node('Derivatives').boundingBox())!, was = await stage.getAttribute('style')
  await page.mouse.move(at.x + 30, at.y + 20); await page.mouse.down(); await page.mouse.move(at.x + 60, at.y + 45, { steps: 4 }); await page.mouse.up()
  expect(await stage.getAttribute('style')).not.toBe(was); await expect(card).toHaveCount(0)
  const scale = async () => Number(/scale\(([\d.]+)/.exec((await stage.getAttribute('style'))!)![1]), k = await scale()
  await page.getByRole('button', { name: 'Smaller' }).click(); expect(await scale()).toBeLessThan(k)
  await page.getByRole('button', { name: 'Show the whole map' }).click()

  await node('Derivatives').click()
  await expect(card).toContainText('2 of 5 in checks'); await expect(card.locator('.map-links').first()).toContainText('Limits')
  await page.screenshot({ path: info.outputPath('card.png') })
  // Another choice of links is kept.
  await card.getByRole('button', { name: 'Change links' }).click()
  await page.getByRole('dialog').getByLabel('Limits').uncheck(); await page.getByRole('dialog').getByLabel('Integrals').check()
  await page.screenshot({ path: info.outputPath('links.png') })
  await page.getByRole('button', { name: 'Save' }).click()
  await expect(card.locator('.map-links').first()).toHaveText('Builds onIntegrals')
  await card.getByRole('link', { name: 'Review topic' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Derivatives' })).toBeVisible()
  expect(errors).toEqual([])
})
