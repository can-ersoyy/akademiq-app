// Order of courses, main menu, home button and analytics, with made-up courses. Needs `npm run server`.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
const { chromium } = createRequire('/opt/npm-tools/')('playwright')
const code = 'E2E' + String(Date.now()).padStart(22, '0'); execFileSync('npx', ['wrangler', 'd1', 'execute', 'akademiq', '--local', '--command', `INSERT INTO invites VALUES ('${createHash('sha256').update(code).digest('hex')}', ${Date.now()}, 1); DELETE FROM attempts`], { stdio: 'pipe' })
const U = 'http://localhost:8787/', mail = `o${Date.now()}@example.com`, errs = []
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-proxy-server'] })
const device = async (o = {}) => { const c = await b.newContext({ viewport: { width: 1200, height: 800 }, hasTouch: true, ...o }), p = await c.newPage(); p.on('pageerror', e => errs.push('PAGE ' + e.message)); p.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 300)) }); return p }
const p = await device(), shot = (n, q = p) => q.screenshot({ path: `/tmp/shots/o-${n}.png` })
await p.goto(U + '#/invite/' + code); await p.fill('input[type=email]', mail); await p.fill('input[type=password]', 'correct horse battery'); await p.click('dialog button.main'); await p.click('text=I saved it'); await p.waitForSelector('.empty')
await p.evaluate(async () => {
  const name = (await indexedDB.databases()).map(d => d.name).find(n => /^akademiq-(?!local)/.test(n)), db = await new Promise(r => { const q = indexedDB.open(name); q.onsuccess = () => r(q.result) })
  const tx = db.transaction('records', 'readwrite'), put = (kind, data) => tx.objectStore('records').put({ key: `${kind}:${data.id}`, kind, id: data.id, courseId: data.courseId ?? '', data, rev: 0, dirty: 1 })
  const now = Date.now(), D = 864e5, day = n => { const d = new Date(now - n * D); return [d.getFullYear(), String(d.getMonth() + 1).padStart(2, '0'), String(d.getDate()).padStart(2, '0')].join('-') }
  ;['Machine Learning', 'Regelungstechnik und dynamische Systeme', 'Linear Algebra'].forEach((title, c) => {
    const id = 'c' + c; put('course', { id, title, lang: 'en', moodleKey: null, createdAt: now - c, importedAt: now - c, ai: false })
    for (let s = 0; s < 4; s++) { const f = `${id}s${s}`; put('file', { id: f, courseId: id, path: f, name: s < 3 ? `Exercise Sheet ${s + 1}.pdf` : 'Exam SS25.pdf', folder: 'x', order: s, sha: f, size: 1, mime: 'application/pdf', category: s < 3 ? 'exercise' : 'exam', forId: null, bands: [], markers: [1, 2, 3, 4].map(n => ({ id: `${n}`, label: `${s + 1}.${n}`, title: ['Bayes rule', 'Kernels', 'Backpropagation', 'PCA'][n - 1], points: 4, page: 1, y: n / 5 })) })
      for (let n = 1; n <= 3 - c; n++) { put('progress', { id: `${f}/${n}`, courseId: id, status: n < 3 ? 'done' : 'started', pages: 1, at: now - s * D }); put('check', { id: f + n, courseId: id, problemId: `${f}/${n}`, at: now - s * D, score: (s + n) % 6, good: [], wrong: [], summary: '', model: 'x', official: true }) } }
    put('plan', { id, courseId: id, model: 'x', at: now, known: [0, 1, 2, 3].map(s => `${id}s${s}`), topics: ['Probability', 'Linear models', 'Neural networks'].map((t, i) => ({ id: 't' + i, title: t, summary: 'About ' + t, sources: [], problems: [1, 2, 3, 4].map(n => `${id}s${i}/${n}`) })) })
    for (let i = 0; i < 11; i += c + 1) put('time', { id: `${day(i)}:${id}:x`, courseId: id, day: day(i), seconds: 900 + ((i * 1370) % 5000) })
  }); await new Promise(r => { tx.oncomplete = r }); db.close()
})
await p.reload(); await p.waitForSelector('.courses li')
const names = (q = p) => q.locator('.courses h2').allInnerTexts()
console.log('start   ', await names()); await shot('home')
const cdp = await p.context().newCDPSession(p), mid = async (s, n) => { const r = await p.locator(s).nth(n).boundingBox(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 } }
const from = await mid('.grab', 0), to = await mid('.grab', 2), touch = (type, q) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: q ? [q] : [] })
await touch('touchStart', from); for (let i = 1; i <= 12; i++) { await touch('touchMove', { x: from.x + ((to.x - from.x) * i) / 12, y: from.y + 20 }); await p.waitForTimeout(16) }
await p.waitForTimeout(250); await shot('drag'); await touch('touchEnd'); await p.waitForTimeout(500)
console.log('touch   ', await names())
await p.locator('.grab').nth(1).focus(); await p.keyboard.press('ArrowLeft'); await p.waitForTimeout(400); console.log('keyboard', await names(), 'focus on:', await p.evaluate(() => document.activeElement.getAttribute('data-grab')))
await p.reload(); await p.waitForSelector('.courses li'); console.log('reload  ', await names()); await p.waitForSelector('.sync.idle', { timeout: 20000 }); await p.waitForTimeout(1500)
await p.click('.parts >> text=Analytics'); await p.waitForSelector('.tiles'); await p.screenshot({ path: '/tmp/shots/o-analytics.png', fullPage: true })
await p.selectOption('.title-row select', 'c0'); await p.waitForTimeout(300); await p.locator('.day-row button').nth(12).hover(); await p.screenshot({ path: '/tmp/shots/o-analytics-one.png', fullPage: true }); console.log(await p.locator('.stats [role=status]').innerText())
for (const [n, h] of [['course', '/c/c0'], ['topic', '/c/c0/t/t0'], ['study', '/c/c0/p/c0s0/1'], ['viewer', '/c/c0/f/c0s0'], ['split', '/c/c0/split/c0s0'], ['settings', '/settings'], ['admin', '/admin'], ['new', '/new']]) {
  await p.goto(U + '#' + h); const home = p.locator('.bar [aria-label="Main page"]'); await home.waitFor(); await p.waitForTimeout(300); if (['course', 'study'].includes(n)) await shot(n); const menu = await p.locator('.parts').count(); await home.click(); await p.waitForSelector('.courses'); console.log('home from', n, 'ok, menu there:', menu) }
const q = await device({ viewport: { width: 390, height: 800 }, isMobile: true }); await q.goto(U); await q.click('text=Sign in >> nth=0'); await q.fill('input[type=email]', mail); await q.fill('input[type=password]', 'correct horse battery'); await q.click('dialog button.main'); await q.waitForSelector('.courses li:nth-child(3)', { timeout: 20000 }); await q.waitForTimeout(800)
console.log('device 2', await names(q)); await shot('phone', q); await q.click('.parts >> text=Analytics'); await q.waitForSelector('.tiles'); await q.waitForTimeout(400); await q.screenshot({ path: '/tmp/shots/o-phone-analytics.png', fullPage: true }); console.log('sideways scroll:', await q.evaluate(() => document.documentElement.scrollWidth - innerWidth))
await q.goto(U + '#/c/c0/p/c0s0/1'); await q.waitForSelector('.study'); await q.waitForTimeout(400); await shot('phone-study', q)
await p.goto(U + '#/c/c2'); for (let i = 0; i < 8; i++) { await p.waitForTimeout(1500); await p.mouse.move(300 + i, 300) } await p.click('[aria-label="Main page"]'); await p.waitForTimeout(400); await p.goto(U + '#/analytics/c2'); await p.waitForSelector('.tiles'); await p.waitForTimeout(300)
console.log('counted seconds:', await p.evaluate(async () => { const n = (await indexedDB.databases()).map(d => d.name).find(n => /^akademiq-(?!local)/.test(n)); const db = await new Promise(r => { const q = indexedDB.open(n); q.onsuccess = () => r(q.result) }); return new Promise(r => { const q = db.transaction('records').objectStore('records').index('kind').getAll('time'); q.onsuccess = () => r(q.result.filter(x => x.id.includes(':c2:') && !x.id.endsWith(':x')).map(x => x.data.seconds)) }) }))
console.log('ERR', [...new Set(errs)]); await b.close()
