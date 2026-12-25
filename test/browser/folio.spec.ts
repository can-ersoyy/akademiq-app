import { expect, test, type Page } from '@playwright/test'

/* Folio builds the pages differently: a menu and the contents around them, a dashboard, a margin. Classic and Studio must not have any of it. */
const course = (id: string, title: string, position: number) => ({ id, title, lang: 'en', moodleKey: null, createdAt: 1, importedAt: 1, position, ai: false })
const topic = (id: string, title: string) => ({ id, title, summary: `You know ${title}.`, sources: [], problems: [] })
const text = (id: string) => ({ id, courseId: 'c', sections: [{ kind: 'idea', text: 'A slope says how steep a line is.' }, { kind: 'explanation', text: Array.from({ length: 4 }, (_, i) => `### Step ${i + 1}\n\n${'A line goes up. '.repeat(120)}`).join('\n\n') }], cards: [{ q: 'What is a slope?', a: 'How steep a line is.' }], images: [], extras: true, model: 'm', at: 1 })
const sheet = (id: string, more = {}) => ({ id, courseId: 'c', path: id, name: 'Slopes', folder: 'AI practice', order: 1, sha: 's' + id, size: 0, mime: 'text/x-practice', category: 'exercise', forId: null, topicId: 't1', bands: [], markers: ['Two points', 'A line', 'A curve'].map((title, i) => ({ id: `${i + 1}`, label: `${i + 1}`, title, points: 4, page: 1, y: 0 })), ...more })
const typeset = (file: string, i: number) => ({ id: `${file}/${i}`, courseId: 'c', sha: 's' + file, solutionSha: 'ai', text: `Problem ${i} of the sheet.`, solution: 'Like this.', images: [], doubt: false, model: 'm', at: 1 })
const quiz = { id: 'z', courseId: 'c', topicId: 't1', title: 'Slopes', questions: [{ type: 'one', q: 'Which one is steep?', options: ['The wall', 'The floor'], right: [0], why: 'It goes up.' }], tries: [], model: 'm', at: 1 }
const rows: [string, any][] = [['course', course('c', 'Calculus', 0)], ['course', course('d', 'Algebra', 1)], ['plan', { id: 'c', courseId: 'c', topics: [topic('t1', 'Slopes'), topic('t2', 'Limits')], known: [], model: 'm', at: 1 }], ['lesson', text('c/t1')], ['file', sheet('q')], ['file', sheet('e', { category: 'exam', name: 'Exam of May', topicId: undefined })],
  ...[1, 2, 3].flatMap(i => [['typeset', typeset('q', i)], ['typeset', typeset('e', i)]] as [string, any][]), ['quiz', quiz], ['progress', { id: 'q/1', courseId: 'c', status: 'done', pages: 1, at: 5 }], ['progress', { id: 'q/2', courseId: 'c', status: 'started', pages: 1, at: 6 }]]

async function start(page: Page, design: string, width = 1360, theme = 'light') {
  await page.setViewportSize({ width, height: 800 })
  await page.addInitScript(([design, theme]) => { localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}'); if (!localStorage.getItem('akademiq-theme')) localStorage.setItem('akademiq-theme', JSON.stringify({ theme, design })) }, [design, theme])
  await page.route('**/api/**', r => {
    const url = new URL(r.request().url())
    if (!url.pathname.endsWith('/records')) return r.fulfill({ json: url.pathname.endsWith('/models') ? [] : {} })
    if (r.request().method() === 'POST') return r.fulfill({ json: JSON.parse(r.request().postData()!).map((x: any, i: number) => ({ kind: x.kind, id: x.id, rev: 100 + i })) })
    return r.fulfill({ json: url.searchParams.get('since') === '0' ? rows.map(([kind, data], i) => ({ kind, id: data.id, rev: i + 1, data })) : [] })
  })
  await page.goto('/#/')
  await expect(page.getByRole('heading', { name: 'Calculus' })).toBeVisible()
}
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)

for (const design of ['classic', 'studio']) test(`${design} has nothing of Folio on any page`, async ({ page }) => {
  await start(page, design)
  await expect(page.getByRole('navigation', { name: 'Main menu' }).getByRole('link', { name: 'Courses' })).toBeVisible()
  for (const at of ['', 'daily', 'settings', 'c/c', 'c/c/t/t1', 'c/c/p/q/2/t1', 'c/c/review', 'c/c/quiz/z', 'c/c/sheet']) {
    await page.goto(`/#/${at}`); await expect(page.locator('main h1').first()).toBeVisible()
    expect(await page.locator('[class^="fo-"], [class*=" fo-"]').count(), at).toBe(0)
    expect(await page.evaluate(() => document.documentElement.dataset.hue), at).toBeUndefined()
  }
  await page.keyboard.press('Control+k'); await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('the dashboard leads to the problem that was begun, and the contents to every topic', async ({ page }, info) => {
  await start(page, 'folio')
  await expect(page.locator('.fo-resume')).toContainText('A line')
  await page.screenshot({ path: info.outputPath('home.png') })
  await page.getByRole('link', { name: 'Continue' }).click()
  await expect(page).toHaveURL(/#\/c\/c\/p\/q\/2\/t1$/)
  // The register of the desk goes to any problem of the topic.
  await page.getByRole('list', { name: 'Problems of this topic' }).getByRole('button', { name: '3: ' }).click()
  await expect(page).toHaveURL(/#\/c\/c\/p\/q\/3\/t1$/)
  await page.getByRole('navigation', { name: 'Main menu' }).getByRole('link', { name: 'Home' }).click()
  await page.getByRole('link', { name: /^Calculus/ }).first().click()
  const contents = page.getByRole('complementary', { name: 'Contents' })
  await expect(contents.getByRole('link', { name: 'Topics', exact: true })).toHaveAttribute('aria-current', 'page')
  await contents.getByRole('link', { name: /Slopes/ }).click()
  await expect(page.locator('main h1')).toHaveText('Slopes')
  // The margin says where the reader is, and leads there.
  const margin = page.getByRole('complementary', { name: 'Margin of the topic' }), step = margin.getByRole('button', { name: 'Step 3' })
  await step.click(); await expect(step).toHaveAttribute('aria-current', /.+/)
  await expect(page.getByRole('heading', { name: 'Step 3' })).toBeInViewport()
  await page.screenshot({ path: info.outputPath('topic.png') })
})

test('the contents close and stay closed, and Ctrl K goes everywhere', async ({ page }) => {
  await start(page, 'folio'); await page.goto('/#/c/c')
  const contents = page.getByRole('complementary', { name: 'Contents' })
  await expect(contents).toBeVisible()
  await page.getByRole('button', { name: 'Close the contents' }).click(); await expect(contents).toHaveCount(0)
  // Without them, the parts of the course are on the page.
  await expect(page.getByRole('navigation', { name: 'Parts of the course' }).getByRole('link', { name: 'Exercises' })).toBeVisible()
  await page.reload(); await expect(page.locator('main h1')).toHaveText('Calculus'); await expect(contents).toHaveCount(0)
  await page.getByRole('button', { name: 'Open the contents' }).click(); await expect(contents).toBeVisible()
  await page.keyboard.press('Control+k')
  const field = page.getByRole('combobox', { name: 'Go to' }); await expect(field).toBeFocused()
  await field.fill('calc lim'); await expect(page.getByRole('option')).toHaveCount(1); await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/#\/c\/c\/t\/t2$/); await expect(page.getByRole('dialog')).toHaveCount(0)
  await page.keyboard.press('Control+k'); await field.fill('design classic'); await page.keyboard.press('Enter')
  expect(await page.evaluate(() => document.documentElement.dataset.look)).toBe('classic'); await expect(page.locator('.fo-shell')).toHaveCount(0)
})

test('an exam has nothing around it, and a quiz takes letters', async ({ page }, info) => {
  await start(page, 'folio'); await page.goto('/#/c/c/quiz/z')
  await page.getByRole('button', { name: 'Start' }).click()
  await page.keyboard.press('b'); await expect(page.getByRole('radio', { name: 'The floor' }).or(page.getByRole('radio', { name: 'The wall' })).nth(1)).toBeChecked()
  await page.screenshot({ path: info.outputPath('quiz.png') })
  await page.goto('/#/c/c/x/e'); await page.getByRole('button', { name: 'Start exam' }).click()
  await expect(page.getByRole('button', { name: 'Hand in' })).toBeVisible(); await expect(page.locator('.fo-shell')).toBeHidden()
  await page.keyboard.press('Control+k'); await expect(page.getByRole('dialog')).toHaveCount(0)
})

test('on a phone the places are at the bottom, and the contents open in front', async ({ page }, info) => {
  await start(page, 'folio', 360, 'dark')
  const low = page.getByRole('navigation', { name: 'Main menu' })
  await expect(low.getByRole('link')).toHaveCount(4)
  await page.goto('/#/c/c/t/t1'); await low.getByRole('button', { name: 'Contents' }).click()
  await page.screenshot({ path: info.outputPath('contents.png') })
  await page.getByRole('dialog', { name: 'Contents' }).getByRole('link', { name: /Limits/ }).click()
  await expect(page).toHaveURL(/#\/c\/c\/t\/t2$/); await expect(page.getByRole('dialog')).toHaveCount(0)
  // The paper of a problem needs the whole screen.
  await page.goto('/#/c/c/p/q/2/t1'); await expect(page.getByText('Problem 2 of the sheet.')).toBeVisible(); await expect(low).toBeHidden()
})

for (const width of [1100, 800, 360]) test(`no page of a course in Folio is wider than ${width} pixels, in any colours`, async ({ page }) => {
  await start(page, 'folio', width)
  for (const theme of ['light', 'dark', 'sepia', 'gray']) {
    await page.evaluate(t => localStorage.setItem('akademiq-theme', JSON.stringify({ theme: t, design: 'folio' })), theme)
    await page.goto('/?' + theme + '#/')
    for (const at of ['', 'daily', 'c/c', 'c/c/exercises', 'c/c/map', 'c/c/review', 'c/c/sheet', 'c/c/t/t1', 'c/c/p/q/2/t1', 'c/c/quiz/z']) {
      await page.goto(`/?${theme}#/${at}`); await expect(page.locator('main h1').first()).toBeAttached()
      expect(await wide(page), `${theme} ${at}`).toBeLessThanOrEqual(0)
    }
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme)
  }
})
