// The lecture beside a problem, choosing a model, and the pens. Server and AI are stand-ins. Needs `npm run build && npx vite preview --port 4173`.
import { createRequire } from 'node:module'
import { mkdirSync, readFileSync } from 'node:fs'
const { chromium } = createRequire('/opt/npm-tools/')('playwright')
const U = 'http://localhost:4173/', errs = [], asks = [], pdf = readFileSync(new URL('./samples/exercise.pdf', import.meta.url)).toString('base64'); mkdirSync('/tmp/shots', { recursive: true })
let bad = 0; const ok = (n, got, want) => { const g = JSON.stringify(got) === JSON.stringify(want); if (!g) bad++; console.log(g ? 'ok  ' : 'FAIL', n, g ? '' : `got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`) }
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-proxy-server'] })
const c = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1205, height: 753 }, deviceScaleFactor: 1.5, hasTouch: true }), p = await c.newPage(); p.on('pageerror', e => errs.push(e.message))
await c.route('**/api/**', async r => {
  const u = r.request().url()
  if (/\/models$/.test(u)) return r.fulfill({ json: [{ id: 'gemini:gemini-3.8-flash', until: Date.now() + 3600e3 }, { id: 'gemini:gemini-3.5-flash-lite' }, { id: 'openrouter:openrouter/free' }] })
  if (!/\/ai$/.test(u)) return r.fulfill({ json: /records/.test(u) ? [] : { limit: { courses: 9, bytes: 1e9 }, used: { courses: 1, bytes: 1 }, ai: { checks: { used: 3, limit: 40 }, writes: { used: 5, limit: 250 } } } })
  const a = JSON.parse(r.request().postData().split('\n')[0]); asks.push([a.mode, a.model ?? null]); await new Promise(f => setTimeout(f, 700))
  return r.fulfill({ json: { model: a.model ?? 'fake', cut: false, text: '=== IDEA ===\nA new idea.\n=== EXPLANATION ===\nThe new text.\n=== CARDS ===\nQ: a\nA: b\n=== END ===' } }).catch(() => {})
})
await p.addInitScript(() => { localStorage.setItem('akademiq-token', 'x'); localStorage.setItem('akademiq-user', JSON.stringify({ id: 'u', email: 'a@b.de' })); localStorage.setItem('akademiq-finger-asked', '1') })
await p.goto(U); await p.waitForTimeout(800)
await p.evaluate(async pdf => {
  const db = await new Promise(r => { const q = indexedDB.open('akademiq-u'); q.onsuccess = () => r(q.result) }), tx = db.transaction(['records', 'blobs', 'meta'], 'readwrite'), now = Date.now()
  const put = (kind, data) => tx.objectStore('records').put({ key: `${kind}:${data.id}`, kind, id: data.id, courseId: data.courseId ?? '', data, rev: 1, dirty: 0 })
  put('course', { id: 'c1', title: 'Machine Learning', lang: 'en', depth: 'short', moodleKey: null, createdAt: now, importedAt: now })
  put('file', { id: 'f1', courseId: 'c1', path: 'e', name: 'Exercise 01 - Linear regression.pdf', folder: '', order: 0, sha: 'S', size: 1, mime: 'application/pdf', category: 'exercise', forId: null, bands: [{ top: .05, bottom: .95 }], markers: [1, 2].map(n => ({ id: `${n}`, label: `${n}`, title: `Part ${n}`, points: 4, page: 1, y: n * .2 })) })
  put('plan', { id: 'c1', courseId: 'c1', model: 'x', at: now, known: ['f1'], topics: ['Linear regression', 'Nearest neighbours'].map((title, i) => ({ id: 't' + (i + 1), title, summary: 'What it is and when to use it.', sources: [], problems: i ? [] : ['f1/1'] })) })
  put('lesson', { id: 'c1/t1', courseId: 'c1', model: 'gemini-3.8-flash', at: now, images: [], cards: [], extras: true, sections: [{ kind: 'idea', text: 'Fit a line that is **closest** to all points.' }, { kind: 'explanation', text: Array(14).fill('We minimise the squared error $L(w)=\\sum_i (y_i - w^T x_i)^2$ over all weights. Setting the gradient to zero gives the normal equations.').join('\n\n') }, { kind: 'formulas', text: '$$w^* = (X^T X)^{-1} X^T y$$' }, { kind: 'mistakes', text: 'Forgetting the bias.' }] })
  tx.objectStore('blobs').put(new Blob([Uint8Array.from(atob(pdf), c => c.charCodeAt(0))], { type: 'application/pdf' }), 'S'); tx.objectStore('meta').put(false, 'write:c1'); tx.objectStore('meta').put(1, 'texts:c1'); tx.objectStore('meta').put(1, 'chance:c1')
  await new Promise(r => { tx.oncomplete = r }); db.close()
}, pdf)
const shot = n => p.screenshot({ path: `/tmp/shots/${n}.png` }), wide = async n => ok('not too wide: ' + n, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
await p.goto(U + '#/c/c1/p/f1/1'); await p.reload(); await p.waitForSelector('.pane.work .surface'); await p.waitForTimeout(500)
const tab = n => p.click(`.pane-tabs button:text-is("${n}")`)
await tab('Lecture'); await p.waitForSelector('.lecture .part.idea'); await p.waitForTimeout(300); await shot('lecture'); await wide('lecture')
ok('its own topic', await p.locator('.lecture-topic').inputValue(), 't1')
const top = () => p.evaluate(() => Math.round(document.querySelector('.lecture').scrollTop))
await p.hover('.lecture'); await p.mouse.wheel(0, 500); await p.waitForTimeout(500); const was = await top(); await tab('Problem'); await p.waitForTimeout(300); await tab('Lecture'); await p.waitForTimeout(500); ok('the place is kept', [was > 300, await top()], [true, was])
await p.selectOption('.lecture-topic', 't2'); await p.waitForTimeout(300); ok('a topic without text offers to write it', await p.locator('.lecture button:text-is("Write this topic")').count(), 1); await p.selectOption('.lecture-topic', 't1')
// Write it again with a chosen model, then switch back.
await p.click('text=Make this longer or different'); await p.waitForTimeout(400); await p.selectOption('.write-again .detail select', 'short'); await p.selectOption('.pick-model select', 'gemini:gemini-3.5-flash-lite'); await p.locator('.pick-model').scrollIntoViewIfNeeded(); await shot('model'); await p.click('.pick-model button'); await p.waitForSelector('.lecture >> text=The new text.', { timeout: 8000 }); ok('the chosen model was asked', asks, [['lesson', 'gemini:gemini-3.5-flash-lite']])
await p.click('text=Switch to the version before'); await p.waitForSelector('.lecture >> text=closest'); await p.waitForTimeout(300)
// Pens.
await p.click('.toolbar .pen-now'); await p.waitForSelector('.pen-box'); await p.waitForTimeout(200); await shot('pens'); await p.click('.pen-kinds >> text=Fountain'); await p.click('text=Add to my pens'); await p.keyboard.press('Escape'); await p.waitForTimeout(200)
ok('my pens', await p.locator('.my-pens button').count(), 1)
const cdp = await c.newCDPSession(p), box = await p.locator('.pane.work .surface').boundingBox()
const pen = (type, x, y, force = .4) => cdp.send('Input.dispatchMouseEvent', { type, x: box.x + x, y: box.y + y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, pointerType: 'pen', force })
const draw = async (pts, wait = 0) => { for (const [i, q] of pts.entries()) await pen(i ? 'mouseMoved' : 'mousePressed', q[0], q[1], .25 + .35 * Math.abs(Math.sin(i / 5))); await p.waitForTimeout(wait); await pen('mouseReleased', ...pts.at(-1), 0) }
const wave = (y, x0 = 30) => Array.from({ length: 50 }, (_, i) => [x0 + i * 5, y + 13 * Math.sin(i / 2.2)])
for (const [i, name] of ['Ink pen', 'Ballpoint', 'Fountain pen', 'Brush', 'Pencil', 'Dashed'].entries()) { await p.click('.toolbar .pen-now'); await p.click(`.pen-kinds >> text=${name}`); await p.keyboard.press('Escape'); await p.waitForTimeout(80); await draw(wave(40 + i * 45)) }
for (const [i, name] of ['Line', 'Arrow', 'Rectangle', 'Circle or ellipse', 'Axes'].entries()) { await p.click('.toolbar [aria-label^="Shapes"]'); await p.click(`.toolbar [aria-label="${name}"]`); await draw([[320, 40 + i * 62], [350, 60 + i * 62], [440, 85 + i * 62]]) }
await p.click('.toolbar [aria-label="Pen"]'); await draw(Array.from({ length: 45 }, (_, i) => [130 + 55 * Math.cos(i / 7) + 2 * Math.sin(i), 390 + 50 * Math.sin(i / 7)]), 700)
await p.waitForTimeout(500); await shot('drawn'); await wide('toolbar')
await p.click('.toolbar [aria-label^="Lasso"]'); await draw([[310, 20], [460, 20], [460, 100], [310, 100], [310, 25]]); await p.waitForTimeout(300); await shot('lasso'); ok('the lasso caught something', await p.locator('.sel-actions').count(), 1); await p.click('.sel-actions [aria-label="Make it red"]'); await p.click('.sel-actions >> text=Done')
await p.click('[aria-label="Pen settings"]'); await p.waitForTimeout(200); await shot('settings'); await p.keyboard.press('Escape')
const n = await p.evaluate(async () => { await new Promise(r => setTimeout(r, 600)); const d = await new Promise(r => { const q = indexedDB.open('akademiq-u'); q.onsuccess = () => r(q.result) }); const s = await new Promise(r => { const q = d.transaction('records').objectStore('records').get('ink:w:f1/1:0'); q.onsuccess = () => r(q.result.data.strokes) }); d.close(); return s.map(x => x.n ?? 'ink').sort().join() }); console.log('stored:', n)
await p.setViewportSize({ width: 390, height: 844 }); await p.waitForTimeout(500); await p.click('.phone-switch >> text=Problem'); await tab('Lecture'); await p.waitForTimeout(400); await shot('phone-lecture'); await wide('phone lecture'); await p.click('text=My work'); await p.click('[aria-label="Colours"]'); await p.waitForTimeout(200); await shot('phone-colours'); await p.click('[aria-label="More tools"]'); await p.waitForTimeout(300); await shot('phone-tools'); await wide('phone tools')
console.log('ERR', errs); await b.close(); process.exit(bad || errs.length ? 1 : 0)
