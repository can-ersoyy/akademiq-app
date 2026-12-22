// Runs inside the service worker. If the stored program is damaged (a web page saved in place of a
// script), the new version takes over at once instead of waiting for every window to close.
let damaged = false, takeover = false
self.addEventListener('install', event => event.waitUntil((async () => {
  for (const name of await caches.keys()) {
    const cache = await caches.open(name)
    for (const req of await cache.keys()) {
      if (!/\.(m?js|css)(\?|$)/.test(req.url)) continue
      const res = await cache.match(req)
      if (res && /text\/html/.test(res.headers.get('content-type') || '')) damaged = true
    }
  }
  // Versions before this one could store such a page, so none of them may stay in charge.
  if (self.registration.active && (damaged || !(await caches.has('akademiq-healthy')))) { takeover = true; await self.skipWaiting() }
  await caches.open('akademiq-healthy')
})()))
self.addEventListener('activate', event => {
  if (!takeover) return
  event.waitUntil((async () => {
    await self.clients.claim()
    // Not awaited: the reload is answered only after this step has ended, so waiting here would block both.
    for (const c of await self.clients.matchAll({ type: 'window' })) c.navigate(c.url).catch(() => {})
  })())
})
