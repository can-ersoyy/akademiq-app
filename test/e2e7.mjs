// Hints and exam mode. Run test/pdfs.py first. Needs `npm run server`. The AI is simulated here.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
const { chromium } = createRequire('/opt/npm-tools/')('playwright')
const code = 'E2E' + String(Date.now()).padStart(22, '0'); execFileSync('npx', ['wrangler', 'd1', 'execute', 'akademiq', '--local', '--command', `INSERT INTO invites VALUES ('${createHash('sha256').update(code).digest('hex')}', ${Date.now()}, 1); DELETE FROM attempts`], { stdio: 'pipe' })
const U = 'http://localhost:8787/', mail = `x${Date.now()}@example.com`, errs = [], asks = []
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-proxy-server'] })
const c = await b.newContext({ viewport: { width: 1200, height: 800 }, hasTouch: true }), p = await c.newPage(); p.on('pageerror', e => errs.push('PAGE ' + e.message)); p.on('console', m => { if (m.type() === 'error' && !/50\d/.test(m.text())) errs.push(m.text().slice(0, 300)) })
const shot = n => p.screenshot({ path: `/tmp/shots/x-${n}.png` })
await c.route('**/api/ai', async r => {
  const a = JSON.parse(r.request().postData().split('\n')[0])
  if (!['hint', 'check'].includes(a.mode)) return r.fulfill({ status: 503, json: { error: 'nokey' } })
  asks.push(a); await new Promise(f => setTimeout(f, 300))
  if (a.mode === 'hint') return r.fulfill({ json: { text: asks.filter(x => x.mode === 'hint').length > 1 ? 'Look again at part **a)**, second line: is $p(x)$ really independent of $y$?' : 'Which rule connects $p(x \\mid y)$ and $p(y \\mid x)$? Write down its general form first.', model: 'fake' } })
  return r.fulfill({ json: { score: a.exam ? a.points / 2 : 3, good: ['The approach is right.'], wrong: [{ what: 'In b) the sign is wrong.', fix: 'Use $-2$.' }], summary: 'Good start.', model: 'fake' } })
})
await p.goto(U + '#/invite/' + code); await p.fill('input[type=email]', mail); await p.fill('input[type=password]', 'correct horse battery'); await p.click('dialog button.main'); await p.click('text=I saved it')
await p.waitForSelector('.empty'); await p.setInputFiles('input[type=file]', '/tmp/pdf/kurs.zip'); await p.waitForSelector('.big-line'); const tick = p.locator('dialog .tick input').last(); if (await tick.isChecked()) await tick.uncheck()
await p.click('dialog button.main'); await p.waitForSelector('text=Course is ready', { timeout: 60000 }); await p.click('text=Open course'); await p.waitForSelector('.tabs'); if (await p.locator('.tabs >> text=Past exams').count()) await p.click('.tabs >> text=Past exams')
await p.waitForSelector('.chip'); await p.waitForTimeout(400); await shot('exams'); console.log('problems', await p.locator('.sheet-name span').allInnerTexts(), await p.locator('.chip').allInnerTexts())
const course = /c\/([^/]+)/.exec(p.url())[1]
const cdp = await c.newCDPSession(p)
const scribble = async (x0, y0, w = 220) => { const s = await p.locator('.pane.work .surface').boundingBox(); const pen = (type, x, y) => cdp.send('Input.dispatchMouseEvent', { type, x: s.x + x, y: s.y + y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force: 0.4 }); await pen('mousePressed', x0, y0); for (let i = 1; i < 40; i++) await pen('mouseMoved', x0 + (w * i) / 40, y0 + 12 * Math.sin(i / 2)); await pen('mouseReleased', x0 + w, y0); await p.waitForTimeout(350) }
await p.click('.chip >> nth=0'); await p.waitForSelector('.hint-button'); await p.waitForTimeout(800)
await p.click('.hint-button'); await p.waitForSelector('.tip-text .rich'); console.log('first hint, pages sent:', asks[0].labels, 'secret shown:', /secret/i.test(await p.locator('.tips').innerText()))
await scribble(60, 90); await p.click('text=Another hint'); await p.waitForSelector('text=2 of 2'); console.log('second hint:', asks[1].labels.at(-1), '| earlier:', asks[1].earlier.length); await shot('hint')
await p.reload(); await p.waitForSelector('.hint-button'); await p.waitForTimeout(600); await p.click('.hint-button'); await p.waitForSelector('text=2 of 2'); console.log('after reload: hints kept, requests:', asks.length)
await p.setViewportSize({ width: 360, height: 780 }); await p.waitForTimeout(500); await shot('hint-phone'); console.log('bar rows on a phone:', Math.round((await p.locator('.study>.bar').boundingBox()).height)); await p.setViewportSize({ width: 1200, height: 800 })
//EXAM
console.log('ERR', [...new Set(errs)]); await b.close()
