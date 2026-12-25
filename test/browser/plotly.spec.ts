import { readFileSync } from 'node:fs'
import { expect, test } from '@playwright/test'

/* Plots of every form are drawn by Plotly, which is loaded with the first of them, under the rules (CSP) of the real site. */
test.describe.configure({ mode: 'parallel' })
const csp = /Content-Security-Policy: (.+)/.exec(readFileSync('public/_headers', 'utf8'))![1]
const course = { id: 'c', title: 'Physics', lang: 'en', moodleKey: null, createdAt: 1, importedAt: 1, ai: false }
const topics = [{ id: 't1', title: 'Plots' }, { id: 't2', title: 'None' }].map(t => ({ ...t, summary: 'S.', sources: [], problems: [] }))
const plan = { id: 'c', courseId: 'c', topics, known: [], model: 'm', at: 1 }
const a = { name: 'a', value: -1, min: -2, max: 2, step: 0.5 }
const PLOTS: Record<string, object> = {
  curves: { title: 'A wave', x: [-6, 6], xlabel: 'time', ylabel: 'height', curves: [{ f: 'sin(x)', name: 'Sine', fill: true }, { f: 'a*cos(x)', name: 'Cosine' }], points: [{ x: 0, y: 0, name: 'origin' }], lines: [{ x: 2, name: 'now' }, { y: 0.5, name: 'half' }], vars: [a], presets: [{ name: 'Up', values: { a: 2 } }] },
  surface: { title: 'The saddle turns into a bowl', surface: { f: 'x^2+a*y^2', x: [-2, 2], y: [-2, 2], zlabel: 'f(x,y)' }, points: [{ x: 0, y: 0, name: 'critical' }], parametric: [{ x: 't', y: 't/2', t: [-2, 2], name: 'path' }], vars: [a] },
  contour: { title: 'Level lines', xlabel: 'w1', ylabel: 'w2', surface: { f: '(1-x)^2+5*(y-x^2)^2', x: [-1.5, 1.5], y: [-0.5, 1.5], mode: 'contour', zlabel: 'loss' }, points: [{ x: 1, y: 1, name: 'minimum' }] },
  heatmap: { title: 'Density', surface: { f: 'exp(-(x^2+y^2-x*y))', x: [-2, 2], y: [-2, 2], mode: 'heatmap' } },
  parametric: { title: 'Orbit', parametric: [{ x: 'cos(t)', y: 'sin(2*t)', t: [0, 6.2832], name: 'Lissajous' }, { x: 'cos(t)', y: 'sin(t)', t: [0, 6.2832], name: 'Circle' }] },
  polar: { title: 'Rose', polar: [{ r: 'cos(2*t)', t: [0, 6.2832], name: 'Rose' }, { r: '0.5', name: 'Circle' }] },
  scatter: { title: 'Fit', x: [0, 5], curves: [{ f: '0.9*x+1.1', name: 'Fit' }], scatter: [{ x: [1, 2, 3, 4], y: [2.1, 2.7, 4, 4.6], name: 'Data' }, { x: [0, 1, 2, 3], y: '0.5^x', name: 'Stem', mode: 'stem' }] },
  log: { title: 'Growth', x: [1, 100000], xlabel: 'n', ylabel: 'steps', curves: [{ f: 'x', name: 'n' }, { f: 'x^2', name: 'n^2' }], xlog: true, ylog: true },
}
const lesson = { id: 'c/t1', courseId: 'c', model: 'm', at: 1, images: [], cards: [], extras: true, sections: [{ kind: 'idea', text: Object.values(PLOTS).map(p => '```plot\n' + JSON.stringify(p) + '\n```').join('\n\n') }] }

for (const [theme, width] of [['light', 1100], ['dark', 390], ['sepia', 1100], ['gray', 390]] as const) test(`every plot in ${theme}, ${width} wide`, async ({ page }, info) => {
  await page.setViewportSize({ width, height: 900 })
  const errors: string[] = [], loaded: string[] = []
  page.on('pageerror', e => errors.push(e.message)); page.on('console', m => { if (/Content Security Policy|Plotly|WARN/i.test(m.text())) errors.push(m.text()) }); page.on('request', q => { if (/plotly/.test(q.url())) loaded.push(q.url()) })
  await page.addInitScript(() => { localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}') })
  await page.route('http://127.0.0.1:4173/', async q => { const r = await q.fetch(); await q.fulfill({ response: r, headers: { ...r.headers(), 'content-security-policy': csp } }) })
  await page.route('**/api/**', q => {
    const url = new URL(q.request().url())
    if (url.pathname.endsWith('/records')) return q.fulfill({ json: q.request().method() === 'POST' ? JSON.parse(q.request().postData() ?? '[]').map((x: any, i: number) => ({ kind: x.kind, id: x.id, rev: 100 + i })) : url.searchParams.get('since') === '0' ? [['course', course], ['plan', plan], ['lesson', lesson]].map(([kind, data]: any, i) => ({ kind, id: data.id, rev: i + 1, data })) : [] })
    return q.fulfill({ json: url.pathname.endsWith('/models') ? [] : {} })
  })
  await page.goto('/#/')
  await expect(page.getByText('Physics').first()).toBeVisible()
  await page.evaluate(t => { document.documentElement.dataset.theme = t }, theme)
  expect(loaded).toEqual([])

  await page.goto('/#/c/c/t/t1')
  const frames = page.locator('.plot-frame'), names = Object.keys(PLOTS)
  await expect(frames).toHaveCount(names.length)
  for (const [i, name] of names.entries()) {
    const f = frames.nth(i)
    await f.scrollIntoViewIfNeeded()
    await expect(f.locator('.js-plotly-plot .main-svg').first()).toBeVisible({ timeout: 20_000 })
    await expect(f.locator('.plotly-wait')).toHaveCount(0)
    await f.screenshot({ path: info.outputPath(`${name}.png`) })
  }
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)

  // A slider moves the curve, and a zoom made before stays.
  const wave = frames.nth(0), gd = wave.locator('.js-plotly-plot'), top = () => gd.evaluate((g: any) => Math.max(...g.data.find((d: any) => d.name === 'Cosine').y)), range = () => gd.evaluate((g: any) => g._fullLayout.xaxis.range.map(Number))
  await wave.scrollIntoViewIfNeeded(); expect(await top()).toBeCloseTo(1, 2)
  await wave.locator('[data-title="Zoom in"]').click(); await expect.poll(async () => (await range())[1]).toBeCloseTo(3, 1)
  await wave.getByRole('button', { name: 'Up' }).click(); await expect.poll(top).toBeCloseTo(2, 2); expect((await range())[1]).toBeCloseTo(3, 1)
  await wave.getByRole('button', { name: 'Sine', exact: true }).click(); await expect.poll(() => gd.evaluate((g: any) => g.data.filter((d: any) => d.name === 'Sine').length)).toBe(0)
  // Another theme repaints it.
  const ink = () => gd.evaluate((g: any) => g._fullLayout.font.color), before = await ink()
  await page.evaluate(() => { document.documentElement.dataset.theme = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark' }); await expect.poll(ink).not.toBe(before)
  // It is saved as a picture, also in 3D.
  for (const i of [0, 1]) {
    await frames.nth(i).scrollIntoViewIfNeeded(); await expect(frames.nth(i).locator('.js-plotly-plot .main-svg').first()).toBeVisible()
    const [file] = await Promise.all([page.waitForEvent('download'), frames.nth(i).locator('[data-title="Save as a picture"]').click()])
    expect(file.suggestedFilename()).toMatch(/\.png$/); await file.saveAs(info.outputPath(`saved-${i}.png`))
  }
  expect(errors).toEqual([])
})

test('without Plotly, curves are drawn as SVG and the rest can be tried again', async ({ page }) => {
  await page.route(/plotly/, q => q.abort())
  await page.addInitScript(() => { localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}') })
  await page.route('**/api/**', q => { const url = new URL(q.request().url()); return q.fulfill({ json: url.pathname.endsWith('/records') && q.request().method() === 'GET' && url.searchParams.get('since') === '0' ? [['course', course], ['plan', plan], ['lesson', lesson]].map(([kind, data]: any, i) => ({ kind, id: data.id, rev: i + 1, data })) : url.pathname.endsWith('/models') || url.pathname.endsWith('/records') ? [] : {} }) })
  await page.goto('/#/'); await expect(page.getByText('Physics').first()).toBeVisible(); await page.goto('/#/c/c/t/t1')
  const frames = page.locator('.plot-frame')
  await expect(frames.nth(0).locator('.plot-area svg path.c0')).toBeVisible()
  await frames.nth(7).scrollIntoViewIfNeeded(); await expect(frames.nth(7).locator('.plot-area')).toContainText('10000')
  await frames.nth(1).scrollIntoViewIfNeeded(); await expect(frames.nth(1).getByRole('button', { name: 'Try again' })).toBeVisible()
})
