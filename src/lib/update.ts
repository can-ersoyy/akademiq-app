import { App } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { CapacitorUpdater } from '@capgo/capacitor-updater'

declare const __BUILD__: { id: string; time: number; native: string }
export const BUILD = __BUILD__
const SITE = 'https://akademiq.app/update/'
let ready: { id: string } | null = null
let busy = false

/** Tells the shell that this version runs. Without this call it returns to the previous one. */
export function started() { if (Capacitor.isNativePlatform()) void CapacitorUpdater.notifyAppReady() }

/**
 * Looks for a newer version and downloads it. 'ready': it starts with the next launch, or right away
 * with applyUpdate(). 'apk': the native part changed, so the person has to install a new APK.
 */
export async function checkUpdate(): Promise<'ready' | 'apk' | null> {
  if (!Capacitor.isNativePlatform() || busy) return null
  if (ready) return 'ready'
  busy = true
  try {
    const v = (await (await fetch(`${SITE}version.json?${Date.now()}`, { cache: 'no-store' })).json()) as { id: string; time: number; native: string; sha256: string }
    if (v.id === __BUILD__.id || v.time <= __BUILD__.time) return null
    if (v.native !== (await App.getInfo()).version) return 'apk'
    const { bundles } = await CapacitorUpdater.list()
    const old = bundles.find(b => b.version === v.id)
    if (old?.status === 'error') return null
    const b = old && old.status !== 'downloading' ? old : await CapacitorUpdater.download({ url: `${SITE}bundle.zip?${v.id}`, version: v.id, checksum: v.sha256 })
    await CapacitorUpdater.next({ id: b.id })
    ready = { id: b.id }
    return 'ready'
  } finally { busy = false }
}
export async function applyUpdate() { if (ready) await CapacitorUpdater.set(ready) }
