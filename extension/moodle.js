/*
 * Runs in the Moodle page, only after a click on the extension. Reads the list of files and gets them with the
 * session that is already open there. It never opens submissions, feedback, forums or grades: only the addresses
 * in OWN count as files, and only three kinds of activities are followed.
 */
(() => {
  const KINDS = /\/mod\/(resource|folder|assign)\/view\.php$/
  /** File areas of teachers. Submissions are in `assignsubmission_file`, feedback in `assignfeedback_file`. */
  const OWN = {
    resource: /\/pluginfile\.php\/\d+\/mod_resource\/content\/\d+\/(.+)$/,
    folder: /\/pluginfile\.php\/\d+\/mod_folder\/content\/\d+\/(.+)$/,
    assign: /\/pluginfile\.php\/\d+\/mod_assign\/(?:introattachment|intro|activityattachment)\/\d+\/(.+)$/,
  }
  const VIDEO = /\.(mp4|m4v|f4v|flv|webm|mov|mkv|avi|wmv|mpe?g|mp3|m4a|wav)$/i
  const MAX = 100 * 1024 ** 2

  // The same names as in the zip of the Download Center, so that files from both ways meet in one place.
  const clean = t => t.normalize('NFC').replace(/[\u0000-\u001f\u007f&<>"`|':\\/]/g, '').trim()
  const short = t => { const c = [...t]; return c.length <= 64 ? t : c.slice(0, 31).join('') + '___' + c.slice(-30).join('') }
  const nameOf = (t, other) => short(clean(t)) || other
  const words = e => (e?.textContent ?? '').replace(/\s+/g, ' ').trim()

  const abs = (href, base) => { try { return new URL(href, base) } catch { return null } }
  /** The place of a file inside its activity, or null if it is not a file of a teacher on this Moodle. */
  function ownPath(href, kind, base = location.href) {
    const u = abs(href, base), m = u && u.origin === location.origin && OWN[kind].exec(u.pathname)
    if (!m) return null
    try { return m[1].split('/').map(decodeURIComponent).map(p => p.normalize('NFC').replace(/[\\/]/g, '_')).filter(p => p && p !== '.' && p !== '..').join('/') || null } catch { return null }
  }
  function filesIn(root, kind, base = location.href) {
    const found = new Map()
    for (const e of root.querySelectorAll('a[href], object[data], embed[src], iframe[src]')) {
      const href = e.getAttribute('href') ?? e.getAttribute('data') ?? e.getAttribute('src'), path = ownPath(href, kind, base)
      if (path && !found.has(path)) found.set(path, abs(href, base).href)
    }
    return [...found].map(([path, url]) => ({ path, url }))
  }

  function scan() {
    const at = new URL(location.href), course = /\/course\/(view|section)\.php$/.test(at.pathname)
    const courseId = /(?:^|\s)course-(\d+)(?:\s|$)/.exec(document.body.className)?.[1] ?? (/view\.php$/.test(at.pathname) ? at.searchParams.get('id') : null)
    if (!course || !/^\d+$/.test(courseId ?? '')) return { error: 'page' }
    const title = words(document.querySelector('.page-header-headings h1, #page-header h1, h1')) || document.title.replace(/^(Course|Kurs):\s*/i, '')
    const items = [], seen = new Set(), used = new Set()
    for (const a of document.querySelectorAll('a[href]')) {
      const u = abs(a.getAttribute('href'), location.href), m = u?.origin === location.origin && KINDS.exec(u.pathname), id = u?.searchParams.get('id')
      const box = m && a.closest('.activity')
      // A link in a text can lead to another course. Only the entry of the file itself counts.
      if (!box || !/^\d+$/.test(id ?? '') || seen.has(id) || (box.id && box.id !== `module-${id}`)) continue
      seen.add(id); add(m[1], id, box, a)
    }
    // A folder that is shown inside the course page has no link to a page of its own.
    for (const box of document.querySelectorAll('.activity.modtype_folder[id^="module-"]')) { const id = box.id.slice(7); if (!seen.has(id)) { seen.add(id); add('folder', id, box, null) } }

    function add(kind, id, box, link) {
      const label = box.querySelector('.instancename') ?? link, copy = label?.cloneNode(true)
      copy?.querySelectorAll('.accesshide, .sr-only, .visually-hidden').forEach(x => x.remove())
      const name = words(copy) || box.querySelector('[data-activityname]')?.getAttribute('data-activityname') || kind
      const part = box.closest('[data-for="section"], li.section'), head = part?.querySelector('[data-for="section_title"], .sectionname')
      const section = words(head) || part?.getAttribute('aria-label') || 'General'
      const files = kind === 'folder' ? filesIn(box, 'folder') : []
      if (!link && !files.length) return
      const base = `${nameOf(section, 'General')}/${nameOf(name, kind)}`
      // Numbered over the whole course, so that sending only some files gives them the same names.
      let path = base
      for (let n = 2; used.has(path); n++) path = `${base} (${n})`
      used.add(path)
      items.push({ id, kind, name, section, path, ...(files.length ? { files } : {}) })
    }
    const apart = [...document.querySelectorAll('[data-for="section"], li.section')].filter(s => !s.querySelector('.activity') && s.querySelector('a[href*="/course/section.php"], a[href*="&section="]')).length
    return { origin: location.origin, courseId, moodleKey: `${location.host}/${courseId}`, title, items, apart }
  }

  const fail = code => { throw new Error(code) }
  const wait = ms => new Promise(r => setTimeout(r, ms))
  const signedOut = (r, doc) => /\/login\//.test(new URL(r.url).pathname) || !!doc?.querySelector('input[name="logintoken"], form#login, #page-login-index') || !!doc?.body?.classList.contains('notloggedin')

  async function get(url, again = true) {
    let r
    try { r = await fetch(url, { credentials: 'include' }) } catch {
      // Without a session, many universities lead to a login on another address, which looks like a broken connection.
      const course = await fetch(location.href, { credentials: 'include', redirect: 'manual' }).catch(() => null)
      fail(course?.type === 'opaqueredirect' ? 'login' : 'network')
    }
    if ((r.status === 429 || r.status === 503) && again) { await wait(Math.min(30, Number(r.headers.get('Retry-After')) || 5) * 1000); return get(url, false) }
    if (signedOut(r)) fail('login')
    if (!r.ok) { void r.body?.cancel(); fail(r.status === 401 ? 'login' : 'http') }
    return r
  }
  const isPage = r => /^\s*text\/html/i.test(r.headers.get('Content-Type') ?? '')
  async function pageOf(r) {
    const doc = new DOMParser().parseFromString(await r.text(), 'text/html')
    if (signedOut(r, doc)) fail('login')
    return doc
  }
  /** Which files belong to an entry of the course. A single file may already come with the answer. */
  async function list({ kind, id, files }) {
    if (files?.length) return files
    if (!KINDS.test(`/mod/${kind}/view.php`) || !/^\d+$/.test(id)) fail('http')
    const root = location.pathname.replace(/\/course\/(view|section)\.php$/, ''), url = `${location.origin}${root}/mod/${kind}/view.php?id=${id}${kind === 'resource' ? '&redirect=1' : ''}`
    const r = await get(url), direct = kind === 'resource' && ownPath(r.url, kind)
    if (direct) { void r.body?.cancel(); return [{ path: direct, url: r.url }] }
    if (!isPage(r)) { void r.body?.cancel(); fail('none') }
    const found = filesIn((await pageOf(r)), kind, r.url)
    return kind === 'resource' ? found.slice(0, 1) : found
  }

  let held = null
  /** Gets one file and keeps it here. It leaves in pieces, because messages of an extension have a largest size. */
  async function take({ url, kind }) {
    held = null
    const name = ownPath(url, kind)
    if (!name) fail('http')
    if (VIDEO.test(name)) return { skipped: 'media' }
    const r = await get(url), type = (r.headers.get('Content-Type') ?? '').split(';')[0].trim()
    if (/^(video|audio)\//i.test(type)) { void r.body?.cancel(); return { skipped: 'media' } }
    if (Number(r.headers.get('Content-Length')) > MAX) { void r.body?.cancel(); return { skipped: 'large' } }
    // A real HTML file keeps its own address. Anything else that is a page is Moodle speaking.
    if (isPage(r) && !ownPath(r.url, kind)) { await pageOf(r); fail('none') }
    const parts = [], reader = r.body?.getReader()
    for (let size = 0; reader;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > MAX) { void reader.cancel(); return { skipped: 'large' } } parts.push(value) }
    held = new Blob(parts)
    return { size: held.size, type }
  }
  const read = (from, to) => new Promise((done, no) => { if (!held) return no(new Error('network')); const f = new FileReader(); f.onload = () => done(f.result.slice(f.result.indexOf(',') + 1)); f.onerror = () => no(new Error('network')); f.readAsDataURL(held.slice(from, to)) })
  const drop = () => { held = null }

  globalThis.akademiqMoodle = { scan, list, take, read, drop }
})()
