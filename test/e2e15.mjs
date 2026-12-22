// The drawing test with a stand-in for the model, a crash, and the real worker without a download. Needs `npm run server`.
import { createRequire } from 'node:module'
const { chromium } = createRequire('/opt/npm-tools/')('playwright')
const U = 'http://localhost:8787/', errs = [], told = []
const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-proxy-server', '--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader', '--enable-features=Vulkan'] })
const open = async fake => {
  const c = await b.newContext({ viewport: { width: 390, height: 800 }, serviceWorkers: 'block' }), p = await c.newPage(); p.on('pageerror', e => errs.push(e.message))
  await p.route('**/api/oops', r => { told.push(r.request().postData()); return r.fulfill({ json: {} }) }); await p.route(/huggingface|hf\.co|githubusercontent/, r => r.abort())
  if (fake) await p.route('**/static/bit.worker-*.js', r => r.fulfill({ contentType: 'text/javascript', body: fake }))
  return p
}
const plot = f => JSON.stringify({ title: 'A plot', x: [-4, 4], xlabel: 'x', ylabel: 'y', curves: f }), dia = JSON.stringify({ title: 'A net', nodes: [{ id: 'a', label: 'Input layer' }, { id: 'b', label: 'Hidden layer' }, { id: 'c', label: 'Output layer' }], edges: [{ from: 'a', to: 'b', label: '' }, { from: 'b', to: 'c', label: '' }] })
const worker = hang => `onmessage = async e => { const m = e.data; if (m.load) { for (const x of [.3, 1]) { postMessage({ got: x * 248e6, of: 248e6 }); await new Promise(r => setTimeout(r, 80)) } postMessage({ starting: .5 }); postMessage({ ready: true }); return } await new Promise(r => setTimeout(r, 60)); if (${hang} && m.ask === 3) return; postMessage({ ask: m.ask, answer: !m.schema ? 'A derivative is a rate of change.' : /sigmoid|ReLU/.test(m.user) ? ${JSON.stringify(plot([{ name: 'Sigmoid', f: '1/(1+exp(-x))' }]))} : /network/.test(m.user) ? ${JSON.stringify(dia)} : 'broken {' }) }`
let p = await open(worker(false))
await p.goto(U + '#/settings'); await p.click('text=Open the drawing test'); await p.waitForSelector('.lab input[type=radio]'); await p.screenshot({ path: '/tmp/shots/lab-start.png' })
// Something else on this device must stay as it is.
await p.evaluate(async () => { localStorage.setItem('akademiq-x', '1'); await (await caches.open('webllm/other')).put('/keep-me', new Response('1')); const d = await (await navigator.storage.getDirectory()).getDirectoryHandle('mine', { create: true }); await d.getFileHandle('a', { create: true }) })
await p.click('text=Start the test'); await p.waitForSelector('text=Your own task'); console.log('result:', await p.locator('.result').innerText(), '| drawings', await p.locator('.drawing svg').count(), '| not drawn', await p.locator('text=Could not be drawn').count())
await p.fill('textarea', 'The ReLU function'); await p.click('button:text-is("Draw")'); await p.waitForFunction(() => document.querySelectorAll('.drawing').length === 9); console.log('own task drawn'); console.log('too wide', await p.evaluate(() => document.documentElement.scrollWidth > innerWidth)); await p.screenshot({ path: '/tmp/shots/lab-done.png', fullPage: true })
console.log('told:', told.at(-1).slice(0, 170), told.length)
await p.click('text=Use Bonsai 1.7B'); await p.waitForSelector('text=is on for your courses'); console.log('in use:', await p.evaluate(() => localStorage.getItem('akademiq-local'))); await p.click('text=Delete downloads and results'); await p.waitForSelector('text=are deleted'); console.log('others kept:', await p.evaluate(async () => [localStorage.getItem('akademiq-x'), (await (await caches.open('webllm/other')).keys()).length, !!(await (await navigator.storage.getDirectory()).getDirectoryHandle('mine'))].join()), '| results', await p.locator('.result').count())
// A crash: the page goes away without a goodbye.
p = await open(worker(true)); await p.goto(U + '#/lab'); await p.click('text=Start the test'); await p.waitForFunction(() => /drawing 3/.test(localStorage.getItem('akademiq-lab-try') ?? '')); await p.evaluate(() => { const set = () => localStorage.setItem('akademiq-lab-try', 'bonsai drawing 3'); addEventListener('pagehide', set); document.addEventListener('visibilitychange', set) }); await p.reload(); await p.waitForSelector('.result'); console.log('after a crash:', await p.locator('.result').innerText(), '|', await p.locator('[role=alert]').innerText()); await p.waitForTimeout(200); console.log('told:', told.at(-1).slice(0, 120))
// Leaving in the middle is no crash.
await p.click('text=Start the test'); await p.waitForFunction(() => /drawing 3/.test(localStorage.getItem('akademiq-lab-try') ?? '')); await p.click('[aria-label="Main page"]'); await p.waitForTimeout(200); console.log('left the page, mark:', await p.evaluate(() => localStorage.getItem('akademiq-lab-try')))
// The real workers, as far as they get without the model.
for (const name of ['Bonsai 1.7B', 'Tiny']) { p = await open(); await p.goto(U + '#/lab'); await p.click(`label:has-text("${name}")`); await p.click('text=Start the test'); await p.waitForSelector('[role=alert]', { timeout: 60000 }); console.log('real worker:', await p.locator('[role=alert]').innerText()) }
console.log('ERR', errs); await b.close()
