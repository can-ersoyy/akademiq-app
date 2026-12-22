import { Capacitor } from '@capacitor/core'
import { useSyncExternalStore } from 'react'
import { registerSW } from 'virtual:pwa-register'
import { flush } from '../pen/ink'
import { applyUpdate, BUILD, checkUpdate } from './update'

/** One place that knows about new versions, for the note at the bottom and for the settings. */
export interface VersionState { found: 'ready' | 'apk' | null; later: boolean; checking: boolean }
let state: VersionState = { found: null, later: false, checking: false }
const subs = new Set<() => void>()
const set = (s: Partial<VersionState>) => { state = { ...state, ...s }; subs.forEach(f => f()) }
export const useVersion = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => state)
export const builtAt = new Date(BUILD.time * 1000)

let worker: ServiceWorkerRegistration | undefined
let reload: ((now?: boolean) => Promise<void>) | undefined

export function watchVersion() {
  let last = Date.now()
  if (!Capacitor.isNativePlatform()) reload = registerSW({ onNeedRefresh: () => set({ found: 'ready', later: !!state.found && state.later }), onRegisteredSW: (_url, r) => { worker = r } })
  else void look().catch(() => {})
  // An installed app is rarely loaded anew, so it looks for updates when it comes back to the front.
  const quiet = () => { if (document.visibilityState === 'visible' && navigator.onLine && Date.now() - last > 5 * 60_000) { last = Date.now(); void look().catch(() => {}) } }
  document.addEventListener('visibilitychange', quiet)
  setInterval(quiet, 10 * 60_000)
}

async function look() {
  if (Capacitor.isNativePlatform()) { const f = await checkUpdate(); if (f) set({ found: f, later: state.found === f && state.later }); return }
  if (!worker) return
  await worker.update()
  const w = worker.installing
  if (w) await new Promise<void>(done => { const t = setTimeout(done, 60_000); w.addEventListener('statechange', () => { if (['installed', 'activated', 'redundant'].includes(w.state)) { clearTimeout(t); done() } }) })
  if (worker.waiting) set({ found: 'ready' })
}
/** For the button in the settings. Says if the check itself worked. */
export async function checkNow(): Promise<boolean> {
  set({ checking: true })
  try { await look(); return !!worker || Capacitor.isNativePlatform() } catch { return false } finally { set({ checking: false }) }
}
export const notNow = () => set({ later: true })
export async function updateNow() {
  await flush()
  if (Capacitor.isNativePlatform()) return applyUpdate()
  await reload?.(true)
  // Another open window can hold the old version back. Loading anew is then what is left.
  setTimeout(() => location.reload(), 4000)
}
