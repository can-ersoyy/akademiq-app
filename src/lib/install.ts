import { Capacitor } from '@capacitor/core'
import { useSyncExternalStore } from 'react'

interface Prompt extends Event { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> }
export type Install = 'ready' | 'installed' | 'manual' | 'none'
let event: Prompt | null = null
const alone = () => matchMedia('(display-mode: standalone)').matches
let state: Install = Capacitor.isNativePlatform() ? 'none' : alone() ? 'installed' : 'manual'
const subs = new Set<() => void>()
const set = (s: Install) => { state = s; subs.forEach(f => f()) }

/** Chrome offers the installation once, early on. Keep that offer for the button. */
export function listenForInstall() {
  if (state === 'none') return
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); event = e as Prompt; set('ready') })
  addEventListener('appinstalled', () => { event = null; set('installed') })
}
export const useInstall = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => state)
export async function install() {
  if (!event) return
  const e = event
  await e.prompt()
  if ((await e.userChoice).outcome !== 'accepted') { event = null; set('manual') }
}
