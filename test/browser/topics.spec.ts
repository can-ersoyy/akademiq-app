import { expect, test } from '@playwright/test'

/* Topics are added to a course: typed in, and chosen from what AI suggests, against a server that is only played here. */
const course = { id: 'c', title: 'Calculus', lang: 'en', moodleKey: null, createdAt: 1, importedAt: 1, ai: false }
const plan = { id: 'c', courseId: 'c', topics: [{ id: 't1', title: 'Slopes', summary: 'You know slopes.', sources: [], problems: [] }], known: [], model: 'm', at: 1 }

for (const [name, first, width] of [['a course with topics', plan, 1100], ['an empty course, on a phone', null, 360]] as const) test(`topics are added to ${name}`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 740 })
  const asked: any[] = []
  await page.addInitScript(() => { localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}') })
  await page.route('**/api/**', async r => {
    const path = new URL(r.request().url()).pathname, body = r.request().postData() ?? ''
    if (path.endsWith('/ai')) { asked.push(JSON.parse(body.split('\n')[0])); return r.fulfill({ json: { text: 'COURSE | Calculus\nTOPIC | Integrals | Find areas. | Integral\nTOPIC | Series | Add up without end. | Series', model: 'played' } }) }
    if (path.endsWith('/records')) {
      if (r.request().method() === 'POST') return r.fulfill({ json: JSON.parse(body).map((x: any, i: number) => ({ kind: x.kind, id: x.id, rev: 100 + i })) })
      return r.fulfill({ json: new URL(r.request().url()).searchParams.get('since') === '0' ? [['course', course], ...(first ? [['plan', first]] : [])].map(([kind, data]: any, i) => ({ kind, id: data.id, rev: i + 1, data })) : [] })
    }
    return r.fulfill({ json: path.endsWith('/models') ? [] : {} })
  })
  await page.goto('/#/')
  await expect(page.getByText('Calculus').first()).toBeVisible()
  await page.goto('/#/c/c')
  const open = page.getByRole('button', { name: 'Add topics' }), dialog = page.getByRole('dialog'), topics = page.locator('.topics li b')
  await open.click()
  await dialog.getByLabel('Name of the topic').fill('Limits')
  // The person said no to AI for this course, so nothing is written unless it is ticked.
  await expect(dialog.getByRole('checkbox')).not.toBeChecked()
  await page.screenshot({ path: info.outputPath('typed.png') })
  await dialog.getByRole('button', { name: 'Add topic', exact: true }).click()
  await expect(dialog).toBeHidden()
  await expect(topics).toHaveText([...(first ? ['Slopes'] : []), 'Limits'])

  await open.click()
  await dialog.getByLabel('Name of the topic').fill('limits')
  await dialog.getByRole('button', { name: 'Add topic', exact: true }).click()
  await expect(dialog.getByRole('alert')).toContainText('already has')
  await dialog.getByRole('button', { name: 'Ask AI' }).click()
  await dialog.getByLabel('What should they be about?').fill('areas')
  await dialog.getByRole('button', { name: 'Suggest topics' }).click()
  await dialog.getByRole('checkbox', { name: 'Series' }).uncheck()
  await page.screenshot({ path: info.outputPath('suggested.png') })
  expect(await page.evaluate(() => document.querySelector('dialog')!.scrollWidth <= document.querySelector('dialog')!.clientWidth)).toBe(true)
  await dialog.getByRole('button', { name: 'Add topic', exact: true }).click()
  await expect(topics).toHaveText([...(first ? ['Slopes'] : []), 'Limits', 'Integrals'])
  expect(asked).toHaveLength(1)
  expect(asked[0]).toMatchObject({ mode: 'outline', base: 'more', title: 'Calculus' }); expect(asked[0].context).toContain('- Limits'); expect(asked[0].context).toContain('areas')
})
