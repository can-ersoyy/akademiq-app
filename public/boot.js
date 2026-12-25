// Watches the start. If nothing appears, it throws away the stored program and loads it anew.
// Courses and handwriting are kept in a different place and are never touched here.
(function () {
  // The look, before anything is drawn. The same rules are in src/lib/theme.ts.
  try { var look = JSON.parse(localStorage.getItem('akademiq-theme') || '{}'), t = look.theme || 'light'; document.documentElement.dataset.theme = t === 'auto' ? (matchMedia('(prefers-color-scheme:dark)').matches ? 'dark' : 'light') : t; document.documentElement.dataset.look = look.design === 'studio' || look.design === 'folio' ? look.design : 'classic' } catch (e) { /* private mode */ }
  var seen = [], root = function () { return document.getElementById('root') }
  var empty = function () { return !root() || !root().childElementCount }
  function tell(text) { try { fetch('/api/oops', { method: 'POST', body: String(text).slice(0, 900), keepalive: true }).catch(function () {}) } catch (e) { /* offline */ } }
  addEventListener('error', function (e) { var t = e.target; seen.push(t && t.src ? 'not loaded: ' + t.src : e.message + ' at ' + e.filename + ':' + e.lineno); if (t && t.src && /module/.test(t.type)) check() }, true)
  addEventListener('unhandledrejection', function (e) { seen.push('rejected: ' + ((e.reason && e.reason.stack) || e.reason)) })
  window.akademiqRepair = function () {
    var jobs = []
    if (window.caches) jobs.push(caches.keys().then(function (k) { return Promise.all(k.map(function (n) { return caches.delete(n) })) }))
    if (navigator.serviceWorker) jobs.push(navigator.serviceWorker.getRegistrations().then(function (r) { return Promise.all(r.map(function (x) { return x.unregister() })) }))
    return Promise.all(jobs).catch(function () {}).then(function () { location.replace('/?new=' + Date.now() + location.hash) })
  }
  function show() {
    var box = document.createElement('div'); box.style.cssText = 'max-width:420px;margin:15vh auto;padding:0 20px;font:17px system-ui;color:#1b2438;display:grid;gap:14px;justify-items:start'
    box.innerHTML = '<b style="font-size:22px">akademiq could not start</b><span>Your courses and handwriting are safe. Load the program again, with an internet connection.</span><button style="font:inherit;padding:12px 18px;background:#2340c7;color:#fff;border:0;border-radius:4px">Load again</button><small></small>'
    box.querySelector('button').onclick = window.akademiqRepair; box.querySelector('small').textContent = seen.slice(0, 2).join(' | ').slice(0, 300)
    root().appendChild(box)
  }
  var done = false
  function check() {
    if (done || !empty()) return
    done = true
    tell('blank start: ' + seen.join(' | ') + ' | ' + location.pathname)
    var tried = 0; try { tried = Number(sessionStorage.getItem('akademiq-repair')) || 0; sessionStorage.setItem('akademiq-repair', tried + 1) } catch (e) { tried = 1 }
    if (!tried && navigator.onLine) window.akademiqRepair(); else show()
  }
  setTimeout(check, 9000)
  window.akademiqTell = tell
})()
