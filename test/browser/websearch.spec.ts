import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

/* A selected term is searched on the web and a result is read, all inside the app. The server is only played here. */
const course = { id: 'c', title: 'Calculus', lang: 'en', moodleKey: null, createdAt: 1, importedAt: 1, ai: false }
const plan = { id: 'c', courseId: 'c', topics: [{ id: 't1', title: 'Slopes', summary: 'You know slopes.', sources: [], problems: [] }], model: 'm', at: 1 }
const lesson = { id: 'c/t1', courseId: 'c', sections: [{ kind: 'explanation', text: 'The slope is important here.\n\nIt says how steep a line is.' }], cards: [], images: [], extras: true, model: 'm', at: 1 }
const results = Array.from({ length: 9 }, (_, i) => ({ title: `Slope, part ${i + 1}`, url: `https://example.org/slope/${i + 1}`, snippet: 'A slope says how steep a line is, and in which direction it goes. '.repeat(2), domain: 'example.org' }))
/** `PAGE=file.html` shows a real page in the pictures. */
const PAGE = process.env.PAGE ? readFileSync(process.env.PAGE, 'utf8') : `<title>All about slopes</title><nav>Menu</nav><main><h2>Rise over run</h2><p>See <a href="/more">more</a>. ${'A slope says how steep a line is. '.repeat(30)}</p><math display="block" alttext="m=\\frac{a}{b}"></math><p>So <math alttext="\\begin{bmatrix}${'a & '.repeat(9)}a\\end{bmatrix}"></math>.</p><pre>m = ${'long_name + '.repeat(20)}</pre><table><tr>${'<td>wide_cell</td>'.repeat(20)}</tr></table><img src="https://example.org/spy.png"></main>`

for (const phone of [false, true]) test(`a term is looked up on the web${phone ? ', on a phone' : ''}`, async ({ page }) => {
  if (phone) await page.setViewportSize({ width: 360, height: 740 })
  const asked: string[] = [], outside: string[] = []
  page.on('request', r => { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol) && u.hostname !== '127.0.0.1') outside.push(r.url()) })
  await page.addInitScript(() => { localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}') })
  await page.route('**/api/**', async r => {
    const url = new URL(r.request().url()), path = url.pathname
    if (path.endsWith('/websearch')) { asked.push(url.searchParams.get('q')!); return r.fulfill({ json: { query: '', provider: 'ddg', results: asked.length === 1 ? results : [] } }) }
    if (path.endsWith('/page')) return r.request().postDataJSON().url.endsWith('/2') ? r.fulfill({ status: 502, json: { error: 'nopage' } }) : r.fulfill({ body: PAGE, contentType: 'application/octet-stream' })
    if (path.endsWith('/records')) {
      if (r.request().method() === 'POST') return r.fulfill({ json: r.request().postDataJSON().map((x: any, i: number) => ({ kind: x.kind, id: x.id, rev: 100 + i })) })
      return r.fulfill({ json: url.searchParams.get('since') === '0' ? [['course', course], ['plan', plan], ['lesson', lesson]].map(([kind, data]: any, i) => ({ kind, id: data.id, rev: i + 1, data })) : [] })
    }
    return r.fulfill({ json: path.endsWith('/models') ? [] : {} })
  })
  await page.goto('/#/')
  await expect(page.getByText('Calculus').first()).toBeVisible()
  await page.goto('/#/c/c/t/t1')
  await expect(page.getByText('It says how')).toBeVisible()
  await page.waitForTimeout(400)
  await page.evaluate(() => { const n = [...document.querySelectorAll('.lesson p')].find(p => p.textContent!.includes('The slope'))!.firstChild!; getSelection()!.setBaseAndExtent(n, 4, n, 9) })
  const web = page.getByRole('button', { name: 'Web', exact: true })
  await expect(web).toBeVisible()
  const width = page.viewportSize()!.width
  const spill = await page.locator('.explain-pick').evaluate(e => ({ x: e.getBoundingClientRect().x, right: Math.max(...[...e.children].map(c => c.getBoundingClientRect().right)) }))
  await page.screenshot({ path: test.info().outputPath('pick.png') })
  expect(spill.x).toBeGreaterThanOrEqual(0); expect(spill.right).toBeLessThanOrEqual(width)
  await web.click()
  const card = page.getByRole('dialog', { name: 'Web search' })
  await expect(card.getByRole('searchbox')).toHaveValue('slope')
  await expect(card.getByRole('listitem')).toHaveCount(9)
  expect(asked).toEqual(['slope'])
  await page.screenshot({ path: test.info().outputPath('results.png') })
  await expect(card.getByRole('link', { name: 'Open Slope, part 1 in a new tab' })).toHaveAttribute('rel', 'noopener noreferrer')

  await card.getByRole('button', { name: /^Slope, part 1/ }).click()
  await expect(card.locator('.websearch-page .katex').first()).toBeVisible()
  await expect(card.getByRole('link', { name: 'Open original' })).toHaveAttribute('href', 'https://example.org/slope/1')
  await page.screenshot({ path: test.info().outputPath('reader.png') })
  // Wide things scroll on their own, the page itself never goes sideways.
  expect(await card.locator('.websearch-page').evaluate(e => { const edge = e.getBoundingClientRect().right + 1; return [...e.querySelectorAll('*')].filter(x => !x.parentElement!.closest('pre, table, .katex-display, .katex') && x.getBoundingClientRect().right > edge).map(x => x.outerHTML.slice(0, 200)) })).toEqual([])
  await card.getByRole('button', { name: 'Save to Inbox' }).click()
  await expect(card.getByText('Saved to Inbox')).toBeVisible()

  await card.getByRole('button', { name: 'Back to the results' }).click()
  await card.getByRole('button', { name: /^Slope, part 2/ }).click()
  await expect(card.getByText('This page cannot be shown here.')).toBeVisible()
  await card.getByRole('button', { name: 'Back to the results' }).click()
  await card.getByRole('searchbox').fill('steep line')
  await card.getByRole('searchbox').press('Enter')
  await expect(card.getByText('Nothing was found')).toBeVisible()
  expect(asked).toEqual(['slope', 'steep line'])
  await card.getByRole('searchbox').press('Escape')
  await expect(card).toHaveCount(0)
  expect(outside).toEqual([])
})
