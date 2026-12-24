// How long topics get, and websites as sources. The server and the AI are stand-ins. Needs `npm run build && npx vite preview --port 4173`.
import { createRequire } from 'node:module'
import { readFileSync } from 'node:fs'
const { chromium } = createRequire('/opt/npm-tools/')('playwright')
const U = 'http://localhost:4173/', errs = [], asks = [], pdf = readFileSync(new URL('./samples/exercise.pdf', import.meta.url)).toString('base64')
const ok = (name, a, b = true) => console.log(JSON.stringify(a) === JSON.stringify(b) ? 'ok' : 'FAILED', name, JSON.stringify(a) === JSON.stringify(b) ? '' : JSON.stringify(a))
const SITE = '<html><head><title>Notes on kNN</title><script>window.hacked=1</script></head><body><nav>Menu Home</nav><main><h1>kNN</h1><p>' + 'The nearest neighbours of a point decide its class by a vote, and the distance matters a lot here. '.repeat(8) + '</p><p>The distance is <span class="katex"><math><annotation encoding="application/x-tex">d(x,y)</annotation></math><span>dxy</span></span> between two points, which every nearest neighbour method needs before anything else.</p></main></body></html>'
const WORDS = 'The nearest neighbours decide, and the reason is that points close together are often alike [S1]. With $k = 3$ the majority of three votes counts.\n\n'.repeat(12)
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-proxy-server'] })
const c = await b.newContext({ serviceWorkers: 'block', viewport: { width: 390, height: 844 } }), p = await c.newPage(); p.on('pageerror', e => errs.push(e.message)); p.on('console', m => { if (/akademiq/.test(m.text())) console.log('  log:', m.text().slice(0, 300)) })
let hold = 0
await c.route('**/api/**', async r => {
  const u = r.request().url()
  if (/\/api\/page$/.test(u)) return /bad/.test(r.request().postData()) ? r.fulfill({ status: 502, json: { error: 'nopage' } }) : r.fulfill({ contentType: 'application/octet-stream', body: SITE })
  if (/\/api\/sources/.test(u)) return r.fulfill({ json: [{ title: 'k-nearest neighbors (Wikipedia)', url: 'https://en.wikipedia.org/wiki/K', text: 'The nearest neighbours algorithm is a method for classification that needs no training at all. '.repeat(3) }] })
  if (/\/api\/models/.test(u)) return r.fulfill({ json: [{ id: 'gemini:gemini-3.5-flash-lite' }] })
  if (!/\/ai$/.test(u)) return r.fulfill({ json: /records/.test(u) ? [] : { limit: { courses: 9, bytes: 1e9 }, used: { courses: 1, bytes: 1 } } })
  const a = JSON.parse(r.request().postData().split('\n')[0]); asks.push(a); await new Promise(f => setTimeout(f, 150 + (a.stage === 'part' ? hold : 0)))
  const text = a.stage === 'plan' ? (a.depth === 'deep' ? 'PART 1 | Everything | all | #1 | x' : 'PART | Voting | how it decides | #1 | voting\nPART | Distances | which one | #1 | distance\nPART | Choosing k | trade-off | #1 | k')
    : a.stage === 'part' ? `=== PART ===\n${WORDS}\n\n\`\`\`proof\nTITLE: Why the vote is best for $k=1$\nLet $x$ be a point. Then the error is\n\n$$\nE = 1 - p(x)\n$$\n\nand it falls with more data.\n\`\`\`\n\nSo it holds.\n\n\`\`\`example\nTITLE: Three neighbours\nThe votes are A, A, B, so the answer is **A**.\n\`\`\`\n\n\`\`\`trick\nTITLE: Take an odd k\nThen two classes never have a tie.\n\`\`\`\n\n\`\`\`deep\nTITLE: Many dimensions\nAll distances become alike.\n\`\`\`\n\n\`\`\`tip\n**Remember:** scale the features first.\n\`\`\`\n\n#### A closer look\n${WORDS}\n=== END ===` : '=== IDEA ===\nNeighbours vote.\n=== FORMULAS ===\n- **Vote**: $y$\n=== EXAMPLE ===\nOne.\n=== MISTAKES ===\n- None\n=== CARDS ===\nQ: a\nA: b\n=== END ==='
  return r.fulfill({ json: { model: 'fake', cut: false, text } }).catch(() => {})
})
await p.addInitScript(() => { localStorage.setItem('akademiq-token', 'x'); localStorage.setItem('akademiq-user', JSON.stringify({ id: 'u', email: 'a@b.de' })) })
await p.goto(U); await p.waitForTimeout(800); ok('the app opens', await p.locator('h1').count() > 0)
await p.evaluate(async pdf => {
  const db = await new Promise(r => { const q = indexedDB.open('akademiq-u'); q.onsuccess = () => r(q.result) }), tx = db.transaction(['records', 'blobs', 'meta'], 'readwrite'), now = Date.now()
  const put = (kind, data) => tx.objectStore('records').put({ key: `${kind}:${data.id}`, kind, id: data.id, courseId: data.courseId ?? '', data, rev: 1, dirty: 0 })
  put('course', { id: 'c1', title: 'Machine Learning', lang: 'en', moodleKey: null, createdAt: now, importedAt: now })
  put('file', { id: 'l1', courseId: 'c1', path: 'l', name: 'Lecture 2.pdf', folder: '', order: 0, sha: 'S', size: 1, mime: 'application/pdf', category: 'lecture', forId: null, bands: [{ top: .05, bottom: .95 }], markers: [] })
  put('plan', { id: 'c1', courseId: 'c1', model: 'x', at: now, known: ['l1'], topics: ['Nearest neighbours', 'Decision trees', 'Kernels'].map((title, i) => ({ id: 't' + (i + 1), title, summary: 'What it is and when to use it.', sources: [{ fileId: 'l1', from: 1, to: 1 }], problems: [] })) })
  for (const n of [1, 2]) put('lesson', { id: 'c1/t' + n, courseId: 'c1', model: 'x', at: now, images: [], cards: [], extras: true, from: 'l1:1-1', sections: [{ kind: 'explanation', text: 'The short text.' }] })
  tx.objectStore('blobs').put(new Blob([Uint8Array.from(atob(pdf), c => c.charCodeAt(0))], { type: 'application/pdf' }), 'S'); tx.objectStore('meta').put(false, 'write:c1'); tx.objectStore('meta').put(1, 'texts:c1'); tx.objectStore('meta').put(1, 'chance:c1')
  await new Promise(r => { tx.oncomplete = r }); db.close()
}, pdf)
const shot = (n, full) => p.screenshot({ path: `/tmp/shots/${n}.png`, fullPage: !!full }), wide = async n => ok(`${n} fits the screen`, await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
const settle = async () => { for (let i = 0, last = -1; i < 60; i++) { await p.waitForTimeout(500); const on = await p.locator('button:text-is("Pause")').count(); if (!on && asks.length === last) return; last = asks.length } console.log('FAILED never ended') }
// Creating a course.
await p.goto(U + '#/new'); await p.waitForSelector('.detail'); ok('a new course is full by default', await p.locator('.detail select').inputValue(), 'full')
await p.click('.detail summary'); await p.fill('[aria-label="Address of a website"]', 'notes.example.org/knn https://bad.example.org/'); await p.click('.detail .row button'); await p.waitForSelector('.detail .bad')
ok('a website is read, a bad one stays in the field', [await p.locator('.detail .picked li span').first().innerText(), await p.inputValue('[aria-label="Address of a website"]')], ['Notes on kNN\nnotes.example.org', 'https://bad.example.org/']); await shot('len-new', true); await wide('new course')
// A course with short topics.
await p.goto(U + '#/c/c1'); await p.reload(); await p.waitForSelector('text=Make 2 short topics longer'); await shot('len-course', true); await wide('course')
await p.click('text=Make 2 short topics longer'); await p.waitForSelector('dialog .detail'); await p.click('dialog .detail summary'); await p.fill('dialog [aria-label="Address of a website"]', 'https://notes.example.org/knn'); await p.keyboard.press('Enter'); await p.waitForSelector('dialog .picked li'); await shot('len-dialog'); await wide('dialog')
hold = 900; await p.click('dialog button:text-is("Write them again")'); await p.waitForFunction(() => /part 2 of 3/.test(document.querySelector('.writer')?.innerText ?? ''), null, { timeout: 20000 }); ok('the panel names the part', true); await shot('len-writing')
await p.goto(U + '#/c/c1/t/t1'); await p.waitForTimeout(300); ok('the old text is still there', await p.locator('text=The short text.').count(), 1); console.log('  ', (await p.locator('.note').first().innerText()).replace(/\n/g, ' ')); hold = 0; await p.goto(U + '#/c/c1'); await settle()
ok('both were written in parts', asks.map(a => a.stage ?? 'rest').join(), 'plan,part,part,part,rest,plan,part,part,part,rest'); ok('nothing else was written', new Set(asks.map(a => a.title)).size, 2)
const s = asks.filter(a => a.stage === 'part')[1].context; ok('the website is a source, with its formula and without its menu', [/S1: Notes on kNN/.test(s), s.includes('$d(x,y)$'), s.includes('Menu Home'), await p.evaluate(() => 'hacked' in window)], [true, true, false, false])
await p.goto(U + '#/c/c1/t/t1'); await p.waitForSelector('.jump'); ok('the parts can be jumped to', await p.locator('.jump li').allInnerTexts(), ['Voting', 'Distances', 'Choosing k']); await shot('len-topic', true); await wide('topic')
ok('blocks of every kind', await p.evaluate(() => ['proof', 'example', 'trick', 'deep'].map(k => document.querySelector(`.box.${k} .box-kind`)?.textContent)), ['Proof', 'Example', 'Trick', 'Deep dive']); ok('its length is shown', await p.locator('.depth-line .depth-tag').innerText(), 'Regular'); await p.locator('.box.proof').first().scrollIntoViewIfNeeded(); for (const l of ['light', 'dark', 'sepia', 'gray']) { await p.evaluate(l => { document.documentElement.dataset.theme = l; document.querySelector('.box').scrollIntoView() }, l); await p.waitForTimeout(150); await shot('box-' + l) } await p.evaluate(() => { document.documentElement.dataset.theme = 'light' })
await p.locator('.jump button').nth(2).click(); ok('it jumps there', await p.waitForFunction(() => { const r = document.querySelectorAll('.content h3')[2].getBoundingClientRect().top; return r >= 0 && r < 300 }, null, { timeout: 6000 }).then(() => true, () => false))
await p.click('text=Make this longer or different'); await p.waitForTimeout(300); ok('a full topic can become deep', await p.locator('.write-again .detail select').first().inputValue(), 'deep'); await p.locator('.write-again').scrollIntoViewIfNeeded(); await shot('len-again'); await wide('write again')
// One new topic, short.
let n = asks.length; await p.goto(U + '#/c/c1/t/t3'); await p.click('text=Length and focus'); await p.selectOption('.detail select', 'deep'); await p.fill('.detail input', 'more proofs'); await shot('len-first'); await p.click('.detail button.main'); await p.waitForFunction(() => /steps are done/.test(document.body.innerText)).catch(() => {}); await settle(); await p.waitForTimeout(1500)
ok('one topic with its own length and wish', [asks[n].depth, asks[n].context.includes('WISH OF THE STUDENT: more proofs')], ['deep', true])
await p.goto(U + '#/c/c1'); await p.waitForSelector('.topics .depth-tag'); ok('the list shows the lengths', await p.locator('.topics .depth-tag').allInnerTexts(), ['Regular', 'Regular', 'In depth']); await shot('len-list', true); await p.setViewportSize({ width: 1200, height: 800 }); await p.goto(U + '#/c/c1/t/t1'); await p.waitForTimeout(500); await shot('len-topic-tablet'); await wide('tablet')
ok('no errors', errs, []); await b.close()
