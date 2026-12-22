import { createRequire } from 'node:module'
const { chromium } = createRequire('/opt/npm-tools/')('playwright')
const [,, step = 'all'] = process.argv
const U = '/mnt/user-data/uploads/'
export const RT = U + 'Regelungstechni_950877722__S26__20261222_1203.zip', ML = U + 'Maschinelles_Le_950942367__W26_27__20261222_1203.zip'
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-proxy-server'] })
const ctx = await b.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5, hasTouch: true })
const p = await ctx.newPage()
const errs = []
p.on('pageerror', e => errs.push('PAGE ' + e.message)); p.on('console', m => { if (m.type() === 'error') errs.push('CON ' + m.text()) })
await p.goto('http://localhost:8787/')
await p.click('text=Start now >> nth=0'); await p.waitForSelector('.empty'); await p.screenshot({ path: '/tmp/shots/1-empty.png' })
for (const [zip, name] of [[RT, 'rt'], [ML, 'ml']]) {
  const t = Date.now()
  await p.setInputFiles('input[type=file]', zip)
  await p.waitForSelector('.big-line'); 
  await p.click('dialog button.main'); await p.waitForSelector('text=Course is ready', { timeout: 300000 })
  console.log(name, ((Date.now() - t) / 1000).toFixed(1) + 's', await p.locator('dialog p').first().innerText())
  await p.click('text=Open course'); await p.waitForSelector('.tabs'); await p.waitForTimeout(500)
  await p.screenshot({ path: `/tmp/shots/2-${name}.png` })
  await p.click('.tabs >> text=Past exams'); await p.waitForTimeout(400); await p.screenshot({ path: `/tmp/shots/3-${name}-exams.png` })
  await p.click('.tabs >> text=Sorting'); await p.waitForTimeout(400); console.log(await p.locator('.sorting>p').innerText()); await p.screenshot({ path: `/tmp/shots/4-${name}-sort.png` })
  await p.goto('http://localhost:8787/#/'); await p.waitForTimeout(400)
}
await p.screenshot({ path: '/tmp/shots/5-home.png' })
await ctx.storageState({ path: '/tmp/state.json', indexedDB: false }).catch(() => {})
// Study
await p.click('.courses a >> nth=1'); await p.waitForSelector('.sheets'); await p.click('.chip:has-text("Ü4.1")'); await p.waitForTimeout(2500)
await p.screenshot({ path: '/tmp/shots/6-study.png' })
const cdp = await ctx.newCDPSession(p)
const box = await p.locator('.pane.work .surface').boundingBox()
const pen = (type, x, y, force = 0.4, extra = {}) => cdp.send('Input.dispatchMouseEvent', { type, x: box.x + x, y: box.y + y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force, ...extra })
const line = async (pts, f) => { await pen('mousePressed', ...pts[0], f?.(0) ?? 0.4); for (let i = 1; i < pts.length; i++) { await pen('mouseMoved', ...pts[i], f?.(i / pts.length) ?? 0.4); await p.waitForTimeout(6) } await pen('mouseReleased', ...pts.at(-1), 0) }
const wave = (x, y, w, n = 40) => Array.from({ length: n }, (_, i) => [x + (w * i) / n, y + 14 * Math.sin(i / 2.2)])
const strokes = async () => { await p.waitForTimeout(400); return p.evaluate(async () => { const all = []; for (const d of await indexedDB.databases()) { const db = await new Promise(r => { const q = indexedDB.open(d.name); q.onsuccess = () => r(q.result) }); const rows = await new Promise(r => { const q = db.transaction('records').objectStore('records').index('kind').getAll('ink'); q.onsuccess = () => r(q.result) }); all.push(...rows.map(x => [x.id.split(':').slice(-1)[0] + (x.id[0]), x.data.strokes.length])); db.close() } return JSON.stringify(all) }) }
await line(wave(60, 90, 380)); await line(wave(60, 160, 380)); await line(wave(60, 230, 380), t => 0.2 + 0.5 * t)
console.log('three strokes', await strokes())
await p.screenshot({ path: '/tmp/shots/7-ink.png' })
// write, then press hard in the middle and move across the first two lines
await line([[250, 60], [250, 62], ...Array.from({ length: 30 }, (_, i) => [250, 64 + i * 4])], t => (t < 0.1 ? 0.5 : 0.95))
console.log('after hard press erase (2 lines cut -> 5)', await strokes())
await p.screenshot({ path: '/tmp/shots/8-erased.png' })
await p.click('[aria-label=Undo]'); console.log('undo ->3', await strokes())
await p.click('[aria-label=Redo]'); console.log('redo ->5', await strokes()); await p.click('[aria-label=Undo]')
// lift returns to pen
await line(wave(60, 300, 200)); console.log('pen again ->4', await strokes())
// palm: big touch while pen in use, then pinch
const touch = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y, r = 8], id) => ({ x: box.x + x, y: box.y + y, radiusX: r, radiusY: r, id })) })
await p.waitForTimeout(600)
const zoom = () => p.evaluate(() => 0)
await touch('touchStart', [[200, 300], [300, 300]]); for (let i = 1; i <= 10; i++) await touch('touchMove', [[200 - i * 8, 300], [300 + i * 8, 300]]); await touch('touchEnd', [])
await p.waitForTimeout(700); await p.screenshot({ path: '/tmp/shots/9-pinched.png' }); console.log('after pinch, still 4', await strokes())
await touch('touchStart', [[200, 300, 60]]); for (let i = 1; i <= 10; i++) await touch('touchMove', [[200, 300 - i * 10, 60]]); await touch('touchEnd', []); await p.waitForTimeout(500); await p.screenshot({ path: '/tmp/shots/10-palm.png' })
await p.click('.pane-tabs >> text=Solution'); await p.waitForTimeout(1800); await p.screenshot({ path: '/tmp/shots/11-solution.png' })
console.log('buttons', await p.locator('button.main').innerText(), await p.locator('button.main').isDisabled())
// reload keeps ink
await p.reload(); await p.waitForTimeout(2500); console.log('after reload', await strokes())
await p.goto('http://localhost:8787/#/'); await p.waitForTimeout(300)
// reimport
await p.setInputFiles('input[type=file]', RT); await p.waitForSelector('.big-line'); await p.waitForTimeout(300); console.log('target', await p.locator('dialog select option:checked').innerText()); await p.click('dialog button.main'); await p.waitForSelector('text=Course is ready', { timeout: 300000 }); console.log(await p.locator('dialog p').first().innerText(), await strokes())
console.log('ERRORS', errs)
await b.close()
