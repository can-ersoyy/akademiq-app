// Choosing what AI writes, and pausing. The server and the AI are stand-ins. Needs `npm run build && npx vite preview --port 4173`.
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
const { chromium } = createRequire('/opt/npm-tools/')('playwright')
const U = 'http://localhost:4173/', errs = [], asks = [], pdf = readFileSync(new URL('./samples/exercise.pdf', import.meta.url)).toString('base64')
let slow = 1500
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-proxy-server'] })
const c = await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } }), p = await c.newPage(); p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (/akademiq/.test(m.text())) console.log('  log:', m.text().slice(0, 300)) })
await c.route('**/api/**', async r => {
  const u = r.request().url()
  if (!/\/ai$/.test(u)) return r.fulfill({ json: /records/.test(u) ? [] : { limit: { courses: 9, bytes: 1e9 }, used: { courses: 1, bytes: 1 } } })
  const a = JSON.parse(r.request().postData().split('\n')[0]); asks.push(`${a.mode}: ${a.title}`); await new Promise(f => setTimeout(f, slow))
  const n = [...a.context.matchAll(/PROBLEM (\d+) is/g)].map(m => m[1])
  return r.fulfill({ json: { model: 'fake', cut: false, text: a.mode === 'typeset' ? n.map(i => `=== PROBLEM ${i} ===\nText of the problem.`).join('\n') + '\n=== END ===' : '=== IDEA ===\nThe idea.\n=== EXPLANATION ===\nThe text.\n=== CARDS ===\nQ: a\nA: b\n=== END ===' } }).catch(() => {})
})
await p.addInitScript(() => { window.locks = { on: 0, asked: 0 }; Object.defineProperty(navigator, 'wakeLock', { value: { request: async () => { locks.on++; locks.asked++; const f = [], l = { released: false, addEventListener: (_, g) => f.push(g), release: async () => { if (l.released) return; l.released = true; locks.on--; f.forEach(g => g()) } }; window.lastLock = l; return l } } }); localStorage.setItem('akademiq-token', 'x'); localStorage.setItem('akademiq-user', JSON.stringify({ id: 'u', email: 'a@b.de' })) })
await p.goto(U); await p.waitForTimeout(800)
await p.evaluate(async pdf => {
  const db = await new Promise(r => { const q = indexedDB.open('akademiq-u'); q.onsuccess = () => r(q.result) }), tx = db.transaction(['records', 'blobs', 'meta'], 'readwrite'), now = Date.now()
  const put = (kind, data) => tx.objectStore('records').put({ key: `${kind}:${data.id}`, kind, id: data.id, courseId: data.courseId ?? '', data, rev: 1, dirty: 0 })
  put('course', { id: 'c1', title: 'Machine Learning', lang: 'en', depth: 'short', moodleKey: null, createdAt: now, importedAt: now })
  const files = [['f1', 'Exercise 01 - Linear regression.pdf', 'exercise'], ['f2', 'Exercise 02 - kNN.pdf', 'exercise'], ['e1', 'Exam 2025.pdf', 'exam']]
  files.forEach(([id, name, category], order) => put('file', { id, courseId: 'c1', path: name, name, folder: '', order, sha: 'S', size: 1, mime: 'application/pdf', category, forId: null, bands: [{ top: .05, bottom: .95 }], markers: [1, 2, 3].map(n => ({ id: `${n}`, label: `${n}`, title: `Part ${n}`, points: 4, page: 1, y: n * .2 })) }))
  put('plan', { id: 'c1', courseId: 'c1', model: 'x', at: now, known: ['f1', 'f2', 'e1'], topics: ['Linear regression', 'Nearest neighbours', 'Decision trees', 'Support vector machines'].map((title, i) => ({ id: 't' + (i + 1), title, summary: 'What it is and when to use it.', sources: [], problems: i < 2 ? [`f${i + 1}/1`] : [] })) })
  put('lesson', { id: 'c1/t1', courseId: 'c1', model: 'x', at: now, images: [], cards: [], extras: true, sections: [{ kind: 'idea', text: 'A line.' }] })
  tx.objectStore('blobs').put(new Blob([Uint8Array.from(atob(pdf), c => c.charCodeAt(0))], { type: 'application/pdf' }), 'S'); tx.objectStore('meta').put(false, 'write:c1'); tx.objectStore('meta').put(1, 'texts:c1'); tx.objectStore('meta').put(1, 'chance:c1')
  await new Promise(r => { tx.oncomplete = r }); db.close()
}, pdf)
const shot = n => p.screenshot({ path: `/tmp/shots/${n}.png` }), wide = async n => { if (await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)) console.log('TOO WIDE', n) }
const settle = async () => { for (let i = 0, last = -1; i < 40; i++) { await p.waitForTimeout(700); const on = await p.locator('button:text-is("Pause")').count(); if (!on && asks.length === last) return; last = asks.length } console.log('NEVER ENDED') }
await p.goto(U + '#/c/c1'); await p.reload(); await p.waitForSelector('.writer'); await p.waitForTimeout(400); await shot('course-phone'); await wide('course')
// The panel answers at once, although the AI is still working.
await p.click('.writer button:text-is("Write everything")'); let t = Date.now(); await p.waitForSelector('button:text-is("Pause")'); console.log('started after', Date.now() - t, 'ms')
await p.waitForFunction(() => /Typesetting|Writing/.test(document.querySelector('.writer').innerText)); t = Date.now(); await p.click('button:text-is("Pause")'); await p.waitForSelector('text=not finished yet'); console.log('paused after', Date.now() - t, 'ms |', (await p.locator('.writer p').first().innerText())); await shot('paused')
t = Date.now(); await p.click('.writer button:text-is("Write everything")'); await p.waitForSelector('button:text-is("Pause")'); console.log('continued after', Date.now() - t, 'ms'); await p.click('button:text-is("Pause")'); await settle(); slow = 500
// The screen stays on while AI works, comes back after a look at another app, and may go off afterwards.
await p.waitForTimeout(5000); const before = await p.evaluate(() => locks.on); await p.click('[aria-label="Write: Nearest neighbours"]'); await p.waitForTimeout(150); const during = await p.evaluate(() => locks.on)
await p.evaluate(() => { void lastLock.release(); document.dispatchEvent(new Event('visibilitychange')) }); await p.waitForTimeout(100); const back = await p.evaluate(() => locks.on); await settle(); await p.waitForTimeout(5000); console.log('screen kept on: before', before, '| during', during, '| after coming back', back, '| at the end', await p.evaluate(() => locks.on))
// One topic alone.
let n = asks.length; await p.click('[aria-label="Write: Support vector machines"]'); await settle(); console.log('one topic:', asks.slice(n).join(' | '))
// The dialog, from the exercises.
await p.goto(U + '#/c/c1/exercises'); await p.waitForTimeout(500); await shot('exercises'); await wide('exercises')
n = asks.length; await p.click('.writer >> text=Choose parts'); await p.waitForSelector('.ai-parts'); await p.locator('.ai-parts summary').first().click(); await p.waitForTimeout(200); await shot('dialog'); await wide('dialog')
console.log('chosen at first:', await p.locator('.ai-parts input:checked').count(), '|', (await p.locator('dialog .fine').last().innerText())); await p.click('dialog button.main'); await settle(); console.log('only exercises:', asks.slice(n).join(' | '))
await p.goto(U + '#/c/c1/t/t3'); await p.waitForTimeout(400); await shot('topic')
await p.setViewportSize({ width: 1200, height: 800 }); await p.goto(U + '#/c/c1'); await p.waitForTimeout(400); await shot('course-tablet'); await p.goto(U + '#/c/c1/exams'); await p.waitForTimeout(400); await shot('exams-tablet')
// Two windows: the second one can pause the first.
slow = 2500; await p.goto(U + '#/c/c1'); await p.click('.writer button:text-is("Write everything")'); await p.waitForTimeout(500); const q = await c.newPage(); await q.goto(U + '#/c/c1'); await q.click('button:text-is("Pause")'); t = Date.now(); await p.waitForSelector('button:text-is("Pause")', { state: 'detached' }); console.log('second window pauses the first after', Date.now() - t, 'ms')
console.log('ERR', errs); await b.close()
