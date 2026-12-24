const $ = id => document.getElementById(id)
const KIND = { resource: '', folder: 'Folder', assign: 'Assignment, only the task' }
let tab, course, link

function count() {
  const boxes = [...document.querySelectorAll('#list input[data-n]')], on = boxes.filter(b => b.checked).length
  $('count').textContent = `${on} of ${boxes.length} selected`
  $('all').checked = on === boxes.length; $('all').indeterminate = on > 0 && on < boxes.length; $('send').disabled = !on
  for (const f of document.querySelectorAll('fieldset')) { const mine = [...f.querySelectorAll('input[data-n]')], n = mine.filter(b => b.checked).length, all = f.querySelector('.part input'); all.checked = n === mine.length; all.indeterminate = n > 0 && n < mine.length }
}
function tick(text, more, set) {
  const label = document.createElement('label'), box = document.createElement('input'), span = document.createElement('span')
  label.className = 'tick'; box.type = 'checkbox'; box.checked = true; span.textContent = text
  if (more) { const s = document.createElement('small'); s.textContent = ` ${more}`; span.append(s) }
  box.addEventListener('change', () => { set?.(box.checked); count() }); label.append(box, span)
  return label
}
function draw() {
  const parts = new Map()
  course.items.forEach((item, n) => { const l = parts.get(item.section) ?? []; l.push([item, n]); parts.set(item.section, l) })
  for (const [name, list] of parts) {
    const field = document.createElement('fieldset'), head = document.createElement('legend')
    const all = tick(name, '', on => { for (const b of field.querySelectorAll('input[data-n]')) b.checked = on }); all.classList.add('part')
    head.append(all); field.append(head)
    for (const [item, n] of list) { const row = tick(item.name, item.files ? `Folder, ${item.files.length} ${item.files.length === 1 ? 'file' : 'files'}` : KIND[item.kind]); row.querySelector('input').dataset.n = n; field.append(row) }
    $('list').append(field)
  }
  count()
}
/** A video, a paper or another page that can be saved for later. */
function showLink(job) {
  const busy = job.state === 'busy'
  $('work').hidden = $('stop').hidden = $('pick').hidden = $('send').hidden = true
  $('save').hidden = job.state === 'done' || !link; $('save').disabled = busy; $('save').textContent = busy ? 'Saving' : link?.type ? 'Save to Akademiq' : 'Save this page to Akademiq'
  if (job.note) $('note').textContent = job.note
}
function show(job) {
  if (link || job.link) return showLink(job)
  const busy = job.state === 'busy', idle = !busy && !!course?.items.length
  $('work').hidden = !busy; $('stop').hidden = !busy; $('pick').hidden = $('send').hidden = !idle
  if (busy) { $('title').textContent = 'Sending files to akademiq'; $('bar').max = job.of; $('bar').value = job.done; $('label').textContent = job.label; $('note').textContent = 'Keep the Moodle page open.' }
  else { if (course) $('title').textContent = course.title; if (job.note) $('note').textContent = job.note }
}

$('all').addEventListener('change', () => { for (const b of document.querySelectorAll('#list input[data-n]')) b.checked = $('all').checked; count() })
$('send').addEventListener('click', () => {
  const items = [...document.querySelectorAll('#list input[data-n]:checked')].map(b => course.items[Number(b.dataset.n)])
  $('send').disabled = true
  void chrome.runtime.sendMessage({ kind: 'send', tabId: tab.id, course: { title: course.title, moodleKey: course.moodleKey }, items })
})
$('save').addEventListener('click', () => { $('save').disabled = true; void chrome.runtime.sendMessage({ kind: 'link', url: link.url, title: link.title }) })
$('stop').addEventListener('click', () => { $('stop').disabled = true; void chrome.runtime.sendMessage({ kind: 'stop' }) })
chrome.runtime.onMessage.addListener(m => { if (m.kind === 'progress') { $('stop').disabled = false; if (m.job.state !== 'busy' && course) count(); show(m.job) } })

async function start() {
  const job = await chrome.runtime.sendMessage({ kind: 'state' })
  if (job.state === 'busy') { if (job.link) $('title').textContent = 'Saving a link'; return show(job) }
  ;[tab] = await chrome.tabs.query({ active: true, currentWindow: true })
  const say = (title, note) => { $('title').textContent = title; $('note').textContent = note }
  link = globalThis.akademiqLink(tab?.url ?? '', tab?.title)
  if (link) { say(link.title, ''); $('type').textContent = link.type; $('url').textContent = link.url; $('link').hidden = false; return showLink({ state: 'idle' }) }
  let r
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['moodle.js'] })
    ;[r] = await chrome.scripting.executeScript({ target: { tabId: tab.id }, func: () => globalThis.akademiqMoodle.scan() })
  } catch { /* a page of Chrome itself */ }
  if (!r?.result || r.result.error) {
    say('No Moodle course here', 'Open the main page of a course in Moodle, then click here again.')
    // Any other website can be saved too. Without a result it is a page of Chrome itself.
    if (r?.result && /^https?:/.test(tab.url ?? '') && !tab.url.startsWith('https://akademiq.app/')) { link = { url: tab.url, title: tab.title ?? '' }; showLink({ state: 'idle' }) }
    return
  }
  const { items, apart, title } = r.result
  const more = apart ? `${apart} ${apart === 1 ? 'section opens' : 'sections open'} on a page of their own. Open one and click here again to send its files.` : ''
  if (!items.length) return say(title, more || 'There are no files to send on this page. Are you signed in?')
  course = r.result; say(title, more); draw(); show({ state: 'idle' })
}
void start()
