// The AI on the device (experiment). The model itself is simulated: tests have no graphics chip. Needs `npm run server`. The AI is simulated here.
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
const { chromium } = createRequire('/opt/npm-tools/')('playwright')
const code = 'E2E' + String(Date.now()).padStart(22, '0'); execFileSync('npx', ['wrangler', 'd1', 'execute', 'akademiq', '--local', '--command', `INSERT INTO invites VALUES ('${createHash('sha256').update(code).digest('hex')}', ${Date.now()}, 1); DELETE FROM attempts`], { stdio: 'pipe' })
const U = 'http://localhost:8787/', mail = `x${Date.now()}@example.com`, errs = [], asks = []
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-proxy-server'] })
const c = await b.newContext({ serviceWorkers: 'block', viewport: { width: 1200, height: 800 }, hasTouch: true }), p = await c.newPage(); p.on('pageerror', e => errs.push('PAGE ' + e.message)); p.on('console', m => { if (m.type() === 'error' && !/50\d/.test(m.text())) errs.push(m.text().slice(0, 300)) })
const shot = n => p.screenshot({ path: `/tmp/shots/l-${n}.png` })
const fake = ctx => ctx.route('**/api/ai', async r => { const a = JSON.parse(r.request().postData().split('\n')[0]); if (a.mode !== 'explain') return r.fulfill({ status: 503, json: { error: 'nokey' } }); asks.push(a); await new Promise(f => setTimeout(f, 250)); return r.fulfill({ json: { text: `**${a.title.slice(0, 20)}** lets a small part of negative values through: $\\max(0.1x, x)$. Answer ${asks.length}.`, model: 'fake' } }) })
await fake(c)
await p.goto(U + '#/invite/' + code); await p.fill('input[type=email]', mail); await p.fill('input[type=password]', 'correct horse battery'); await p.click('dialog button.main'); await p.click('text=I saved it'); await p.waitForSelector('.empty')
await p.evaluate(async () => {
  const name = (await indexedDB.databases()).map(d => d.name).find(n => /^akademiq-(?!local)/.test(n)), db = await new Promise(r => { const q = indexedDB.open(name); q.onsuccess = () => r(q.result) }), tx = db.transaction('records', 'readwrite')
  const put = (kind, data) => tx.objectStore('records').put({ key: `${kind}:${data.id}`, kind, id: data.id, courseId: data.courseId ?? '', data, rev: 0, dirty: 1 }), now = Date.now()
  put('course', { id: 'c1', title: 'Deep Learning', lang: 'en', moodleKey: null, createdAt: now, importedAt: now, ai: false, from: 'topic' })
  put('plan', { id: 'c1', courseId: 'c1', model: 'x', at: now, known: [], topics: ['Activation functions', 'Training'].map((title, i) => ({ id: 't' + (i + 1), title, summary: 'About ' + title, sources: [], problems: [] })) })
  const L = (n, text) => put('lesson', { id: 'c1/t' + n, courseId: 'c1', model: 'x', at: now, images: [], cards: [], sections: [{ kind: 'idea', text: 'Networks need nonlinear functions.' }, { kind: 'explanation', text }] })
  L(1, '### Rectifiers\n\nThe ReLU function is popular. A **LeakyReLU** unit keeps a small slope $\\alpha x$ for negative inputs, which avoids dying units. We compare ReLU with LeakyReLU below.\n\n$$f(x)=\\max(\\alpha x, x)$$\n\nThe rest of the network stays the same.\n\n' + 'More text about networks. '.repeat(80)); L(2, 'With LeakyReLU, training is stable.')
  put('file', { id: 'q1', courseId: 'c1', path: 'practice/q1', name: 'Activation functions', folder: 'AI practice', order: 1, sha: 'practice-q1', size: 0, mime: 'text/x-practice', category: 'exercise', forId: null, topicId: 't1', bands: [], markers: [{ id: '1', label: '1', title: 'Slope', points: 4, page: 1, y: 0 }] })
  put('typeset', { id: 'q1/1', courseId: 'c1', sha: 'practice-q1', solutionSha: 'ai', text: 'Compute the subgradient of LeakyReLU at $x=-2$.', solution: 'It is $\\alpha$.', images: [], doubt: false, model: 'x', at: now })
  await new Promise(r => { tx.oncomplete = r }); db.close()
})
await p.goto(U + '#/c/c1/t/t1'); await p.reload(); await p.waitForSelector('.explanation .rich')
const pick = (q, sel, text, nth = 0) => q.evaluate(([sel, text, nth]) => { const root = document.querySelector(sel), w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); let k = nth; for (let n = w.nextNode(); n; n = w.nextNode()) { let i = -1; while ((i = n.data.indexOf(text, i + 1)) >= 0) if (k-- === 0) { const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + text.length); const s = getSelection(); s.removeAllRanges(); s.addRange(r); return } } }, [sel, text, nth])
const X = '.explanation [data-rich]'
const ask = async (q, text, nth = 0) => { await pick(q, X, text, nth); await q.waitForSelector('.explain-button'); await q.click('.explain-button'); await q.waitForSelector('.explain-card .rich'); return (await q.locator('.explain-card').innerText()).replace(/\s+/g, ' ') }
// 1. The real library in a browser without the needed hardware or network: it has to fail politely.
await p.goto(U + '#/settings'); await p.waitForSelector('text=AI on this device'); await p.waitForTimeout(500); console.log('without a graphics chip:', (await p.locator('section:has(h2:text("AI on this device")) p').first().innerText()).slice(0, 60))
await p.addInitScript(() => Object.defineProperty(navigator, 'gpu', { configurable: true, value: { requestAdapter: async () => ({ features: { has: () => true } }) } }))
await p.reload(); await p.click('text=Download and turn on'); await p.waitForSelector('section .bad', { timeout: 60000 }); console.log('real library, cannot start:', await p.locator('section .bad').innerText()); const terms = errs.filter(e => /Content Security/.test(e)); console.log('blocked by our own rules:', terms.length, terms[0] ?? ''); errs.length = 0
// The browser's limit, not a guess with a large reserve.
const room = gb => p.addInitScript(gb => { navigator.storage.estimate = async () => ({ quota: gb * 1e9, usage: 0 }) }, gb)
await p.evaluate(async () => { for (const c of await caches.keys()) if (c.startsWith('webllm/')) await caches.delete(c) }); await room(0.6); await p.reload(); await p.click('text=Download and turn on'); await p.waitForSelector('section .bad'); console.log('0.6 GB:', await p.locator('section .bad').innerText()); await room(1.2)
// 2. A stand-in for the model.
let broken = false
await p.route('**/static/local.worker-*.js', r => r.fulfill({ contentType: 'text/javascript', body: `onmessage = async e => { const m = e.data; if (m.load) { for (const x of [.2, .6, 1]) { postMessage({ got: x * 450e6, of: 450e6 }); await new Promise(r => setTimeout(r, 150)) } postMessage(${broken ? "{ error: 'out of memory' }" : '{ ready: true }'}) } else postMessage({ ask: m.ask, answer: '<think>\\n\\n</think>\\n\\nLocal answer about ' + m.user.split('Explain: ')[1] + ' with $x^2$ inside.' }) }` }))
await p.reload(); await p.click('text=Download and turn on'); await p.waitForSelector('section .good:has-text("On:")'); console.log('on:', await p.locator('section .good:has-text("On:")').innerText()); await p.locator('h2:text("AI on this device")').scrollIntoViewIfNeeded(); await shot('settings')
await p.goto(U + '#/c/c1/t/t1'); await p.reload(); await p.waitForSelector(X); await c.setOffline(true); console.log('offline:', await ask(p, 'LeakyReLU'), '| requests:', asks.length); await shot('card'); await c.setOffline(false)
await p.click('text=Ask the large AI'); await p.waitForFunction(() => /Answer 1/.test(document.querySelector('.explain-card')?.innerText ?? '')); console.log('large AI asked:', asks.length); await p.keyboard.press('Escape')
broken = true; await p.reload(); await p.waitForSelector(X); console.log('model fails, large AI answers:', /Answer 2/.test(await ask(p, 'dying units'))); await p.keyboard.press('Escape')
await p.evaluate(() => localStorage.setItem('akademiq-local-try', 'x starting')); await p.evaluate(() => { addEventListener('pagehide', () => localStorage.setItem('akademiq-local-try', 'x starting')) }); await p.reload(); await p.waitForSelector(X); console.log('after a crash:', /Answer 3/.test(await ask(p, 'negative inputs')), '| still on:', await p.evaluate(() => localStorage.getItem('akademiq-local')))
await p.goto(U + '#/settings'); await p.waitForSelector('section .bad'); console.log('note:', await p.locator('section .bad').innerText()); await p.evaluate(() => localStorage.setItem('akademiq-local', 'small')); await p.reload(); await p.waitForSelector('section .bad'); console.log('old model:', await p.locator('section .bad').innerText(), await p.evaluate(() => localStorage.getItem('akademiq-local'))); await shot('models')
console.log('courses still there:', await p.evaluate(async () => (await indexedDB.databases()).length)); console.log('ERR', [...new Set(errs)].filter(e => !/ERR_INTERNET/.test(e))); await b.close()
