import { createRequire } from 'node:module'
const { chromium } = createRequire('/opt/npm-tools/')('playwright')
const RT = '/mnt/user-data/uploads/Regelungstechni_950877722__S26__20261222_1203.zip'
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-proxy-server'] })
const c = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5 }); const p = await c.newPage(); const errs = []
p.on('pageerror', e => errs.push('PAGE ' + e.message)); p.on('console', m => { if (['error', 'warning'].includes(m.type())) errs.push(m.text().slice(0, 300)) })
const shot = n => p.screenshot({ path: `/tmp/shots/w-${n}.png` })
await p.goto('http://localhost:8787/#/invite/E2E00-00000-00000-00000-00002'); await p.fill('input[type=email]', `w${Date.now()}@example.com`); await p.fill('input[type=password]', 'correct horse battery'); await p.click('dialog button.main'); await p.click('text=I saved it')
await p.setInputFiles('input[type=file]', RT); await p.waitForSelector('.big-line'); await shot('1-import'); await p.click('dialog button.main'); await p.waitForSelector('text=Course is ready', { timeout: 300000 }); await p.click('text=Open course')
await p.waitForSelector('.topics', { timeout: 120000 }); await p.waitForTimeout(6000); await shot('2-course'); console.log(await p.locator('.writer').innerText())
await p.reload(); await p.waitForTimeout(4000); console.log('after reload:', (await p.locator('.writer .fine').innerText()))
await p.click('.topics a >> nth=0'); await p.waitForSelector('.lesson .part.idea', { timeout: 60000 }); await p.waitForTimeout(2500); await p.screenshot({ path: '/tmp/shots/w-3-topic.png', fullPage: true })
await p.goBack(); await p.click('.tabs >> text=Exercises'); await p.click('.chip:has-text("Ü4.1")'); await p.waitForTimeout(3000)
if (await p.locator('text=Show as text').count()) { console.log('on demand'); await p.click('text=Show as text') }
await p.waitForSelector('.pane .read .content', { timeout: 120000 }); await p.waitForTimeout(1500); await shot('4-problem')
await p.click('.pane-tabs >> text=Solution'); await p.waitForTimeout(800); await shot('5-solution'); await p.click('.seg >> text=Original'); await p.waitForTimeout(1500); await shot('6-original')
await p.goto('http://localhost:8787/#/settings'); await p.click('text=Open admin panel'); await p.waitForSelector('.models li'); await p.waitForTimeout(800); await p.click('text=Test >> nth=1'); await p.waitForSelector('text=Works,', { timeout: 20000 }); await p.click('summary'); await p.screenshot({ path: '/tmp/shots/w-7-admin.png', fullPage: true })
await p.selectOption('[aria-label="Add a model for Writing courses"]', 'gemini:gemini-9-new'); await p.click('[aria-label="Remove gemini-3.8-flash"] >> nth=1'); await p.fill('.limits input >> nth=1', '3'); await p.click('text=Save models and limits'); await p.waitForSelector('text=Saved.')
await p.goto('http://localhost:8787/#/'); await p.click('.courses a'); await p.waitForTimeout(5000); await shot('8-limit'); console.log(await p.locator('.writer').innerText())
console.log('ERR', [...new Set(errs)]); await b.close()
