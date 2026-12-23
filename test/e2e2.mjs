import { createRequire } from 'node:module'
const { chromium } = createRequire('/opt/npm-tools/')('playwright')
const RT = '/mnt/user-data/uploads/Regelungstechni_950877722__S26__20261222_1203.zip'
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-proxy-server'] })
const errs = []
const device = async (w, h) => { const c = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1.5, hasTouch: true }); const p = await c.newPage(); p.on('pageerror', e => errs.push('PAGE ' + e.message)); p.on('console', m => { if (m.type() === 'error') errs.push('CON ' + m.text()) }); return { c, p, cdp: await c.newCDPSession(p) } }
const synced = p => p.waitForFunction(() => document.querySelector('.sync')?.textContent === 'Synced', null, { timeout: 240000 })
const draw = async (d, y, sel = '.pane.work .surface') => { const box = await d.p.locator(sel).boundingBox(); const e = (type, x, yy, force) => d.cdp.send('Input.dispatchMouseEvent', { type, x: box.x + x, y: box.y + yy, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force }); await e('mousePressed', 60, y, .4); for (let i = 1; i < 30; i++) await e('mouseMoved', 60 + i * 9, y + 10 * Math.sin(i / 2), .4); await e('mouseReleased', 330, y, 0); await d.p.waitForTimeout(450) }
const ink = p => p.evaluate(async () => { const out = {}; for (const d of await indexedDB.databases()) { const db = await new Promise(r => { const q = indexedDB.open(d.name); q.onsuccess = () => r(q.result) }); const rows = await new Promise(r => { const q = db.transaction('records').objectStore('records').index('kind').getAll('ink'); q.onsuccess = () => r(q.result) }); for (const x of rows) out[x.id.slice(0, 1) + x.id.split(':').pop()] = x.data.strokes.length; db.close() } return JSON.stringify(out) })
const A = await device(1280, 800)
// course first, account later: local work must move along
await A.p.goto('http://localhost:8787/'); await A.p.setInputFiles('input[type=file]', RT); await A.p.waitForSelector('.big-line'); await A.p.click('dialog button.main'); await A.p.waitForSelector('text=Course is ready', { timeout: 300000 }); await A.p.click('text=Open course'); await A.p.click('.chip:has-text("Ü4.1")'); await A.p.waitForTimeout(1500)
await draw(A, 90)
await A.p.goto('http://localhost:8787/#/invite/E2E00-00000-00000-00000-00001'); await A.p.waitForSelector('dialog'); await A.p.screenshot({ path: '/tmp/shots/a1.png' })
await A.p.fill('input[type=email]', 'can@example.com'); await A.p.fill('input[type=password]', 'correct horse battery'); await A.p.click('dialog button.main'); await A.p.waitForSelector('.code'); await A.p.screenshot({ path: '/tmp/shots/a2.png' }); await A.p.click('text=I saved it')
await A.p.click('text=Move to my account'); let t = Date.now(); await A.p.waitForTimeout(1500); await synced(A.p); console.log('uploaded in', (Date.now() - t) / 1000, 's')
// second device, portrait
const B = await device(800, 1200)
await B.p.goto('http://localhost:8787/'); await B.p.click('text=Sign in >> nth=0'); await B.p.fill('input[type=email]', 'CAN@example.com'); await B.p.fill('input[type=password]', 'correct horse battery'); await B.p.click('dialog button.main'); await B.p.waitForSelector('.courses a', { timeout: 30000 }); await synced(B.p)
await B.p.click('.courses a'); await B.p.click('.chip:has-text("Ü4.1")'); await B.p.waitForTimeout(3000); console.log('B sees ink', await ink(B.p)); await B.p.screenshot({ path: '/tmp/shots/b1.png' })
// both write on the same page, B offline
await A.p.click('.courses a'); await A.p.click('.chip:has-text("Ü4.1")'); await A.p.waitForTimeout(1200)
await B.c.setOffline(true); await draw(B, 150); await draw(A, 200); await draw(A, 260); await A.p.waitForTimeout(4000)
await B.p.reload(); await B.p.waitForTimeout(2500); console.log('B offline after reload', await ink(B.p), await B.p.locator('.where h1').innerText()); await B.p.screenshot({ path: '/tmp/shots/b2.png' })
await B.c.setOffline(false); await B.p.waitForTimeout(5000); await A.p.evaluate(() => document.dispatchEvent(new Event('visibilitychange'))); await A.p.waitForTimeout(3000)
console.log('merged A', await ink(A.p), 'B', await ink(B.p))
// write on the PDF, then AI check
await draw(A, 60, '.pane:not(.work) .surface'); console.log('with PDF ink', await ink(A.p))
await A.p.click('text=Check my work'); await A.p.waitForSelector('.verdict', { timeout: 60000 }); await A.p.waitForTimeout(400); await A.p.screenshot({ path: '/tmp/shots/a3.png' })
console.log('ai calls', await (await fetch('http://127.0.0.1:9911/log')).text())
// a problem without solution: remove the link by hand, ask the AI
await A.p.goto('http://localhost:8787/#/'); await A.p.waitForTimeout(300); await A.p.click('.courses a'); await A.p.click('.tabs >> text=Sorting'); await A.p.fill('input[type=search]', 'LP3_RT_Uebung_04'); await A.p.waitForTimeout(300); await A.p.selectOption('[aria-label^="Sheet for"]', ''); await A.p.waitForTimeout(400)
await A.p.screenshot({ path: '/tmp/shots/a4.png' }); await A.p.fill('input[type=search]', 'Uebung_04_Angabe'); await A.p.click('text=3 problems, edit'); await A.p.waitForTimeout(2500); await A.p.screenshot({ path: '/tmp/shots/a5.png' }); await A.p.goBack(); await A.p.click('.tabs >> text=Exercises'); await A.p.click('.chip:has-text("Ü4.1")'); await A.p.click('.pane-tabs >> text=Solution'); await A.p.click('text=Write a solution with AI'); await A.p.waitForSelector('.unofficial', { timeout: 30000 }); await A.p.waitForTimeout(300); await A.p.screenshot({ path: '/tmp/shots/a6.png' })
// re-import: the manual correction stays
await A.p.goto('http://localhost:8787/#/'); await A.p.setInputFiles('input[type=file]', RT); await A.p.waitForSelector('.big-line'); await A.p.waitForTimeout(300); await A.p.click('dialog button.main'); await A.p.waitForSelector('text=Course is ready', { timeout: 300000 }); await A.p.click('text=Check the sorting'); await A.p.waitForTimeout(400); console.log('after re-import:', await A.p.locator('.sorting>p').innerText(), await ink(A.p))
await A.p.goto('http://localhost:8787/#/settings'); await A.p.waitForTimeout(300); await A.p.screenshot({ path: '/tmp/shots/a7.png', fullPage: true })
console.log('ERRORS', [...new Set(errs)])
await b.close()
