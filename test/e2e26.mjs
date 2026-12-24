// Courses from links (YouTube and arXiv in one field), links added to a course, the view of the upload, and the AI counter. Run test/pdfs.py first. Needs `npm run server`. AI, YouTube and arXiv are simulated.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
const { chromium } = createRequire(process.env.PW ?? '/opt/npm-tools/')('playwright')
const sql = q => execFileSync('npx', ['wrangler', 'd1', 'execute', 'akademiq', '--local', '--command', q], { stdio: 'pipe' })
const code = 'E2E' + String(Date.now()).padStart(22, '0'); sql(`INSERT INTO invites VALUES ('${createHash('sha256').update(code).digest('hex')}', ${Date.now()}, 1); DELETE FROM attempts`)
const U = 'http://localhost:8787/', mail = `l${Date.now()}@example.com`, errs = [], asks = []
let bad = 0; const ok = (n, a, b = true) => { const good = JSON.stringify(a) === JSON.stringify(b); if (!good) bad++; console.log(good ? 'ok  ' : 'FAIL', n, good ? '' : JSON.stringify(a)) }
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-proxy-server'] })
const c = await b.newContext({ viewport: { width: 1200, height: 850 }, serviceWorkers: 'block' }), p = await c.newPage(); p.on('pageerror', e => errs.push('PAGE ' + e.message))
const shot = (n, full) => p.screenshot({ path: `/tmp/shots/l-${n}.png`, fullPage: !!full }), wide = async n => ok(`${n} fits`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
const mm = s => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
let broken = true
const answer = a => {
  if (a.mode === 'watch') return [0, 200, 420].map((s, i) => `=== ${mm(a.video.from + s)} | Section ${i + 1} from ${a.video.from} ===\nAn eigenvector keeps its direction: $Av=\\lambda v$.\n\n- The factor is the **eigenvalue**.`).join('\n') + '\n=== END ==='
  if (a.mode === 'outline') return 'COURSE | Eigenvalues\nTOPIC | What eigenvectors are | Explain them\nPAGES | 1 | 1-3\nTOPIC | Diagonalisation | Do it\nPAGES | 1 | 4-6\nPAGES | 2 | 1-2'
  if (a.mode === 'plan') return 'TOPIC | T1\nPAGES | 1 | 1-3\nTOPIC | Applications | Use them\nPAGES | 1 | 2-3'
  if (a.mode === 'lesson') return `=== IDEA ===\nThe idea of ${a.title}.\n=== EXPLANATION ===\nText $x$\n=== FORMULAS ===\n- **A**: $K$\n=== EXAMPLE ===\nOne.\n=== MISTAKES ===\n- Signs\n=== CARDS ===\nQ: What?\nA: That.\n=== END ===`
  return ''
}
await c.route('**/api/ai', async r => { const post = r.request().postData(), a = JSON.parse(post.split('\n')[0]); a.images = post.split('\n').length - 1; asks.push(a); await new Promise(f => setTimeout(f, 250))
  if (a.mode === 'watch' && a.video.from === 900 && broken) { broken = false; return r.fulfill({ status: 200, json: { error: 'refused' } }) }
  return r.fulfill({ headers: { 'X-AI-Used': 'writes;5;250' }, json: { text: answer(a), model: 'fake', cut: false } }) })
await c.route('**/api/video?*', r => { const id = new URL(r.request().url()).searchParams.get('id'); return id === 'privateprvt' ? r.fulfill({ status: 404, json: { error: 'novideo' } }) : r.fulfill({ json: { id, title: id === 'nolength123' ? 'Applications of eigenvalues' : 'Eigenvectors and eigenvalues, lecture 14', channel: 'Linear Algebra', seconds: id === 'nolength123' ? 0 : 1710 } }) })
await c.route('**/api/arxiv?*', r => r.fulfill({ json: { title: 'A Very Good Filter' } })); await c.route('**/api/arxiv/pdf?*', r => r.fulfill({ contentType: 'application/pdf', body: readFileSync('/tmp/pdf/paper.pdf') }))
await p.goto(U + '#/invite/' + code); await p.fill('input[type=email]', mail); await p.fill('input[type=password]', 'correct horse battery'); await p.click('dialog button.main'); await p.click('text=I saved it'); await p.waitForSelector('.empty')
sql(`UPDATE users SET owner = 0, checks_limit = NULL WHERE email = '${mail}'; INSERT INTO ai_usage (user_id, day, used, writes) SELECT id, '${new Date().toISOString().slice(0, 10)}', 12, 87 FROM users WHERE email = '${mail}'`)

// A course from links
await p.click('.option:has-text("From a link")'); await p.fill('#address', 'https://youtu.be/dQw4w9WgXcQ?si=abc arxiv.org/abs/1706.03762 https://example.com/x https://youtu.be/privateprvt'); await p.click('.join button'); await p.waitForSelector('.papers li >> nth=1'); await p.waitForSelector('[role=alert]')
ok('what did not work stays in the field', await p.inputValue('#address'), 'https://example.com/x https://www.youtube.com/watch?v=privateprvt'); await shot('links', true)
await p.fill('#address', ''); await p.click('text=Suggest topics'); await p.waitForSelector('text=could not open a video'); await p.click('text=Suggest topics'); await p.waitForTimeout(100); await shot('watching'); await p.waitForSelector('.outline'); await shot('outline', true)
ok('a second try goes on where it stopped', asks.filter(a => a.mode === 'watch').map(a => a.video.from), [0, 900, 900]); ok('outline from videos', asks.find(a => a.mode === 'outline').base, 'video')
// The upload is slowed down, so that it can be seen
const cdp = await c.newCDPSession(p); await cdp.send('Network.enable')
await p.selectOption('.detail select', 'short'); await p.click('button.main'); await p.waitForSelector('.topics'); for (let i = 0; i < 100 && asks.filter(a => a.mode === 'lesson').length < 2; i++) await p.waitForTimeout(200); await p.waitForFunction(() => !document.querySelector('.writer') && document.querySelectorAll('.topics .how').length === 2, null, { timeout: 30000 })
const first = asks.filter(a => a.mode === 'lesson'); ok('lessons', first.map(a => [a.title, a.base, a.images > 0]), [['What eigenvectors are', 'video', false], ['Diagonalisation', 'paper', true]]); ok('with the notes', /\[Video Eigenvectors and eigenvalues, lecture 14, part 1\] 0:00 Section 1/.test(first[0].context))
await p.click('.topics a >> nth=0'); await p.waitForSelector('a[href*="youtube.com/watch"]'); ok('leads back to the video', await p.locator('.lesson a[href*="youtube"]').innerText(), 'Eigenvectors and eigenvalues, lecture 14, 0:00 to 15:00'); await p.click('[aria-label="Back to the course"]')
await p.click('text=Source files'); await p.waitForSelector('.files a'); await shot('files'); await p.click('.files a:has-text("Eigenvectors")'); await p.waitForSelector('.read h3'); await shot('notes'); ok('sections', await p.locator('.read h3').count(), 6)

// Links for a course that exists
await p.click('[aria-label="Back"]'); await p.click('text=Add link'); await p.fill('#address', 'youtu.be/dQw4w9WgXcQ'); await p.click('.join button'); await p.waitForSelector('text=already in the course')
await p.fill('#address', 'youtu.be/nolength123'); await p.click('.join button'); await p.waitForSelector('.length input'); ok('needs the length', await p.isDisabled('button.main')); await p.fill('.length input', '12:30'); await shot('add', true); await p.click('button.main'); await p.waitForSelector('.topics'); await p.waitForFunction(() => document.querySelectorAll('.topics li').length === 3 && !document.querySelector('.writer'), null, { timeout: 30000 })
ok('new and extended topics', await p.locator('.topics b').allInnerTexts(), ['What eigenvectors are', 'Diagonalisation', 'Applications']); ok('the extended one was written again', asks.filter(a => a.mode === 'lesson').slice(2).map(a => a.title).sort(), ['Applications', 'What eigenvectors are'])
await p.setViewportSize({ width: 390, height: 800 }); await p.waitForTimeout(300); await wide('course'); await shot('course-phone'); await p.goto(U + '#/new/link'); await p.waitForTimeout(300); await wide('links'); await shot('links-phone')

// What is being uploaded
await p.waitForTimeout(3000); await p.goto(U + '#/new'); await p.setViewportSize({ width: 1200, height: 850 }); await p.fill('.new input[required]', 'Control engineering'); const pdf = readFileSync('/tmp/pdf/paper.pdf'), big = (n, i) => Buffer.concat([pdf, Buffer.from(`\n%${i}`), Buffer.alloc(n, 32)])
await p.setInputFiles('input[type=file]', [1, 2, 3].map(i => ({ name: `Lecture ${i}.pdf`, mimeType: 'application/pdf', buffer: big(i * 1.5e6, i) }))); await p.waitForTimeout(300)
await cdp.send('Network.emulateNetworkConditions', { offline: false, latency: 20, downloadThroughput: -1, uploadThroughput: 700_000 })
await p.click('button:has-text("Create course")'); await p.waitForSelector('.tabs, .sorting'); await p.goto(U + '#/'); await p.waitForFunction(() => /Uploading/.test(document.querySelector('.sync')?.textContent ?? ''), null, { timeout: 20000 }); await p.click('.sync'); await p.waitForSelector('.uploads li.up-done', { timeout: 20000 }); await p.waitForTimeout(1500); await shot('uploading')
const seen = await p.locator('.uploads .up-now .up-state').innerText(); ok('percent of the file that is on its way', /^[1-9]\d? %/.test(seen)); await p.setViewportSize({ width: 390, height: 800 }); await wide('upload'); await shot('uploading-phone')
await p.waitForSelector('text=Everything is synced', { timeout: 30000 }); ok('all done', await p.locator('.uploads .up-done').count(), 3); await shot('uploaded-phone'); await p.keyboard.press('Escape')

// The counter
await p.reload(); await p.waitForSelector('.quota'); await p.waitForTimeout(500); await wide('main page'); await shot('home-phone'); await p.click('.quota'); await p.waitForSelector('.quota-tile'); await shot('quota-phone'); await p.keyboard.press('Escape')
await p.setViewportSize({ width: 1200, height: 850 }); await p.waitForTimeout(200); await shot('home'); await p.evaluate(() => document.documentElement.dataset.theme = 'dark'); await p.click('.quota'); await shot('quota-dark')
console.log('ERR', errs); await b.close(); process.exit(bad || errs.length ? 1 : 0)
