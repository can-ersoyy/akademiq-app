import { expect, test, type Page } from '@playwright/test'
import { join } from 'node:path'

/* Learning a topic step by step. The AI is a stand-in, the page is real. */
const shot = (page: Page, name: string) => (process.env.SHOTS ? page.screenshot({ path: join(process.env.SHOTS, name + '.png'), fullPage: true }) : undefined)
const long = 'The gradient says in which direction the function grows fastest, so we go the other way. '.repeat(35)
const course = { id: 'c', title: 'Calculus', lang: 'en', moodleKey: null, createdAt: 1, importedAt: 1 }, topic = { id: 't1', title: 'Descent', summary: 'You can go down.', sources: [], problems: [] }
const lesson = { id: 'c/t1', courseId: 'c', sections: [{ kind: 'explanation', text: `### Going down\n\n${long}\n\n### Going faster\n\n${long} The end.` }], cards: [], images: [], extras: true, model: 'm', at: 1 }
const answer = `=== STEP 1 ===
TITLE: Which way is down?
The **gradient** says in which direction $f$ grows fastest. We want $f$ to get smaller, so we go the opposite way: $\\theta - \\tau \\nabla f(\\theta)$. The learning rate $\\tau$ says how far.

\`\`\`example
TITLE: One step
Take $f(\\theta) = \\theta^2$ at $\\theta = 3$ with $\\tau = 0.1$. The gradient is $6$, so the new place is $3 - 0.6 = 2.4$.
\`\`\`
=== QUESTION 1 ===
TYPE: ONE
You stand at $\\theta = -2$. Which way does the step go?
A) To the left, because the gradient is negative
B) To the right, because a negative gradient is subtracted
C) Nowhere
ANSWER: B
WHY: The gradient is $-4$, and subtracting it leads to the right.
HINT: Put $-2$ into the gradient first.
IF A: The gradient is subtracted, so its sign turns around.
IF B: Minus a negative number goes to the right.
IF C: The gradient is only 0 at the minimum.
=== QUESTION 2 ===
TYPE: NUMBER
From $\\theta = 5$ with $\\tau = 0.1$, where do you land?
ANSWER: 4
WHY: $5 - 0.1 \\cdot 10 = 4$
HINT: The gradient is $10$.
TAKEAWAY: Go against the gradient.
=== END ===`

for (const [name, width, height] of [['a computer', 1200, 900], ['a phone', 390, 800]] as const) test(`a part is read first, then asked about, on ${name}`, async ({ page }) => {
  await page.setViewportSize({ width, height })
  const asked: any[] = [], fits = () => page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)
  await page.addInitScript(() => { localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}') })
  await page.route('**/api/**', async r => {
    const url = new URL(r.request().url()), path = url.pathname
    if (path.endsWith('/ai')) { asked.push(JSON.parse(r.request().postData()!.split('\n')[0])); await new Promise(f => setTimeout(f, 300)); return r.fulfill({ json: { text: answer, model: 'played', cut: false } }) }
    if (path.endsWith('/records')) return r.fulfill({ json: r.request().method() === 'POST' ? r.request().postDataJSON().map((x: any, i: number) => ({ kind: x.kind, id: x.id, rev: Date.now() + i })) : url.searchParams.get('since') === '0' ? [['course', course], ['plan', { id: 'c', courseId: 'c', topics: [topic], known: [], model: 'm', at: 1 }], ['lesson', lesson]].map(([kind, data]: any, i) => ({ kind, id: data.id, rev: i + 1, data })) : [] })
    return r.fulfill({ json: path.endsWith('/models') ? [{ id: 'gemini:pro' }] : path.endsWith('/limits') ? { limit: { courses: 9, bytes: 1e9 }, used: { courses: 1, bytes: 1 }, ai: { checks: { used: 3, limit: 40 }, writes: { used: 5, limit: 60 } } } : {} })
  })
  await page.goto('/#/'); await expect(page.getByText('Calculus').first()).toBeVisible()
  await page.goto('/#/c/c/t/t1'); await expect(page.getByText('The end.')).toBeVisible(); await page.waitForTimeout(300); if (process.env.SHOTS) await page.screenshot({ path: join(process.env.SHOTS, `learn-card-${width}.png`) })
  await page.getByRole('link', { name: /^Learn step by step/ }).click()
  await expect(page.getByRole('link', { name: /Going faster/ })).toBeVisible(); expect(asked).toHaveLength(0); await shot(page, `learn-list-${width}`)
  await page.getByRole('link', { name: /Going down/ }).click()
  // First something to read, and no question.
  await expect(page.getByRole('heading', { name: 'Which way is down?' })).toBeVisible(); await expect(page.locator('.quiz-options')).toHaveCount(0); await expect(page.locator('.box.example')).toContainText('One step'); expect(asked.slice(0, 2).map(a => [a.mode, a.stage])).toEqual([['steps', undefined], ['steps', 'check']])
  await page.waitForTimeout(300); await shot(page, `learn-read-${width}`); expect(await fits()).toBe(true)
  await page.getByRole('button', { name: 'Continue to the questions' }).click()
  // A wrong answer gets a hint and a second try.
  await page.getByText('Nowhere').click(); await page.getByRole('button', { name: 'Check', exact: true }).click()
  await expect(page.getByText('The gradient is only 0 at the minimum.')).toBeVisible(); await expect(page.locator('.learn-hint')).toContainText('Not yet.'); await expect(page.getByText('This is how it goes')).toHaveCount(0); await shot(page, `learn-wrong-${width}`)
  await page.getByText('To the right, because').click(); await page.getByRole('button', { name: 'Check again' }).click(); await expect(page.locator('.quiz-why')).toContainText('Right')
  await page.getByText(/^Read again/).click(); await expect(page.locator('.learn-text .content')).toBeVisible()
  await page.getByRole('button', { name: 'Continue', exact: true }).click()
  // The place is kept.
  await expect(page.getByText('where do you land')).toBeVisible(); await page.waitForTimeout(300); await page.reload()
  await page.getByLabel(/^Your result/).fill('4'); await page.keyboard.press('Enter'); await expect(page.locator('.quiz-why')).toContainText('Right'); await shot(page, `learn-number-${width}`); await page.keyboard.press('Enter')
  await expect(page.getByText('Once more, because')).toBeVisible(); await page.getByRole('button', { name: 'Show the solution' }).click(); await page.getByRole('button', { name: 'Continue', exact: true }).click()
  await expect(page.getByText('Go against the gradient.')).toBeVisible(); await shot(page, `learn-end-${width}`); expect(await fits()).toBe(true)
  // The next lesson was prepared, and nothing was made twice.
  await expect.poll(() => asked.length).toBeGreaterThanOrEqual(4); await page.waitForTimeout(1200); const made = asked.length
  await page.getByRole('link', { name: 'Next lesson' }).click(); await expect(page.getByRole('heading', { name: 'Going faster' })).toBeVisible(); await expect(page.getByRole('button', { name: 'Continue to the questions' })).toBeVisible()
  await page.getByRole('button', { name: 'Back to the lessons' }).click(); await expect(page.getByRole('link', { name: /Going down/ })).toContainText('Finished'); expect(asked).toHaveLength(made)
})

test('small bite can be chosen in the topic list, and a checkpoint can be skipped', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 800 })
  const withPoint = answer.replace('TAKEAWAY', `=== CHECKPOINT 1 ===\nTITLE: Both together\nCOVERS: Direction; Step size\n=== QUESTION 3 ===\nTYPE: NUMBER\nTwo steps from $\\theta = 5$ with $\\tau = 0.5$ lead where?\nANSWER: 0\nWHY: The first step already lands at $0$.\nHINT: Take one step first.\n=== QUESTION 4 ===\nTYPE: TRUE\nAfter that the gradient is $0$.\nANSWER: true\nWHY: It is the minimum.\nHINT: Put $0$ in.\nTAKEAWAY`)
  await page.addInitScript(() => { localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}') })
  await page.route('**/api/**', async r => {
    const url = new URL(r.request().url()), path = url.pathname
    if (path.endsWith('/ai')) return r.fulfill({ json: { text: withPoint, model: 'played', cut: false } })
    if (path.endsWith('/records')) return r.fulfill({ json: r.request().method() === 'POST' ? r.request().postDataJSON().map((x: any, i: number) => ({ kind: x.kind, id: x.id, rev: Date.now() + i })) : url.searchParams.get('since') === '0' ? [['course', course], ['plan', { id: 'c', courseId: 'c', topics: [topic], known: [], model: 'm', at: 1 }], ['lesson', lesson]].map(([kind, data]: any, i) => ({ kind, id: data.id, rev: i + 1, data })) : [] })
    return r.fulfill({ json: path.endsWith('/models') ? [{ id: 'gemini:pro' }] : path.endsWith('/limits') ? { limit: { courses: 9, bytes: 1e9 }, used: { courses: 1, bytes: 1 }, ai: { checks: { used: 3, limit: 40 }, writes: { used: 5, limit: 60 } } } : {} })
  })
  await page.goto('/#/'); await expect(page.getByText('Calculus').first()).toBeVisible()
  await page.goto('/#/c/c'); await page.getByRole('button', { name: 'Small bite' }).click(); await page.reload()
  await expect(page.getByRole('button', { name: 'Small bite' })).toHaveAttribute('aria-pressed', 'true')
  await page.getByRole('link', { name: /Descent.*2 step-by-step lessons/ }).click()
  await page.getByRole('link', { name: /Going down/ }).click()
  await page.getByRole('button', { name: 'Continue to the questions' }).click()
  for (let i = 0; i < 2; i++) { await page.getByRole('button', { name: 'Show the solution' }).click(); await page.getByRole('button', { name: 'Continue', exact: true }).click() }
  await expect(page.getByText('Optional checkpoint')).toBeVisible(); await shot(page, 'learn-checkpoint')
  await page.getByRole('button', { name: 'Show the solution' }).click(); await page.getByRole('button', { name: 'Skip checkpoint' }).click()
  // Only the two missed questions of the step come back, none of the skipped checkpoint.
  for (let i = 0; i < 2; i++) { await expect(page.getByText('Once more, because')).toBeVisible(); await expect(page.getByText('Optional checkpoint')).toHaveCount(0); await page.getByRole('button', { name: 'Show the solution' }).click(); await page.getByRole('button', { name: 'Continue', exact: true }).click() }
  await expect(page.getByText('Go against the gradient.')).toBeVisible()
})

test('lessons from before are offered a newer version, through the own chatbot too', async ({ page }) => {
  const parts = ['Going down', 'Going faster']
  await page.addInitScript(() => { localStorage.setItem('akademiq-token', 't'); localStorage.setItem('akademiq-user', '{"id":"u","email":"a@example.org"}') })
  await page.route('**/api/**', async r => {
    const url = new URL(r.request().url()), path = url.pathname
    if (path.endsWith('/ai')) return r.fulfill({ json: { text: answer, model: 'played', cut: false } })
    if (path.endsWith('/records')) return r.fulfill({ json: r.request().method() === 'POST' ? r.request().postDataJSON().map((x: any, i: number) => ({ kind: x.kind, id: x.id, rev: Date.now() + i })) : url.searchParams.get('since') === '0' ? [['course', course], ['plan', { id: 'c', courseId: 'c', topics: [topic], known: [], model: 'm', at: 1 }], ['lesson', lesson]].map(([kind, data]: any, i) => ({ kind, id: data.id, rev: i + 1, data })) : [] })
    return r.fulfill({ json: path.endsWith('/models') ? [{ id: 'gemini:pro' }] : path.endsWith('/limits') ? { limit: { courses: 9, bytes: 1e9 }, used: { courses: 1, bytes: 1 }, ai: { checks: { used: 3, limit: 40 }, writes: { used: 5, limit: 60 } } } : {} })
  })
  await page.goto('/#/'); await expect(page.getByText('Calculus').first()).toBeVisible()
  await page.goto('/#/c/c/learn/t1')
  await page.getByRole('button', { name: 'Create all lessons' }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Create all lessons' }).click()
  for (const p of parts) await expect(page.getByRole('link', { name: new RegExp(p) })).toContainText('short screens')
  await expect(page.getByText('Update available')).toHaveCount(0)
  // As they were saved before there were versions.
  await page.evaluate(async () => {
    for (const { name } of await indexedDB.databases()) {
      const db = await new Promise<IDBDatabase>(ok => { const r = indexedDB.open(name!); r.onsuccess = () => ok(r.result) })
      for (const store of db.objectStoreNames) {
        const s = db.transaction(store, 'readwrite').objectStore(store)
        await new Promise<void>(ok => { const r = s.openCursor(); r.onsuccess = () => { const c = r.result; if (!c) return ok(); const row = c.value; if (row?.data?.sig && row.data.steps) { delete row.data.v; c.update(row) } c.continue() } })
      }
      db.close()
    }
  })
  await page.reload()
  await expect(page.getByText('Update available')).toHaveCount(2)
  await page.getByRole('button', { name: 'Update 2 lessons for checkpoints' }).click()
  await page.getByRole('dialog').getByLabel('AI model').selectOption({ label: 'My own chatbot (copy and paste)' })
  await page.getByRole('dialog').getByRole('button', { name: 'Update 2 lessons for checkpoints' }).click()
  await expect(page.getByRole('dialog', { name: 'Update 2 lessons with your chatbot' })).toBeVisible()
  await page.getByRole('button', { name: 'Cancel' }).click()
  await page.getByRole('link', { name: /Going down/ }).click()
  await expect(page.getByText('cumulative checkpoint quizzes')).toBeVisible()
  await page.getByRole('button', { name: 'Keep current' }).click()
  await expect(page.getByText('cumulative checkpoint quizzes')).toHaveCount(0)
  await page.getByRole('button', { name: 'Back to the lessons' }).click()
  await expect(page.getByText('Update available')).toHaveCount(1)
  await page.getByRole('link', { name: /Going faster/ }).click()
  await page.getByRole('button', { name: 'Update', exact: true }).click(); await page.getByRole('dialog').getByRole('button', { name: 'Make lesson' }).click()
  await expect(page.getByText('cumulative checkpoint quizzes')).toHaveCount(0)
  await page.getByRole('button', { name: 'Back to the lessons' }).click()
  await expect(page.getByText('Update available')).toHaveCount(0)
})
