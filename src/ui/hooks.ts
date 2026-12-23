import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import * as db from '../lib/db'
import type { Kind } from '../lib/types'
import { onSync, syncState } from '../lib/sync'

/** Reads from the local database and reads again when one of these kinds changes. A failure is shown (Saved.tsx) and tried again. */
export function useLive<T>(read: () => Promise<T>, kinds: (Kind | 'blobs')[], deps: unknown[]): T | undefined {
  const [value, set] = useState<T>()
  const fn = useRef(read); fn.current = read
  const run = useCallback(() => {
    let live = true, t = 0, tries = 0
    const go = () => void fn.current().then(v => { if (!live) return; db.fault(fn, null); set(v) }, e => {
      if (!live) return
      // Many failures are over a moment later, so only the second one in a row is shown.
      if (tries) db.fault(fn, db.why(e))
      t = window.setTimeout(go, Math.min(15_000, 1000 * 2 ** tries)); if (tries < 9) tries++
    })
    go()
    return () => { live = false; clearTimeout(t) }
  }, [])
  useEffect(() => {
    let stop = run(), t = 0
    const off = db.onChange(k => { if (kinds.includes(k)) { clearTimeout(t); t = window.setTimeout(() => { stop(); stop = run() }, 60) } })
    return () => { stop(); off(); clearTimeout(t); db.fault(fn, null) }
    // eslint-disable-next-line
  }, deps)
  return value
}
export const useSync = () => useSyncExternalStore(onSync, syncState)
const hash = () => location.hash.slice(1) || '/'
export const useRoute = () => useSyncExternalStore(f => { addEventListener('hashchange', f); return () => removeEventListener('hashchange', f) }, hash)
export const go = (to: string, replace = false) => { if (replace) { history.replaceState(null, '', '#' + to); dispatchEvent(new HashChangeEvent('hashchange')) } else location.hash = to }
