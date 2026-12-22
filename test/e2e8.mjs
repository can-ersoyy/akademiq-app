// Courses from a topic, a book and papers, and practice problems. Run test/pdfs.py first. Needs `npm run server`. AI and arXiv are simulated.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
const { chromium } = createRequire('/opt/npm-tools/')('playwright')
const code = 'E2E' + String(Date.now()).padStart(22, '0'); execFileSync('npx', ['wrangler', 'd1', 'execute', 'akademiq', '--local', '--command', `INSERT INTO invites VALUES ('${createHash('sha256').update(code).digest('hex')}', ${Date.now()}, 1); DELETE FROM attempts`], { stdio: 'pipe' })
const U = 'http://localhost:8787/', mail = `n${Date.now()}@example.com`, errs = [], asks = []
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-proxy-server'] })
const c = await b.newContext({ viewport: { width: 1200, height: 850 }, hasTouch: true }), p = await c.newPage(); p.on('pageerror', e => errs.push('PAGE ' + e.message)); p.on('console', m => { if (m.type() === 'error' || /writer/.test(m.text())) errs.push(m.text().slice(0, 300)) })
const shot = (n, full) => p.screenshot({ path: `/tmp/shots/n-${n}.png`, fullPage: !!full })
const answer = a => {
  if (a.mode === 'outline') return a.base === 'paper' ? 'COURSE | A Very Good Filter\nTOPIC | Bayes rule | Know it | Bayes theorem\nTOPIC | The idea | Say what is new\nPAGES | 1 | 1-2\nTOPIC | The method | Follow it\nPAGES | 1 | 3-4' : 'COURSE | Kalman filters\nTOPIC | State space models | Describe a system | State space\nTOPIC | The Kalman gain | Derive the gain | Kalman filter\nTOPIC | History | Not needed | History'
  if (a.mode === 'lesson') return `=== IDEA ===\nThe idea of ${a.title}.\n=== EXPLANATION ===\nIt predicts [S1] and corrects: $x_k = A x_{k-1}$ [S9].\n=== FORMULAS ===\n- **Gain**: $K$\n=== EXAMPLE ===\nOne step.\n=== MISTAKES ===\n- Signs\n=== CARDS ===\nQ: What?\nA: That.\n=== END ===`
  if (a.mode === 'practice') return [1, 2, 3].map(n => `=== PROBLEM ${n} ===\nTITLE: Practice ${n}\nPOINTS: ${n + 3}\n**a)** Compute $K_${n}$ for $P=${n}$, $R=1$.\n\n**b)** What happens for $R \\to 0$?\n=== SOLUTION ${n} ===\n**a)** $K=\\frac{${n}}{${n}+1}$`).join('\n') + '\n=== END ==='
  if (a.mode === 'typeset') return [...a.context.matchAll(/^PROBLEM (\d+)/gm)].map(m => `=== PROBLEM ${m[1]} ===\nTypeset text ${m[1]}`).join('\n') + '\n=== END ==='
  return a.mode === 'hint' ? 'Which quantity shrinks?' : null
}
await c.route('**/api/ai', async r => { const post = r.request().postData(), a = JSON.parse(post.split('\n')[0]); a.images = post.split('\n').length - 1; asks.push(a); const text = answer(a); return r.fulfill({ json: a.mode === 'check' ? { score: 4, good: ['Fine'], wrong: [], summary: 'Good.', model: 'fake' } : { text, model: 'fake', cut: false } }) })
await c.route('**/api/sources?*', r => r.fulfill({ json: [{ title: 'Kalman filter (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Kalman_filter', text: 'Long text' }, { title: 'Other', url: 'https://example.org', text: 'x' }] }))
await c.route('**/api/arxiv?*', r => r.fulfill({ json: { title: 'A Very Good Filter' } })); await c.route('**/api/arxiv/pdf?*', r => r.fulfill({ contentType: 'application/pdf', body: readFileSync('/tmp/pdf/paper.pdf') }))
const settled = async () => { await p.waitForTimeout(1200); await p.waitForFunction(() => !document.querySelector('.writer') && document.querySelector('.topics'), null, { timeout: 40000 }) }, count = m => asks.filter(a => a.mode === m).length
await p.goto(U + '#/invite/' + code); await p.fill('input[type=email]', mail); await p.fill('input[type=password]', 'correct horse battery'); await p.click('dialog button.main'); await p.click('text=I saved it'); await p.waitForSelector('.empty'); await shot('start')

// A topic
await p.click('.option:has-text("From a topic")'); await p.fill('input[required]', 'Kalman filters'); await shot('topic'); await p.click('text=Suggest topics'); await p.waitForSelector('.outline'); await shot('outline')
await p.click('[aria-label="Remove History"]'); await p.click('[aria-label="Move down"] >> nth=0'); await p.click('button.main'); await p.waitForSelector('.topics'); await settled()
console.log('TOPIC  topics', await p.locator('.topics b').allInnerTexts(), '| lessons', count('lesson'), 'practice', count('practice'), 'base', asks.find(a => a.mode === 'lesson').base, '| tabs', await p.locator('.tabs a').allInnerTexts()); await shot('course')
await p.click('.topics a >> nth=0'); await p.waitForSelector('.web a'); console.log('  cited', await p.locator('.web a').allInnerTexts(), '|', await p.locator('.explanation').innerText().then(t => t.replace(/\s+/g, ' ').slice(0, 80))); await shot('lesson', true)
await p.click('text=Make problems'); await p.waitForFunction(() => document.querySelectorAll('.sheets li').length === 2); console.log('  second set, told what exists:', /PROBLEMS THAT ALREADY EXIST/.test(asks.at(-1).context))
await p.click('.chip >> nth=0'); await p.waitForSelector('.read .rich'); await p.waitForTimeout(500); console.log('  problem', (await p.locator('.where').innerText()).replace('\n', ' | '), '| tabs', await p.locator('.pane-tabs button').allInnerTexts(), '| toggles', await p.locator('text=Original').count()); await shot('practice')
const s = await p.locator('.pane.work .surface').boundingBox(), cdp = await c.newCDPSession(p), pen = (type, x, y) => cdp.send('Input.dispatchMouseEvent', { type, x: s.x + x, y: s.y + y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force: .4 })
await pen('mousePressed', 60, 90); for (let i = 1; i < 30; i++) await pen('mouseMoved', 60 + 7 * i, 90 + 10 * Math.sin(i / 2)); await pen('mouseReleased', 270, 90); await p.waitForTimeout(500)
await p.click('.hint-button'); await p.waitForSelector('.tip-text .rich'); let a = asks.at(-1); console.log('  hint: text sent', a.textual, /MODEL SOLUTION/.test(a.context), 'images', a.images)
await p.click('text=Check my work'); await p.waitForSelector('.verdict'); a = asks.at(-1); console.log('  check:', a.labels, a.textual); await p.click('.pane-tabs >> text=Solution'); await p.waitForSelector('.unofficial'); await shot('practice-solution')

// A book
await p.goto(U + '#/new/book'); await p.setInputFiles('input[type=file]', '/tmp/pdf/A_Small_Book.pdf'); await p.waitForSelector('.chapters'); console.log('BOOK   chapters', (await p.locator('.chapters li').allInnerTexts()).map(t => t.replace(/\s+/g, ' ')))
await p.click('.chapters >> text=1 Estimation'); await shot('book'); await p.click('button.main'); await p.waitForSelector('.outline'); console.log('  topics', await p.locator('.outline input').evaluateAll(l => l.map(x => x.value)), '|', await p.locator('text=/Found \\d+/').innerText()); const l0 = count('lesson'); await p.click('button.main:has-text("Create")'); await p.waitForSelector('.topics'); await settled()
a = asks.filter(x => x.mode === 'lesson').at(-1); const ty = asks.filter(x => x.mode === 'typeset').at(-1); console.log('  lessons', count('lesson') - l0, a.base, a.labels, '| typeset', ty.labels); const book = p.url()
await p.click('.tabs >> text=Exercises'); await p.waitForSelector('.chip'); console.log('  exercises', await p.locator('.sheet-name').allInnerTexts(), await p.locator('.chip').allInnerTexts()); await p.click('.chip >> nth=1'); await p.waitForSelector('.read .rich'); await p.click('text=Original'); await p.waitForTimeout(900); await shot('book-problem')
await p.goto(book.replace(/(#\/c\/[^/]+).*/, '$1')); await p.click('text=Add chapters'); await p.waitForSelector('.chapters'); await p.click('.chapters >> text=2 Filters'); await p.click('button.main'); await p.waitForSelector('.outline'); console.log('  more', await p.locator('.outline li').evaluateAll(l => l.map(x => x.querySelector('input').value + ' ' + (x.querySelector('p')?.innerText ?? '')))); await p.click('button.main:has-text("Add")'); await p.waitForSelector('.topics'); await settled(); console.log('  course now', await p.locator('.topics b').allInnerTexts())

// Papers
await p.goto(U + '#/new/papers'); await p.fill('.join input', 'https://arxiv.org/abs/1706.03762'); await p.click('.join button'); await p.waitForSelector('.papers li'); await shot('papers'); await p.click('text=Suggest topics'); await p.waitForSelector('.outline'); console.log('PAPER  sees headings', /\[page 3\] 2 Method/.test(asks.at(-1).context)); await p.click('button.main:has-text("Create")'); await p.waitForSelector('.topics'); await settled(); console.log('  bases', asks.filter(x => x.mode === 'lesson').slice(-3).map(x => `${x.base}:${x.labels.length}`))
await p.goto(U); await p.waitForSelector('.courses li:nth-child(3)'); console.log('HOME  ', (await p.locator('.courses li a').allInnerTexts()).map(t => t.replace(/\s+/g, ' '))); await p.goto(U + '#/analytics'); await p.waitForSelector('.tiles')
await p.setViewportSize({ width: 360, height: 760 }); for (const h of ['new/topic', 'new/book', 'new/papers', '']) { await p.goto(U + '#/' + h); await p.waitForTimeout(400); const w = await p.evaluate(() => document.documentElement.scrollWidth); if (w > 360) console.log('TOO WIDE', h, w) }
await p.goto(U + '#/new/topic'); await p.fill('input[required]', 'x'); await p.click('text=Suggest topics'); await p.waitForSelector('.outline'); await shot('phone-outline', true); await p.goto(U); await p.click('text=Add course'); await p.waitForTimeout(300); await shot('phone-options')
console.log('ERR', [...new Set(errs)]); await b.close()
