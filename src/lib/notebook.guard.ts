/*
 * The code of a notebook comes from someone else. Python can reach everything that this worker can, so before
 * Python starts, the worker loses the way to the courses, the handwriting and the account of the person.
 */
const scope = globalThis as any, own = scope.location.origin as string
const allowed = (url: URL) => url.origin !== own || url.pathname.startsWith('/py/')
const put = (o: object, k: string, value: unknown) => Object.defineProperty(o, k, { value, writable: false, configurable: false })

/** The objects that hold what a worker can do, from the worker itself up. */
const chain: object[] = []
for (let o = scope; o && o !== Object.prototype; o = Object.getPrototypeOf(o)) chain.push(o)
for (const k of ['indexedDB', 'caches', 'Worker', 'SharedWorker', 'BroadcastChannel', 'EventSource', 'WebSocket', 'WebTransport', 'importScripts', 'cookieStore', 'webkitRequestFileSystem', 'webkitRequestFileSystemSync'])
  for (const o of chain) if (Object.prototype.hasOwnProperty.call(o, k)) put(o, k, undefined)
for (const k of ['storage', 'locks', 'serviceWorker', 'storageBuckets']) for (let o = Object.getPrototypeOf(scope.navigator); o && o !== Object.prototype; o = Object.getPrototypeOf(o)) if (Object.prototype.hasOwnProperty.call(o, k)) put(o, k, undefined)

const load = scope.fetch.bind(scope) as typeof fetch
const safe = (input: RequestInfo | URL, init?: RequestInit) => {
  const req = new Request(input, init)
  return allowed(new URL(req.url)) ? load(new Request(req, { credentials: 'omit' })) : Promise.reject(new TypeError('Notebooks cannot open akademiq itself.'))
}
for (const o of chain) if (Object.prototype.hasOwnProperty.call(o, 'fetch')) put(o, 'fetch', safe)

const proto = XMLHttpRequest.prototype, open = proto.open as (...a: unknown[]) => void
put(proto, 'open', function (this: XMLHttpRequest, method: string, url: string | URL, ...rest: unknown[]) {
  if (!allowed(new URL(url, scope.location.href))) throw new TypeError('Notebooks cannot open akademiq itself.')
  return open.call(this, method, url, ...rest)
})
export {}
