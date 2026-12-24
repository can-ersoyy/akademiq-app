import { expect, test } from '@playwright/test'

/*
 * A part of a written topic is selected and written anew, against a server that is only played here. What counts is that
 * a selection on the screen finds its exact place in the source, and that nothing else changes.
 */
const TEXT = 'The slope is **important** here.\n\nWe divide \\frac{a}{b} and get $x^2$ at the end.\n\n```plot\n{"title":"The slope","x":[0,1],"curves":[{"f":"x"}]}\n```\n\n```proof\nTITLE: Why\nThe slope is steep.\n```\n\n- one\n- two'
const course = { id: 'c', title: 'Calculus', lang: 'en', moodleKey: null, createdAt: 1, importedAt: 1, ai: false }
const plan = { id: 'c', courseId: 'c', topics: [{ id: 't1', title: 'Slopes', summary: 'You know slopes.', sources: [], problems: [] }], model: 'm', at: 1 }
const lesson = { id: 'c/t1', courseId: 'c', sections: [{ kind: 'explanation', text: TEXT }], cards: [], images: [], extras: true, model: 'm', at: 1 }

for (const phone of [false, true]) test(`a selected passage is replaced, and only that${phone ? ', on a phone' : ''}`, async ({ page }) => {
  if (phone) await page.setViewportSize({ width: 360, height: 740 })
  const asked: any[] = [], pushed: any[] = [], answers = ['$\\frac{a}{b}$', 'The slope is very steep']
  await page.addInitScript(() => { localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}') })
  await page.route('**/api/**', async r => {
    const path = new URL(r.request().url()).pathname, body = r.request().postData() ?? ''
    if (path.endsWith('/ai')) { asked.push(JSON.parse(body.split('\n')[0])); return r.fulfill({ json: { text: answers[asked.length - 1], model: 'played' } }) }
    if (path.endsWith('/records')) {
      if (r.request().method() === 'POST') { const list = JSON.parse(body); pushed.push(...list); return r.fulfill({ json: list.map((x: any, i: number) => ({ kind: x.kind, id: x.id, rev: 100 + pushed.length + i })) }) }
      return r.fulfill({ json: new URL(r.request().url()).searchParams.get('since') === '0' ? [['course', course], ['plan', plan], ['lesson', lesson]].map(([kind, data]: any, i) => ({ kind, id: data.id, rev: i + 1, data })) : [] })
    }
    return r.fulfill({ json: path.endsWith('/models') ? [] : {} })
  })
  await page.goto('/#/')
  await expect(page.getByText('Calculus').first()).toBeVisible()
  await page.goto('/#/c/c/t/t1')
  await expect(page.getByText('We divide')).toBeVisible()
  /** Selects by what is on the screen. */
  const select = (what: string, root: string) => page.evaluate(([what, root]) => {
    const el = [...document.querySelectorAll(root)].find(e => e.textContent!.includes(what))!, walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
    el.scrollIntoView({ block: 'center' })
    for (let n = walk.nextNode() as Text | null; n; n = walk.nextNode() as Text | null) { const i = n.data.indexOf(what); if (i >= 0) { getSelection()!.setBaseAndExtent(n, i, n, i + what.length); return } }
    throw new Error('not on the screen')
  }, [what, root])
  const card = page.getByRole('dialog', { name: 'Fix this passage' })
  await page.waitForTimeout(400)
  await select('frac{a}{b}', '.lesson p')
  const fix = page.getByRole('button', { name: 'Fix', exact: true })
  await expect(fix).toBeVisible()
  const bar = (await page.locator('.explain-pick').boundingBox())!
  expect(bar.x).toBeGreaterThanOrEqual(0); expect(bar.x + bar.width).toBeLessThanOrEqual(page.viewportSize()!.width)
  await page.screenshot({ path: test.info().outputPath('pick.png') })
  await fix.click()
  await expect(card.getByRole('button', { name: 'Fix LaTeX' })).toBeEnabled()
  await page.screenshot({ path: test.info().outputPath('choose.png') })
  await card.getByRole('button', { name: 'Fix LaTeX' }).click()
  await expect(card.locator('.rework-new .katex')).toBeVisible()
  expect(asked[0]).toMatchObject({ mode: 'rework', fix: 'latex' }); expect(asked[0].context).toContain('PASSAGE:\n\\frac{a}{b}\n')
  await page.screenshot({ path: test.info().outputPath('draft.png') })
  await card.getByRole('button', { name: 'Replace' }).click()
  await expect(card.getByRole('button', { name: 'Undo' })).toBeVisible()
  await expect(page.locator('.lesson p', { hasText: 'We divide' }).locator('.katex')).toHaveCount(2)
  const saved = () => pushed.filter(x => x.kind === 'lesson').at(-1)?.data.sections[0].text, first = TEXT.replace('\\frac{a}{b}', () => '$\\frac{a}{b}$')
  await expect.poll(saved, { timeout: 20_000 }).toBe(first)
  await card.getByRole('button', { name: 'Close' }).first().click()
  // The same words stand at the start and in the plot too.
  await select('The slope is', 'details.proof p')
  await fix.click()
  await card.getByLabel('Or say what to change').fill('Say how steep')
  await card.getByRole('button', { name: 'Change it' }).click()
  await card.getByRole('button', { name: 'Replace' }).click()
  expect(asked[1]).toMatchObject({ fix: 'own', question: 'Say how steep' })
  await expect.poll(saved, { timeout: 20_000 }).toBe(first.replace('The slope is steep', 'The slope is very steep steep'))
  await card.getByRole('button', { name: 'Undo' }).click()
  await expect(card.getByText('The earlier passage is back.')).toBeVisible()
  await expect.poll(saved, { timeout: 20_000 }).toBe(first)
})
