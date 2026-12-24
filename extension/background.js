/*
 * Moves the files from the Moodle tab to akademiq, and links to videos, papers and other pages. This is not in the popup, because Chrome closes a popup as soon as
 * another window comes to the front, and akademiq comes to the front here.
 */
const CHANNEL = 'akademiq-moodle', APP = 'https://akademiq.app/', OURS = ['https://akademiq.app/*', 'http://localhost/*', 'http://127.0.0.1/*']
const PIECE = 3 * 1024 ** 2, PAUSE = 400
const WHY = {
  login: 'Moodle has signed you out. Sign in there, load the course again and send the files once more.',
  network: 'Moodle could not be reached. Check your connection and try again.',
  left: 'The Moodle page was closed or changed. Keep it open until all files have arrived.',
  silent: 'akademiq does not answer. Open it, install its newest version in the settings and try again.',
  busy: 'akademiq is still adding other files. Wait until that is done.',
  stopped: 'Stopped.',
  store: 'akademiq could not save the link. Open it to see why, then try again.',
}
const MISSED = { media: 'video or audio', large: 'larger than 100 MB', none: 'no file found', http: 'Moodle did not give it out' }
const wait = ms => new Promise(r => setTimeout(r, ms))

let job = { state: 'idle' }, stop = false
const tell = x => { job = { ...job, ...x }; chrome.runtime.sendMessage({ kind: 'progress', job }).catch(() => {}) }

chrome.runtime.onMessage.addListener((m, sender, answer) => {
  // Only the popup may ask. The part in the page of akademiq also has this id, but it comes from a tab with a web address.
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL('popup.html'))) return
  if (m.kind === 'state') answer(job)
  if (m.kind === 'stop') { stop = true; answer(true) }
  if (m.kind === 'link') { if (job.state !== 'busy') void sendLink(m.url, m.title); answer(true) }
  if (m.kind === 'send') { if (job.state !== 'busy') void send(m.tabId, m.course, m.items); answer(true) }
})

/** Calls a function of moodle.js in the Moodle tab. */
async function moodle(tabId, name, ...args) {
  let r
  try {
    [r] = await chrome.scripting.executeScript({ target: { tabId }, args: [name, args], func: async (n, a) => { try { return { value: await globalThis.akademiqMoodle[n](...a) } } catch (e) { return { error: globalThis.akademiqMoodle ? e.message : 'left' } } } })
  } catch { throw new Error('left') }
  if (!r?.result) throw new Error('left')
  if (r.result.error) throw new Error(r.result.error)
  return r.result.value
}

const post = (tabId, m) => chrome.tabs.sendMessage(tabId, { ...m, channel: CHANNEL }, { frameId: 0 }).catch(() => null)
async function reached(tabId, ms) {
  for (const end = Date.now() + ms; Date.now() < end; await wait(250)) { if (stop) throw new Error('stopped'); const r = await post(tabId, { kind: 'hello' }); if (r?.ok) return true; if (r?.error === 'other') return false }
  return false
}
const receive = url => { const u = new URL(url); u.hash = '/receive'; return u.href }

/** The installed app if it is open, then a normal tab, then a version on this computer. Otherwise a new tab. */
async function openApp() {
  const tabs = await chrome.tabs.query({ url: OURS }), apps = new Set((await chrome.tabs.query({ url: OURS, windowType: 'app' })).map(t => t.id))
  const rank = t => (t.url.startsWith(APP) ? 0 : 2) + (apps.has(t.id) ? 0 : 1)
  for (const t of tabs.sort((a, b) => rank(a) - rank(b) || (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0))) {
    const live = await post(t.id, { kind: 'hello' })
    // On this computer any program can be behind the address, so it has to be akademiq that answers.
    if (live?.error === 'other' || (!live && !t.url.startsWith(APP))) continue
    await chrome.tabs.update(t.id, { url: receive(t.url), active: true })
    await chrome.windows.update(t.windowId, { focused: true })
    if (await reached(t.id, live ? 8000 : 1000)) return t.id
    // It was open before the extension was installed, so the bridge is missing until the page is loaded again.
    await chrome.tabs.reload(t.id)
    if (await reached(t.id, 20_000)) return t.id
    throw new Error('silent')
  }
  const t = await chrome.tabs.create({ url: receive(APP) })
  if (await reached(t.id, 30_000)) return t.id
  throw new Error('silent')
}

const extOf = p => /\.[a-z0-9]{1,8}$/i.exec(p)?.[0] ?? ''
/** Where a file goes in the course, the same way the zip of Moodle does it. */
function placeOf(item, file) {
  if (item.kind === 'resource') { const ext = extOf(file.path); return item.path.toLowerCase().endsWith(ext.toLowerCase()) ? item.path : item.path + ext }
  return `${item.path}/${item.kind === 'assign' ? 'intro/' : ''}${file.path}`
}

async function send(tabId, course, items) {
  stop = false; job = { state: 'busy', done: 0, of: items.length, label: 'Asking Moodle', note: '' }; tell({})
  // Chrome ends a silent background script after 30 seconds, also in the middle of a large file.
  const alive = setInterval(() => void chrome.runtime.getPlatformInfo(), 20_000)
  const missed = []
  let app = 0, sent = 0
  const ask = async m => { const r = await post(app, m); if (!r?.ok) throw new Error(r?.error === 'busy' ? 'busy' : 'silent') }
  try {
    for (const [n, item] of items.entries()) {
      tell({ done: n, label: item.name })
      let files = []
      try { files = await moodle(tabId, 'list', { kind: item.kind, id: item.id, files: item.files }); if (!files.length && item.kind !== 'assign') missed.push({ name: item.name, why: MISSED.none }) } catch (e) { if (!MISSED[e.message]) throw e; missed.push({ name: item.name, why: MISSED[e.message] }) }
      // Opened only now, so that a login that has run out is said in the popup, where the click was.
      if (!app) { app = await openApp(); await ask({ kind: 'start', title: course.title, moodleKey: course.moodleKey, of: items.length }) }
      for (const file of files) {
        if (stop) throw new Error('stopped')
        await wait(PAUSE)
        const path = placeOf(item, file), name = path.split('/').pop()
        let got
        try { got = await moodle(tabId, 'take', { url: file.url, kind: item.kind }) } catch (e) { if (!MISSED[e.message]) throw e; got = { skipped: e.message } }
        if (got.skipped) { missed.push({ name, why: MISSED[got.skipped] }); continue }
        // An empty file has one empty piece.
        for (let at = 0; at === 0 || at < got.size; at += PIECE) {
          if (stop) throw new Error('stopped')
          await ask({ kind: 'file', path, name, type: got.type, size: got.size, at, part: n, bytes: await moodle(tabId, 'read', at, Math.min(got.size, at + PIECE)) })
        }
        sent++
      }
      await wait(PAUSE)
    }
    await ask({ kind: 'done', missed })
    tell({ state: 'done', done: items.length, note: `${sent} ${sent === 1 ? 'file' : 'files'} sent. Go on in akademiq.` })
  } catch (e) {
    const note = WHY[e.message] ?? 'That did not work. Load the course page again and try once more.'
    if (app) await post(app, { kind: 'stop', note, missed })
    tell({ state: 'error', note })
  } finally { clearInterval(alive); void moodle(tabId, 'drop').catch(() => {}) }
}

/** One link for the inbox of akademiq. */
async function sendLink(url, title) {
  stop = false; job = { state: 'busy', link: true, note: '' }; tell({})
  try {
    const r = await post(await openApp(), { kind: 'link', url, title })
    // A version of akademiq without an inbox does not know this message.
    if (!r?.ok) throw new Error(r?.error === 'store' ? 'store' : 'silent')
    tell({ state: 'done', note: 'Saved to your inbox in akademiq.' })
  } catch (e) { tell({ state: 'error', note: WHY[e.message] ?? 'That did not work. Try once more.' }) }
}
