import { expect, test } from '@playwright/test'

/* The formulas of a course are opened in the playground and broken. No AI and no network is needed for it. */
const course = { id: 'c', title: 'Physics', lang: 'en', moodleKey: null, createdAt: 1, importedAt: 1, ai: false }
const plan = { id: 'c', courseId: 'c', topics: [{ id: 't1', title: 'Waves', summary: 'Waves.', sources: [], problems: [] }], known: [], model: 'm', at: 1 }
const r = String.raw
const lesson = { id: 'c/t1', courseId: 'c', model: 'm', at: 1, images: [], cards: [], extras: true, sections: [
  { kind: 'idea', text: r`A slope $y = m x$ inside a line, and one alone:` + '\n\n' + r`$$y = m x + b$$` },
  { kind: 'formulas', text: r`- **Lens:** $f = \frac{a}{x - b}$ and the sum $s = \sum_i x_i$, where $x$ is a place.` + '\n\n' + r`$$x = \frac{-b \pm \sqrt{b^2 - 4ac}}{2a}$$` + '\n\n' + r`$$x(t) = A e^{-\gamma t} \cos(\omega t + \varphi)$$` + '\n\n' + r`$$\int_0^1 x\,dx = \frac{1}{2}$$` },
] }

for (const [name, width, theme] of [['a computer', 1100, 'light'], ['a phone in the dark', 360, 'dark']] as const) test(`a formula is broken on ${name}`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 740 })
  const errors: string[] = []; page.on('pageerror', e => errors.push(e.message))
  await page.addInitScript(() => { localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}') })
  await page.route('**/api/**', async q => {
    const path = new URL(q.request().url()).pathname
    if (path.endsWith('/records')) {
      if (q.request().method() === 'POST') return q.fulfill({ json: JSON.parse(q.request().postData() ?? '[]').map((x: any, i: number) => ({ kind: x.kind, id: x.id, rev: 100 + i })) })
      return q.fulfill({ json: new URL(q.request().url()).searchParams.get('since') === '0' ? [['course', course], ['plan', plan], ['lesson', lesson]].map(([kind, data]: any, i) => ({ kind, id: data.id, rev: i + 1, data })) : [] })
    }
    return q.fulfill({ json: path.endsWith('/models') ? [] : {} })
  })
  await page.goto('/#/')
  await expect(page.getByText('Physics').first()).toBeVisible()
  await page.evaluate(t => { document.documentElement.dataset.theme = t }, theme)
  // In a lesson, only formulas on their own line have the button, except in the part with formulas.
  await page.goto('/#/c/c/t/t1')
  await expect(page.locator('.part.idea .explore')).toHaveCount(1); await expect(page.locator('.part.formulas .explore')).toHaveCount(3)
  await page.evaluate(() => { location.hash = '#/c/c/sheet' })
  const buttons = page.locator('.formula-sheet .explore'), dialog = page.getByRole('dialog')
  await expect(buttons).toHaveCount(3)
  await page.screenshot({ path: info.outputPath('sheet.png'), fullPage: true })

  await buttons.nth(0).click()
  const field = (n: string) => dialog.getByLabel(`Value of ${n}`, { exact: true }), said = dialog.locator('.flab-said'), value = dialog.locator('output'), fits = () => page.evaluate(() => { const d = document.querySelector('dialog')!; return d.scrollWidth <= d.clientWidth })
  await expect(said).toContainText('Asymptote')
  await page.screenshot({ path: info.outputPath('open.png') })
  await field('b').fill('3'); await field('x').fill('3')
  await expect(value).toContainText('∞'); await expect(said).toContainText('Division by zero')
  await field('x').fill('4'); await field('a').fill('2'); await expect(value).toHaveText(/= 2$/)
  await dialog.getByRole('button', { name: 'Flip sign' }).click()
  await expect(field('a')).toHaveValue('-2'); await expect(value).toHaveText(/= −2$/)
  await dialog.getByRole('button', { name: 'Zero out' }).click(); await expect(said).toContainText('Everything is gone')
  await dialog.getByRole('button', { name: 'Extreme' }).click(); await expect(field('a')).toHaveValue('100')
  await page.screenshot({ path: info.outputPath('broken.png') })
  await dialog.getByLabel('Slider a').press('ArrowLeft'); await expect(field('a')).toHaveValue('99')
  await dialog.getByRole('button', { name: 'Reset' }).click(); await expect(field('a')).toHaveValue('1'); await expect(dialog.getByRole('button', { name: 'Reset' })).toBeDisabled()
  expect(await fits()).toBe(true)
  await page.keyboard.press('Escape'); await expect(dialog).toBeHidden(); await expect(buttons.nth(0)).toBeFocused()

  // Both branches of the plus-minus, and another variable on the axis.
  await buttons.nth(1).click()
  await expect(dialog.locator('.flab-legend span')).toHaveCount(2)
  await dialog.getByLabel('Horizontal axis').selectOption('b')
  await dialog.getByLabel('Break', { exact: true }).selectOption('c'); await dialog.getByRole('button', { name: 'Extreme' }).click()
  await expect(said).toContainText('Root of a negative number'); expect(await fits()).toBe(true)
  await page.screenshot({ path: info.outputPath('roots.png') })
  await dialog.getByRole('button', { name: 'Close' }).click()
  await buttons.nth(2).click(); await page.screenshot({ path: info.outputPath('wave.png') }); expect(await fits()).toBe(true)
  await dialog.evaluate(d => { d.scrollTop = 1e4 }); await page.screenshot({ path: info.outputPath('wave-end.png') })
  expect(errors).toEqual([])
})
