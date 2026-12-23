// Writes with real pen and touch events on the real study page, and breaks the database on the way.
// Usage: npx vite build && npx vite preview --port 8811, then: node test/e2e-pen.mjs
import { createRequire } from 'node:module'
const { chromium } = createRequire('/opt/npm-tools/')('playwright')
const U = process.env.APP ?? 'http://localhost:8811/', SHOTS = process.env.SHOTS ?? '/tmp/penshots'
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-proxy-server'] })
let bad = 0
const ok = (name, got, want) => { const good = JSON.stringify(got) === JSON.stringify(want); if (!good) bad++; console.log(good ? 'ok  ' : 'FAIL', name, good ? '' : `got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`) }
const context = async (width = 1280, height = 800, deviceScaleFactor = 1.5) => {
  const c = await b.newContext({ viewport: { width, height }, deviceScaleFactor, hasTouch: true, serviceWorkers: 'block' })
  await c.addInitScript(() => {
    localStorage.setItem('akademiq-finger-asked', '1')
    const put = IDBObjectStore.prototype.put, open = indexedDB.open.bind(indexedDB); window.links = []
    IDBObjectStore.prototype.put = function (...a) { if (localStorage.getItem('test-full')) throw new DOMException('full', 'QuotaExceededError'); return put.apply(this, a) }
    IDBFactory.prototype.open = function (...a) { if (localStorage.getItem('test-dead')) throw new DOMException('Internal error', 'UnknownError'); const q = open(...a); q.addEventListener('success', () => window.links.push(q.result)); return q }
  })
  return c
}
const errors = []
const tab = async c => { const p = await c.newPage(); p.on('pageerror', e => errors.push(e.message)); p.cdp = await c.newCDPSession(p); return p }
/** What is really stored: strokes per page, read with a connection of its own. */
const stored = p => p.evaluate(async () => { const d = await new Promise(r => { const q = indexedDB.open('akademiq-local'); q.onsuccess = () => r(q.result) }); const rows = await new Promise(r => { const q = d.transaction('records').objectStore('records').index('kind').getAll('ink'); q.onsuccess = () => r(q.result) }); d.close(); return Object.fromEntries(rows.map(x => [x.id, x.data.strokes.length])) })
const seed = p => p.evaluate(async () => {
  const d = await new Promise(r => { const q = indexedDB.open('akademiq-local'); q.onsuccess = () => r(q.result) }), tx = d.transaction('records', 'readwrite'), at = Date.now()
  const put = (kind, data) => tx.objectStore('records').put({ key: `${kind}:${data.id}`, kind, id: data.id, courseId: data.courseId ?? '', data, rev: 0, dirty: 1 })
  put('course', { id: 'c1', title: 'Test', lang: 'en', moodleKey: null, createdAt: at, importedAt: at, ai: false, from: 'topic' })
  const markers = [1, 2, 3, 4, 5].map(n => ({ id: String(n), label: String(n), title: 'A rather long name of a problem ' + n, points: 4, page: 1, y: 0 }))
  const file = { id: 'q', courseId: 'c1', path: 'practice/q1', name: 'Exercise sheet with a long name', folder: 'AI practice', order: 1, sha: 'practice-q', size: 0, mime: 'text/x-practice', category: 'exercise', forId: null, bands: [], markers }
  put('file', file); for (const m of markers) put('typeset', { id: `q/${m.id}`, courseId: 'c1', sha: 'practice-q', solutionSha: 'ai', text: 'Compute the slope at $x=-2$.', solution: 'It is $\\alpha$.', images: [], doubt: false, model: 'x', at })
  put('attempt', { id: 'try', courseId: 'c1', file, minutes: 90, startedAt: at, used: 0, since: at, pauses: 0, state: 'running', frozen: false, marks: {}, at })
  await new Promise(r => { tx.oncomplete = r }); d.close() })
const surface = '.pane.work .surface'
const pen = async (p, type, x, y, force = 0.4) => p.cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force })
const at = async (p, sel = surface) => { const box = await p.locator(sel).boundingBox(); return (x, y) => [box.x + x, box.y + y] }
const line = async (p, o, x, y, up = true) => { await pen(p, 'mousePressed', ...o(x, y)); for (let i = 1; i < 5; i++) await pen(p, 'mouseMoved', ...o(x + i * 8, y + i % 2 * 6)); if (up) await pen(p, 'mouseReleased', ...o(x + 32, y), 0) }
const touch = (p, type, o, pts) => p.cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts.map(([x, y, id]) => { const [a, c] = o(x, y); return { x: a, y: c, id, radiusX: 9, radiusY: 9, force: 0.5 } }) })
const mark = p => p.locator('.saved').getAttribute('aria-label')
const says = (p, t) => p.waitForFunction(t => document.querySelector('.saved')?.getAttribute('aria-label') === 'Handwriting: ' + t, t, { timeout: 12000 }).then(() => true, () => false)
const study = async (p, n = 1) => { await p.goto(`${U}#/c/c1/p/q/${n}`); await p.waitForSelector(surface); await p.waitForTimeout(250) }
const W = n => `w:q/${n}:0`

let c = await context(), p = await tab(c)
await p.goto(U); await p.waitForTimeout(600); await seed(p); await p.evaluate(() => { location.hash = '/c/c1/p/q/1' }); await p.reload(); await p.waitForSelector(surface); await p.waitForTimeout(400)
let o = await at(p), n = 0
const some = async (k, gap = 0) => { for (let i = 0; i < k; i++, n++) { await line(p, o, 40 + (n % 9) * 45, 60 + Math.floor(n / 9) * 14); if (gap) await p.waitForTimeout(gap) } }

await some(3); ok('mark after writing', await says(p, 'Saved'), true); ok('three strokes stored', (await stored(p))[W(1)], 3)
ok('strokes know when they began', await p.evaluate(async () => { const d = await new Promise(r => { const q = indexedDB.open('akademiq-local'); q.onsuccess = () => r(q.result) }); const s = await new Promise(r => { const q = d.transaction('records').objectStore('records').get('ink:w:q/1:0'); q.onsuccess = () => r(q.result.data.strokes) }); d.close(); return s.every(x => Date.now() - x.at < 60000) }), true)
// Fast writing: something is stored before the first pause.
let early = 0; const t0 = Date.now(); while (Date.now() - t0 < 2600) { await some(1, 40); if (!early && (await stored(p))[W(1)] > 3) early = Date.now() - t0 } ok('saved within 2 s of fast writing', early > 0 && early < 2000, true); console.log('     first save after', early, 'ms')
// Reload in the middle of it, without waiting.
for (let round = 0; round < 6; round++) { await some(2 + round); await p.reload(); await p.waitForSelector(surface); await p.waitForTimeout(500); o = await at(p); ok(`reload right after a stroke, round ${round + 1}`, (await stored(p))[W(1)], n) }
// Reload while the pen is down.
await line(p, o, 300, 300, false); n++; await p.reload(); await p.waitForSelector(surface); await p.waitForTimeout(500); o = await at(p); ok('reload with the pen down', (await stored(p))[W(1)], n); await pen(p, 'mouseReleased', 1, 1, 0)
// Close the tab.
await some(4); let q = await tab(c); await p.close(); p = q; await study(p); o = await at(p); ok('tab closed right after a stroke', (await stored(p))[W(1)], n)
await some(4); q = await tab(c); await p.close({ runBeforeUnload: true }); p = q; await study(p); o = await at(p); await p.waitForTimeout(300); ok('tab closed by hand right after a stroke', (await stored(p))[W(1)], n)
ok('no copy stays behind', await p.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('akademiq-unsaved')).length), 0)
// The browser closes the connection.
await p.evaluate(() => window.links.forEach(l => l.close())); await some(3); ok('mark after a lost connection', await says(p, 'Saved'), true); ok('saved after a lost connection', (await stored(p))[W(1)], n)
// A full device, writing on, reload, and then there is space again.
const boxes = () => p.evaluate(() => [...document.querySelectorAll('.study>.bar>*,.where>b,.where>span:not(.saved-alert),.pane,.surface,.toolbar')].map(e => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].map(Math.round).join() }))
const calm = await boxes(); await p.screenshot({ path: `${SHOTS}/saved.png` })
await p.evaluate(() => localStorage.setItem('test-full', '1')); await some(2); ok('a full device is shown', await says(p, 'Not saved'), true); ok('nothing moved', await boxes(), calm); await p.screenshot({ path: `${SHOTS}/failed.png` })
await p.click('.saved'); await p.waitForTimeout(150); await p.screenshot({ path: `${SHOTS}/dialog.png` }); console.log('     says:', (await p.locator('dialog').innerText()).replace(/\s+/g, ' ')); await p.click('dialog >> text=Try again'); await p.click('text=Keep writing')
await some(2); await p.reload(); await p.waitForSelector(surface); await p.waitForTimeout(600); o = await at(p); ok('after a reload it still says so', await says(p, 'Not saved'), true); ok('not stored yet', (await stored(p))[W(1)], n - 4)
await p.click('[aria-label="Main page"]'); await p.waitForTimeout(500); ok('other pages say it too', /not saved yet/.test(await p.locator('.storage-note').innerText().catch(() => '')), true); await p.screenshot({ path: `${SHOTS}/note.png` })
await p.evaluate(() => localStorage.removeItem('test-full')); await study(p); o = await at(p); ok('recovers by itself', await says(p, 'Saved'), true); ok('and everything is there', (await stored(p))[W(1)], n)
// The database does not open at all.
await p.evaluate(() => localStorage.setItem('test-dead', '1')); await p.evaluate(() => window.links.forEach(l => l.close())); await some(3); ok('a dead database is shown', await says(p, 'Not saved'), true)
await p.reload(); await p.waitForTimeout(3500); ok('a start without database says why', /does not answer/.test(await p.locator('.storage-note').innerText().catch(() => '')), true); await p.screenshot({ path: `${SHOTS}/dead.png` })
await p.evaluate(() => localStorage.removeItem('test-dead')); await p.waitForSelector(surface, { timeout: 12000 }); ok('comes back without a reload', await says(p, 'Saved'), true); o = await at(p); ok('with every stroke', (await stored(p))[W(1)], n)
// Quick changes between problems, also with the pen down.
const before = await stored(p), step = async (k, how) => { await p.locator(`[aria-label="${how} problem"]`).evaluate(e => e.click()); void k }
for (let r = 0; r < 4; r++) for (const how of ['Next', 'Next', 'Previous', 'Previous']) { await line(p, o, 60 + r * 60, 400 + (r % 2) * 30, r % 2 === 0); await step(p, how); await p.waitForTimeout(15); if (r % 2) await pen(p, 'mouseReleased', 1, 1, 0) }
await says(p, 'Saved'); const after = await stored(p); ok('quick changes: strokes per problem', [1, 2, 3].map(k => after[W(k)] - (before[W(k)] ?? 0)), [4, 8, 4]); n += 4
// Erase, leave at once.
await p.click('[aria-label=Eraser]'); await pen(p, 'mousePressed', ...o(60, 380)); for (let i = 0; i < 12; i++) await pen(p, 'mouseMoved', ...o(60 + i * 24, 415)); const had = (await stored(p))[W(1)]; await step(p, 'Next'); await pen(p, 'mouseReleased', 1, 1, 0); await says(p, 'Saved'); await p.waitForTimeout(400); const has = (await stored(p))[W(1)]; ok('leaving while erasing keeps the change', has !== had, true); n = has
await step(p, 'Previous'); await p.waitForTimeout(400); o = await at(p); await p.click('[aria-label=Undo]', { trial: false, timeout: 500 }).catch(() => {}); await p.click('[aria-label=Pen]')
// A crash of the page: at most what was written in the last 1.5 s may be missing.
q = await tab(c); await p.bringToFront(); const t1 = Date.now(); let k = 0; while (Date.now() - t1 < 4000) { await some(1, 100); k++ } const per = k / 4; void p.cdp.send('Page.crash').catch(() => {}); await q.waitForTimeout(500); p = q; await p.bringToFront(); await study(p); o = await at(p); const left = (await stored(p))[W(1)]; ok('a crash loses at most 2 s', n - left <= per * 2, true); console.log('     lost', n - left, 'of', k); n = left
// A newer version opens the database in another window.
await p.evaluate(() => new Promise(r => { const q = indexedDB.open('akademiq-local', 2); q.onsuccess = () => { q.result.close(); r() } })); await some(2); ok('an old window saves after a newer version came', await says(p, 'Saved'), true); ok('and nothing is missing', (await stored(p))[W(1)], n); ok('it says so', /newer version/.test(await p.locator('.storage-note').innerText()), true); await p.screenshot({ path: `${SHOTS}/newer.png` })
await c.close()

// The exam page, and a phone with a finger.
c = await context(390, 760, 2); p = await tab(c); await p.goto(U); await p.waitForTimeout(500); await seed(p); await p.evaluate(() => { localStorage.setItem('akademiq-tools', '{"finger":true}'); location.hash = '/c/c1/p/q/1' }); await p.reload(); await p.waitForSelector('.phone-switch'); await p.click('text=My work'); await p.waitForTimeout(300); o = await at(p)
const f = async (pts, up) => { await touch(p, 'touchStart', o, [[...pts[0], 1]]); for (const q of pts.slice(1)) await touch(p, 'touchMove', o, [[...q, 1]]); if (up !== false) await touch(p, 'touchEnd', o, []) }
await f([[60, 60], [90, 70], [120, 60]]); await says(p, 'Saved'); ok('a finger writes', (await stored(p))[W(1)], 1); await p.screenshot({ path: `${SHOTS}/phone1.png` })
await f([[60, 300], [62, 298]], false); await touch(p, 'touchStart', o, [[62, 298, 1], [200, 300, 2]]); for (let i = 1; i <= 15; i++) await touch(p, 'touchMove', o, [[62 - i * 2, 298 - i * 12, 1], [200 + i * 4, 300 - i * 12, 2]]); await touch(p, 'touchEnd', o, []); await p.waitForTimeout(500)
ok('two fingers write nothing', (await stored(p))[W(1)], 1); await p.screenshot({ path: `${SHOTS}/phone2.png` })
await p.evaluate(() => localStorage.setItem('test-full', '1')); await f([[60, 60], [90, 70], [120, 60]]); await says(p, 'Not saved'); await p.screenshot({ path: `${SHOTS}/phone3.png` }); await p.evaluate(() => localStorage.removeItem('test-full')); ok('phone recovers', await says(p, 'Saved'), true)
await p.setViewportSize({ width: 1280, height: 800 }); await p.goto(`${U}#/c/c1/a/try/1`); await p.waitForSelector(surface); await p.waitForTimeout(300); o = await at(p); await line(p, o, 60, 60); await p.waitForTimeout(300); ok('exam: saved mark', await says(p, 'Saved'), true); ok('exam: stored', (await stored(p))['e:try:1:w:0'], 1); await p.screenshot({ path: `${SHOTS}/exam.png` })
await p.setViewportSize({ width: 800, height: 1280 }); await p.goto(`${U}#/c/c1/p/q/1`); await p.waitForTimeout(1500); await p.screenshot({ path: `${SHOTS}/portrait.png` })
await c.close(); await b.close()
console.log('page errors', [...new Set(errors)]); console.log(bad ? `${bad} FAILED` : 'all good'); process.exit(bad ? 1 : 0)
