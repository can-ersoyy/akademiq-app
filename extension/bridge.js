/*
 * Runs in akademiq and passes messages on: from the extension to the page, and the answer back. It reads nothing itself.
 * Every message gets one answer, so the next piece is only sent when the page has the last one.
 */
(() => {
  const CHANNEL = 'akademiq-moodle', waiting = new Map()
  let last = 0
  addEventListener('message', e => {
    const d = e.data
    if (e.source !== window || e.origin !== location.origin || d?.channel !== CHANNEL || d.to !== 'extension') return
    waiting.get(d.id)?.(d)
  })
  function bytesOf(base64) { const s = atob(base64), b = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i); return b.buffer }
  chrome.runtime.onMessage.addListener((m, sender, answer) => {
    if (sender.id !== chrome.runtime.id || m?.channel !== CHANNEL) return
    // Another program can run on this computer under the same address.
    if (document.readyState !== 'loading' && !document.querySelector('meta[property="og:title"][content="akademiq"]')) { answer({ ok: false, error: 'other' }); return }
    const id = `${Date.now()}-${++last}`, { bytes, ...rest } = m, out = { ...rest, to: 'app', id }
    const end = r => { clearTimeout(timer); waiting.delete(id); answer(r) }
    const timer = setTimeout(() => end({ ok: false, error: 'silent' }), m.kind === 'hello' ? 700 : 20_000)
    waiting.set(id, d => end({ ok: !!d.ok, error: d.error }))
    if (bytes === undefined) window.postMessage(out, location.origin)
    else { const b = bytesOf(bytes); window.postMessage({ ...out, bytes: b }, location.origin, [b]) }
    return true
  })
})()
