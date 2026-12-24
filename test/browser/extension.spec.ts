import { chromium, expect, test, type BrowserContext, type Page } from '@playwright/test'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/*
 * The real extension in Chromium, against a small stand-in for Moodle and the built app. A test cannot click the icon
 * in the toolbar, which is what allows the extension to see the page. So this copy may see the stand-in, and the popup
 * is opened as a page that is told which tab was active.
 */
const root = join(import.meta.dirname, '..', '..'), pdf = readFileSync(join(root, 'test/samples/exercise.pdf'))
let server: Server, home = '', dir = '', context: BrowserContext, signedIn = true, asked: string[] = []

const act = (kind: string, id: number, name: string, more = '') => `<li class="activity modtype_${kind}" id="module-${id}"><div class="activity-item" data-activityname="${name}">${more || `<a class="aalink" href="/mod/${kind}/view.php?id=${id}"><span class="instancename">${name}<span class="accesshide"> File</span></span></a>`}</div></li>`
const course = () => `<!doctype html><title>Course: Control</title><body class="path-course course-77"><header id="page-header"><div class="page-header-headings"><h1>Control Engineering</h1></div></header><ul>
<li class="section" data-for="section"><h3 class="sectionname">Week 1 &amp; Introduction</h3><ul>${act('resource', 1, 'Exercise 1')}${act('resource', 2, 'Recording')}${act('forum', 3, 'News')}
${act('folder', 4, 'Slides', '<span class="instancename">Slides</span><div class="foldertree"><a href="/pluginfile.php/9/mod_folder/content/0/part/L%C3%B6sung.txt?forcedownload=1">x</a></div>')}
${act('label', 5, 'Text', '<a href="/mod/resource/view.php?id=999">another course</a>')}</ul></li>
<li class="section" data-for="section"><h3 class="sectionname">Week 2</h3><ul>${act('folder', 6, 'Extra')}${act('assign', 7, 'Homework')}${act('resource', 8, 'Page')}</ul></li></ul>`

test.beforeAll(async () => {
  server = createServer((q, r) => {
    const u = new URL(q.url!, 'http://x'), id = u.searchParams.get('id'); asked.push(u.pathname + (id ? `?${id}` : ''))
    const html = (t: string) => { r.setHeader('Content-Type', 'text/html; charset=utf-8'); r.end(t) }, to = (l: string) => { r.statusCode = 303; r.setHeader('Location', l); r.end() }, file = (type: string, b: Buffer | string) => { r.setHeader('Content-Type', type); r.end(b) }
    if (u.pathname === '/login/index.php') return html('<form id="login"><input name="logintoken"></form>')
    if (!signedIn) return to('/login/index.php')
    if (u.pathname === '/course/view.php') return html(course())
    if (u.pathname === '/mod/resource/view.php') return id === '8' ? html('<body>Click <a href="/pluginfile.php/9/mod_resource/content/1/Notes.txt">Notes</a>') : to(id === '1' ? '/pluginfile.php/9/mod_resource/content/3/ex01_v2.pdf' : '/pluginfile.php/9/mod_resource/content/1/film.mp4')
    if (u.pathname === '/mod/folder/view.php') return html('<a href="/pluginfile.php/9/mod_folder/content/0/big.txt">big</a>')
    if (u.pathname === '/mod/assign/view.php') return html('<a href="/pluginfile.php/9/mod_assign/introattachment/0/task.txt?forcedownload=1">task</a><a href="/pluginfile.php/9/assignsubmission_file/submission_files/5/mine.pdf">mine</a><a href="/pluginfile.php/9/assignfeedback_file/feedback_files/5/marks.pdf">marks</a>')
    if (u.pathname.endsWith('.pdf')) return file('application/pdf', pdf)
    if (u.pathname.endsWith('.mp4')) return file('video/mp4', 'film')
    if (u.pathname.endsWith('big.txt')) return file('text/plain', 'x'.repeat(7 * 1024 ** 2 + 5))
    return file('text/plain', 'hello')
  })
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); home = `http://moodle.localhost:${(server.address() as AddressInfo).port}`
  dir = mkdtempSync(join(tmpdir(), 'akademiq-ext-')); cpSync(join(root, 'extension'), join(dir, 'ext'), { recursive: true })
  const manifest = JSON.parse(readFileSync(join(dir, 'ext/manifest.json'), 'utf8')); writeFileSync(join(dir, 'ext/manifest.json'), JSON.stringify({ ...manifest, host_permissions: ['http://moodle.localhost/*'] }))
  context = await chromium.launchPersistentContext(join(dir, 'profile'), { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${join(dir, 'ext')}`, `--load-extension=${join(dir, 'ext')}`] })
})
test.afterAll(async () => { await context?.close(); server?.close(); if (dir) rmSync(dir, { recursive: true, force: true }) })
test.beforeEach(() => { signedIn = true; asked = [] })

async function popup(moodle: Page): Promise<Page> {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker'), p = await context.newPage()
  await p.addInitScript(() => { const c = (globalThis as any).chrome, all = c.tabs.query.bind(c.tabs); c.tabs.query = async (q: any) => (q.active ? (await all({ url: 'http://moodle.localhost/*' })).slice(-1) : all(q)) })
  await moodle.bringToFront(); await p.goto(`chrome-extension://${new URL(worker.url()).host}/popup.html`)
  return p
}

test('sends the files of a course into akademiq, and new ones into the same course', async () => {
  const moodle = await context.newPage(); await moodle.goto(`${home}/course/view.php?id=77`)
  const app = await context.newPage(); await app.goto('http://127.0.0.1:4173/#/settings'); await expect(app.getByRole('link', { name: 'Chrome Extension (Moodle, YouTube, arXiv)' })).toBeVisible()
  let p = await popup(moodle); await expect(p.getByRole('heading', { name: 'Control Engineering' })).toBeVisible()
  await expect(p.locator('#list input[data-n]')).toHaveCount(6); await expect(p.locator('#list')).not.toContainText('News'); await expect(p.locator('#list')).not.toContainText('another course')
  await p.getByRole('button', { name: 'Send to Akademiq' }).click()
  await expect(app.getByRole('heading', { name: 'Control Engineering' })).toBeVisible({ timeout: 20_000 })
  await expect(app.getByRole('dialog')).toBeVisible({ timeout: 20_000 }); expect(app.url()).toBe('http://127.0.0.1:4173/#/receive')
  expect(asked.filter(a => /submission|feedback|forum|999/.test(a))).toEqual([]); expect(asked.some(a => a.endsWith('film.mp4'))).toBe(true)
  await app.getByRole('button', { name: 'Create course' }).click(); await expect(app.getByRole('heading', { name: 'Course is ready' })).toBeVisible({ timeout: 20_000 })
  const files = () => app.evaluate(async () => { const db = await new Promise<IDBDatabase>(r => { const q = indexedDB.open('akademiq-local'); q.onsuccess = () => r(q.result) }), all = await new Promise<any[]>(r => { const q = db.transaction('records').objectStore('records').getAll(); q.onsuccess = () => r(q.result) }); db.close(); return { courses: all.filter(r => r.kind === 'course').map(r => r.data.moodleKey), files: all.filter(r => r.kind === 'file').map(r => [r.data.path, r.data.size]).sort() } })
  const want = { courses: [`${new URL(home).host}/77`], files: [['Week 1  Introduction/Exercise 1.pdf', pdf.length], ['Week 1  Introduction/Slides/part/Lösung.txt', 5], ['Week 2/Extra/big.txt', 7 * 1024 ** 2 + 5], ['Week 2/Homework/intro/task.txt', 5], ['Week 2/Page.txt', 5]] }
  expect(await files()).toEqual(want)

  // Only some, once more: the same course is found by itself.
  await app.getByRole('button', { name: 'Open course' }).click(); await p.close(); p = await popup(moodle)
  await p.locator('#all').uncheck(); await p.getByLabel('Page').check(); await p.getByRole('button', { name: 'Send to Akademiq' }).click()
  await app.getByRole('button', { name: 'Add to course' }).click({ timeout: 20_000 }); await expect(app.getByText('1 unchanged')).toBeVisible(); expect(await files()).toEqual(want)
  await p.close(); await app.close(); await moodle.close()
})

test('says when Moodle has signed out, before akademiq opens', async () => {
  const moodle = await context.newPage(); await moodle.goto(`${home}/course/view.php?id=77`); const p = await popup(moodle); await expect(p.locator('#list')).toBeVisible()
  signedIn = false; await p.getByRole('button', { name: 'Send to Akademiq' }).click(); await expect(p.getByText('Moodle has signed you out')).toBeVisible()
  expect(context.pages().filter(x => x.url().includes('/receive'))).toEqual([]); await expect(p.getByRole('button', { name: 'Send to Akademiq' })).toBeEnabled()
})

test('saves a video and a paper in the inbox, without making a course', async () => {
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker'), app = await context.newPage(); await app.goto('http://127.0.0.1:4173/#/settings')
  const on = async (url: string, title: string) => {
    const p = await context.newPage()
    await p.addInitScript(t => { const c = (globalThis as any).chrome, all = c.tabs.query.bind(c.tabs); c.tabs.query = async (q: any) => (q.active ? [{ id: 1, ...t }] : all(q)) }, { url, title })
    await p.goto(`chrome-extension://${new URL(worker.url()).host}/popup.html`); return p
  }
  let p = await on('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=5s', '(2) Eigenvalues - YouTube')
  await expect(p.getByRole('heading', { name: 'Eigenvalues', exact: true })).toBeVisible(); await expect(p.locator('#link')).toContainText('YouTubehttps://www.youtube.com/watch?v=dQw4w9WgXcQ'); await expect(p.locator('#send')).toBeHidden()
  await p.getByRole('button', { name: 'Save to Akademiq' }).click()
  await expect(app.getByRole('heading', { name: 'Saved to Inbox' })).toBeVisible({ timeout: 20_000 }); await expect(p.getByText('Saved to your inbox in akademiq.')).toBeVisible(); await p.close()
  p = await on('https://arxiv.org/abs/1706.03762', '[1706.03762] Attention Is All You Need'); await expect(p.locator('#type')).toHaveText('arXiv'); await p.getByRole('button', { name: 'Save to Akademiq' }).click()
  await expect(app.getByText('Attention Is All You Need')).toBeVisible({ timeout: 20_000 }); await p.close()
  p = await on('https://youtu.be/dQw4w9WgXcQ', 'Eigenvalues - YouTube'); await p.getByRole('button', { name: 'Save to Akademiq' }).click(); await expect(app.getByRole('heading', { name: 'Already in your Inbox' })).toBeVisible({ timeout: 20_000 }); await p.close()
  await app.getByRole('button', { name: 'View Inbox' }).click(); await expect(app.locator('.inbox-list li')).toHaveCount(2); await expect(app.getByRole('button', { name: 'Create new course' })).toBeDisabled()
  await app.getByLabel('Select all').check(); await app.getByRole('button', { name: 'Create new course' }).click(); await expect(app.getByRole('heading', { name: 'Course from links' })).toBeVisible()
  await app.close()
})
