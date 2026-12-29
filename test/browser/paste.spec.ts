import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/* The own chatbot of the person, by copy and paste. The person is played here, the page is real, and the server is never asked for AI. */
const here = dirname(import.meta.filename ?? '.')
const shot = (page: Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: join(process.env.SHOTS, name + '.png') }) : undefined)
const course = { id: 'c', title: 'Calculus', lang: 'en', moodleKey: null, createdAt: 1, importedAt: 1, ai: false, web: false }
const plan = { id: 'c', courseId: 'c', topics: [{ id: 't1', title: 'Slopes', summary: 'You know slopes.', sources: [], problems: [] }, { id: 't2', title: 'Areas', summary: 'You know areas.', sources: [], problems: [] }], model: 'm', at: 1 }
const lesson = { id: 'c/t1', courseId: 'c', sections: [{ kind: 'explanation', text: 'The slope is important.' }], cards: [], images: [], extras: true, model: 'm', at: 1 }
const block = (o: unknown) => 'Here you go:\n```json\n' + JSON.stringify(o, null, 1) + '\n```'
const say = (page: Page, s: string) => page.evaluate(s => navigator.clipboard.writeText(s), s)
const heard = (page: Page) => page.evaluate(() => navigator.clipboard.readText())
const fits = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll('.dialog')].every(d => d.scrollWidth <= d.clientWidth + 1))
async function open(page: Page, at: string, rows: [string, any][] = [['course', course], ['plan', plan], ['lesson', lesson]]) {
  const asked: string[] = []
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.addInitScript(() => { localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}') })
  await page.route('**/api/**', async r => {
    const url = new URL(r.request().url()), path = url.pathname
    if (path.endsWith('/ai')) { asked.push(r.request().postData()!.split('\n')[0]); return r.fulfill({ status: 503, json: { error: 'busy', retryAt: Date.now() + 9e6 } }) }
    if (path.endsWith('/records')) return r.fulfill({ json: r.request().method() === 'POST' ? r.request().postDataJSON().map((x: any, i: number) => ({ kind: x.kind, id: x.id, rev: Date.now() + i })) : rows.length && url.searchParams.get('since') === '0' ? rows.map(([kind, data], i) => ({ kind, id: data.id, rev: i + 1, data })) : [] })
    return r.fulfill({ json: path.endsWith('/models') || path.endsWith('/sources') ? [] : path.endsWith('/limits') ? { limit: { courses: 9, bytes: 1e9 }, used: { courses: 0, bytes: 0 }, ai: { checks: { used: 3, limit: 40 }, writes: { used: 5, limit: 60 } } } : {} })
  })
  if (rows.length) { await page.goto('/#/'); await expect(page.getByText('Calculus').first()).toBeVisible(); await page.goto(at) }
  return asked
}
const box = (page: Page) => page.getByRole('dialog', { name: 'Use your own chatbot' })

for (const phone of [false, true]) test(`a quiz comes from a pasted answer${phone ? ', on a phone' : ''}`, async ({ page }) => {
  await page.setViewportSize(phone ? { width: 390, height: 780 } : { width: 1280, height: 860 })
  const asked = await open(page, '/#/c/c/t/t1')
  await page.getByLabel('Type').selectOption('mixed'); await page.getByRole('button', { name: 'Use my own chatbot' }).click()
  const d = box(page); await d.getByRole('button', { name: 'Copy prompt' }).click(); await expect(d.getByRole('button', { name: 'Copied' })).toBeVisible()
  const prompt = await heard(page); expect(prompt).toContain('The slope is important.'); expect(prompt).toContain('"questions"')
  await page.waitForTimeout(400); await shot(page, `quiz-empty-${phone}`)
  await say(page, 'Sorry, no.'); await d.getByRole('button', { name: 'Paste', exact: true }).click(); await expect(d.getByText('There is no answer in this')).toBeVisible()
  // Closing by accident costs nothing.
  await d.locator('.dialog-in').evaluate(e => { e.scrollTop = 9999 }); await d.getByRole('button', { name: 'Close', exact: true }).click(); const stop = page.getByRole('dialog', { name: 'Stop this task?' }); await expect(stop.getByText('is not saved')).toBeInViewport(); await page.waitForTimeout(300); await shot(page, `stop-${phone}`); await stop.getByRole('button', { name: 'Go on' }).click(); await expect(d.getByLabel('Answer of the chatbot')).toHaveValue('Sorry, no.')
  const whole = block({ questions: [{ type: 'ONE', question: 'What is $\\frac{4}{2}$?', options: [{ text: 'two', right: true }, { text: 'three', right: false }], answer: [], why: 'Divide.' }, { type: 'NUMBER', question: 'What is the slope of $3x$?', options: [], answer: ['3'], why: 'It is the factor.' }] })
  await say(page, whole.slice(0, 260)); await d.getByRole('button', { name: 'Paste', exact: true }).click(); await expect(d.getByText('stops before its end')).toBeVisible(); await shot(page, `quiz-cut-${phone}`)
  await expect(d.locator('.paste-preview')).toContainText('What is'); await expect(d.locator('.paste-preview')).not.toContainText('Divide.'); expect(await fits(page)).toBe(true)
  await d.getByRole('button', { name: 'Copy the request for the rest' }).click(); expect(await heard(page)).toContain('Go on at exactly')
  await say(page, '```json\n' + whole.slice(250)); await d.getByRole('button', { name: 'Paste', exact: true }).click()
  await expect(page).toHaveURL(/\/quiz\//); await expect(d).toHaveCount(0); expect(asked).toEqual([])
})

test('a long topic is written in one round, also after a reload', async ({ page }) => {
  await page.setViewportSize({ width: 1010, height: 760 })
  const asked = await open(page, '/#/c/c/t/t2'), d = box(page), long = 'The area below the curve grows with every step that we take. '.repeat(60)
  await page.getByRole('button', { name: 'Length and focus' }).click(); await shot(page, 'topic-first'); await page.getByRole('button', { name: 'Use my own chatbot' }).click()
  await expect(d.getByText('Writing “Areas”')).toBeVisible(); await page.reload(); await expect(d.getByText('Writing “Areas”')).toBeVisible(); await page.waitForTimeout(300); await shot(page, 'topic-whole')
  const file = page.waitForEvent('download'); await d.getByRole('button', { name: 'Save as a file' }).click(); expect((await file).suggestedFilename()).toMatch(/\.txt$/); await d.getByRole('button', { name: /^Copy prompt$/ }).click(); expect(await heard(page)).toContain('3 or 4 parts')
  const s = (section: string, text: string) => ({ section, content: [{ kind: 'text', text }] })
  await say(page, block({ sections: [s('idea', 'Add up small pieces.'), s('explanation', [1, 2, 3].map(n => `### Part ${n}\n\nAreas in part ${n} are measured. ${long}`).join('\n\n')), { section: 'formulas', content: [{ kind: 'text', text: '- **Area**: $A$' }, { kind: 'proof', title: 'Why areas add up', text: 'Because $\\int_a^b f + \\int_b^c f = \\int_a^c f$.' }, { kind: 'tip', title: 'Shortcut', text: 'Use symmetry.' }, { kind: 'text', text: '#### Example: A square\n\nIts area is $a^2$.' }] }, s('example', 'An example.'), s('mistakes', '- Forgetting the sign.')], cards: [{ q: 'What is $A$?', a: 'The area.' }] }))
  await d.getByRole('button', { name: 'Paste', exact: true }).click()
  await expect(page.getByText('Areas in part 3 are measured.')).toBeVisible(); await expect(page.getByText('Forgetting the sign.')).toBeVisible(); await expect(page.getByText('your own chatbot', { exact: false }).last()).toBeVisible()
  await expect(page.locator('details.proof summary')).toContainText('Why areas add up'); await expect(page.locator('aside.tip')).toContainText('Use symmetry.'); await expect(page.locator('details.example summary')).toContainText('A square'); await page.locator('details.proof').scrollIntoViewIfNeeded(); await page.waitForTimeout(300); await shot(page, 'boxes')
  await page.waitForTimeout(1200); await expect(d).toHaveCount(0); expect(asked).toEqual([])
})

test('a similar exercise takes its page along', async ({ page }) => {
  await page.setViewportSize({ width: 1340, height: 800 })
  const asked = await open(page, '', [])
  await page.goto('/#/new'); await page.getByLabel('Course name').fill('Maths')
  await page.setInputFiles('input[type=file]', [{ name: 'exercise5.pdf', mimeType: 'application/pdf', buffer: readFileSync(join(here, '..', 'samples', 'exercise.pdf')) }])
  await page.getByRole('button', { name: 'Create course' }).click(); await page.getByRole('link', { name: 'Exercises' }).click()
  await page.goto((await page.locator('ul.sheets a.sheet-name').first().getAttribute('href'))!); await expect(page.getByLabel('Your paper').first()).toBeAttached()
  await page.getByRole('button', { name: 'Similar', exact: true }).click()
  const s = page.getByRole('dialog', { name: 'Similar exercise' }); await s.getByLabel('AI model').selectOption('paste'); await s.getByRole('button', { name: 'Make exercise' }).click()
  const d = box(page), got: string[] = []; page.on('download', f => { got.push(f.suggestedFilename()) })
  await d.getByRole('button', { name: 'Save 2 files' }).click(); await expect(d.getByText('Attach both files')).toBeVisible(); await expect.poll(() => got.length).toBe(2); expect(got[0]).toMatch(/^START-HERE \d{6}\.txt$/); expect(got[1]).toMatch(/^pages \d{6}\.pdf$/); expect(await heard(page)).toContain('START-HERE')
  await page.waitForTimeout(400); await shot(page, 'files'); const file = page.waitForEvent('download'); await d.getByText('Other ways').click(); await d.getByRole('button', { name: 'Save as zip' }).click(); const zip = readFileSync((await (await file).path())!); expect(zip.subarray(0, 2).toString()).toBe('PK')
  await page.waitForTimeout(400); await shot(page, 'similar')
  await d.getByLabel('Answer of the chatbot').fill(block({ problems: [{ title: 'New', points: 4, problem: 'Compute $7 \\cdot 3$ by hand.', solution: '$21$' }] }))
  await expect(page.locator('.read')).toContainText('by hand'); expect(asked.filter(a => a.includes('practice'))).toEqual([])
})

for (const phone of [false, true]) test(`a selected passage is explained and fixed by the own chatbot${phone ? ', on a phone' : ''}`, async ({ page }) => {
  await page.setViewportSize(phone ? { width: 390, height: 780 } : { width: 1280, height: 800 })
  const asked = await open(page, '/#/c/c/t/t1'), d = box(page)
  const select = (what: string) => page.evaluate(what => { getSelection()!.removeAllRanges(); const w = document.createTreeWalker(document.querySelector('.lesson .content')!, NodeFilter.SHOW_TEXT); for (let n = w.nextNode() as Text | null; n; n = w.nextNode() as Text | null) { const i = n.data.indexOf(what); if (i >= 0) { getSelection()!.setBaseAndExtent(n, i, n, i + what.length); return } } throw new Error('not there') }, what)
  const answer = async (text: string) => { await d.getByRole('button', { name: 'Copy prompt' }).click(); await expect(d.getByRole('button', { name: 'Copied' })).toBeVisible(); const p = await heard(page); await say(page, block({ text })); await d.getByRole('button', { name: 'Paste', exact: true }).click(); return p }
  await page.waitForTimeout(400); await select('important'); await page.getByRole('button', { name: 'Fix', exact: true }).click()
  const fix = page.getByRole('dialog', { name: 'Fix this passage' }); await fix.getByText('Use my own chatbot').click(); await page.waitForTimeout(200); await shot(page, `fix-${phone}`)
  for (const [name, says] of [['Fix LaTeX', 'very important'], ['Clarify', 'truly important'], ['Regenerate', 'central']]) {
    await fix.getByRole('button', { name }).click(); await page.waitForTimeout(300); await shot(page, `fix-open-${phone}`); expect(await answer(says)).toContain('important'); await expect(fix.locator('.rework-new')).toHaveText(says)
    if (name !== 'Regenerate') await fix.getByRole('button', { name: 'Something else' }).click()
  }
  await fix.getByRole('button', { name: 'Replace' }).click(); await expect(page.locator('.lesson .content')).toContainText('The slope is central.'); await fix.getByRole('button', { name: 'Close', exact: true }).first().click()
  // The switch is remembered, so Explain opens the window at once.
  await page.reload(); await expect(page.getByText('The slope is central.')).toBeVisible(); await page.waitForTimeout(400); await select('slope'); await page.getByRole('button', { name: 'Explain', exact: true }).click()
  expect(await answer('How steep it is: $m$.')).toContain('SELECTED: slope'); const card = page.getByRole('dialog', { name: 'Explanation of slope' })
  await expect(card.locator('.katex').first()).toBeVisible(); await page.waitForTimeout(200); await shot(page, `explained-${phone}`)
  await card.getByRole('button', { name: 'Explain differently' }).click(); expect(await answer('Rise over run.')).toContain('EARLIER EXPLANATION'); await expect(card).toContainText('Rise over run.')
  // Stopping says so and offers another try, and without the switch the free models are asked again.
  await card.getByRole('button', { name: 'Close', exact: true }).click(); await select('is central'); await page.getByRole('button', { name: 'Simpler words' }).click(); await d.getByRole('button', { name: 'Close', exact: true }).click()
  await expect(page.getByText('You stopped before an answer was pasted')).toBeVisible(); expect(asked).toEqual([])
  await page.getByLabel('Use my own chatbot').uncheck(); await page.getByRole('button', { name: 'Try again' }).click(); await expect.poll(() => asked.length).toBe(1)
  expect(await fits(page)).toBe(true)
})

for (const phone of [false, true]) test(`the window closes${phone ? ', on a phone' : ''}`, async ({ page }) => {
  await page.setViewportSize(phone ? { width: 390, height: 780 } : { width: 1280, height: 800 }); await open(page, '/#/c/c/t/t1')
  const d = box(page), x = d.getByRole('button', { name: 'Close', exact: true }), start = async () => { await page.getByRole('button', { name: 'Use my own chatbot' }).click(); await d.getByRole('button', { name: 'Copy prompt' }).click(); await expect(d.getByRole('button', { name: 'Copied' })).toBeVisible() }
  // After copying there is nothing to lose yet.
  await start(); await x.click(); await expect(page.getByRole('dialog')).toHaveCount(0); await expect(page.getByText('You stopped before an answer was pasted')).toBeVisible()
  await start(); await page.keyboard.press('Escape'); await expect(page.getByRole('dialog')).toHaveCount(0)
  // With something pasted it asks once, and the second time is an answer.
  for (const last of ['Stop it', 'Close']) { await start(); await d.getByLabel('Answer of the chatbot').fill('something'); await x.click(); await page.getByRole('dialog', { name: 'Stop this task?' }).getByRole('button', { name: last, exact: true }).click(); await expect(page.getByRole('dialog')).toHaveCount(0) }
  // A topic that is written in rounds does not open the window again by itself.
  await page.goto('/#/c/c/t/t2'); await page.getByRole('button', { name: 'Length and focus' }).click(); await page.locator('.detail').getByLabel('AI model').selectOption('paste'); await page.locator('.detail').getByRole('button', { name: 'Write this topic' }).click(); await d.getByRole('button', { name: 'Copy prompt' }).click(); await expect(d.getByRole('button', { name: 'Copied' })).toBeVisible(); await x.click(); await expect(page.getByRole('dialog')).toHaveCount(0); await page.waitForTimeout(1500); await expect(page.getByRole('dialog')).toHaveCount(0); await expect(page.getByText('You can try again')).toBeVisible()
})

test('as the usual model, it does everything that an API model would', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 860 })
  const asked = await open(page, '/#/settings'), d = box(page)
  await page.getByLabel(/^Writing courses/).selectOption('paste'); await page.getByLabel(/^Questions and checks/).selectOption('paste'); await page.getByLabel(/^Writing courses/).scrollIntoViewIfNeeded(); await page.waitForTimeout(200); await shot(page, 'settings')
  // The ordinary buttons now open the window.
  await page.goto('/#/c/c/t/t1'); await page.getByLabel('Type').selectOption('short'); await page.getByRole('button', { name: 'Make quiz' }).click()
  await d.getByLabel('Answer of the chatbot').fill(block({ questions: [{ type: 'NUMBER', question: 'What is the slope of $3x$?', options: [], answer: ['3'], why: 'It is the factor.' }] })); await expect(page).toHaveURL(/\/quiz\//); await expect(d).toHaveCount(0)
  await page.goto('/#/c/c/t/t2'); await page.getByRole('button', { name: 'Write this topic' }).click(); await expect(d.getByText('Writing “Areas”')).toBeVisible()
  // Closing it pauses the writing, and going on asks again.
  await d.getByRole('button', { name: 'Close', exact: true }).click(); await page.waitForTimeout(1500); await expect(d).toHaveCount(0)
  await page.goto('/#/c/c'); await page.getByRole('button', { name: 'Continue' }).first().click(); await expect(d.getByText('Writing “Areas”')).toBeVisible(); expect(asked).toEqual([])
})

test('on a tablet, everything can be shared with another app', async ({ browser }) => {
  const page = await (await browser.newContext({ baseURL: 'http://127.0.0.1:4173', hasTouch: true, isMobile: true, viewport: { width: 820, height: 1100 } })).newPage()
  await page.addInitScript(() => { const shared: string[] = []; (window as any).shared = shared; Object.defineProperty(navigator, 'canShare', { value: () => true }); Object.defineProperty(navigator, 'share', { value: async (d: any) => { shared.push(...d.files.map((f: File) => f.name)) } }) })
  await open(page, '/#/c/c/t/t1'); await page.getByRole('button', { name: 'Use my own chatbot' }).click(); const d = box(page)
  await d.getByRole('button', { name: 'Share' }).click(); await expect(d.getByText('Attach the file')).toBeVisible(); expect(await page.evaluate(() => (window as any).shared.join())).toMatch(/^START-HERE \d{6}\.txt$/); await page.context().close()
})
