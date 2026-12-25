import { useSyncExternalStore } from 'react'

/** How akademiq looks on this device. The colours are in styles/tokens.css. boot.js sets the look before anything is drawn. */
export const THEMES = { light: 'Light', dark: 'Dark', sepia: 'Sepia', gray: 'Grayscale', auto: 'Like this device' } as const
export type Theme = keyof typeof THEMES
/** Three complete designs of the app. Each works with every theme. `studio` and `folio` are in styles/studio.css and styles/folio.css, and each only counts under its own :root[data-look], so no design changes with another. `folio` also builds the pages differently: those parts are in ui/folio. */
export const DESIGNS = { classic: 'Classic', studio: 'Studio', folio: 'Folio' } as const
export type Design = keyof typeof DESIGNS
export interface Look { theme: Theme; design: Design; /** PDF pages, writing paper and figures take part. Only how they are shown, never what is saved. */ pages: boolean; /** Easier reading: bigger text, more space between the lines, a calm column. Good on phones. */ easier?: boolean }
const KEY = 'akademiq-theme', night = matchMedia('(prefers-color-scheme:dark)')
const read = (): Look => { try { const o = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Look>; return { theme: o.theme && Object.hasOwn(THEMES, o.theme) ? o.theme : 'light', design: o.design && Object.hasOwn(DESIGNS, o.design) ? o.design : 'classic', pages: o.pages !== false, easier: !!o.easier } } catch { return { theme: 'light', design: 'classic', pages: true } } }
let now = read()
const subs = new Set<() => void>()
function apply() {
  const root = document.documentElement
  root.dataset.theme = now.theme === 'auto' ? (night.matches ? 'dark' : 'light') : now.theme
  root.dataset.look = now.design
  root.dataset.pages = now.pages ? 'on' : 'off'
  root.dataset.read = now.easier ? 'easier' : 'normal'
  // The bar of the browser or phone above the app.
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', getComputedStyle(root).getPropertyValue('--desk').trim())
}
export function setLook(l: Partial<Look>) { now = { ...now, ...l }; try { localStorage.setItem(KEY, JSON.stringify(now)) } catch { /* private mode */ } apply(); subs.forEach(f => f()) }
export const useLook = () => useSyncExternalStore(f => { subs.add(f); return () => { subs.delete(f) } }, () => now)
night.addEventListener('change', apply)
// Another tab changed it.
addEventListener('storage', e => { if (e.key === KEY) { now = read(); apply(); subs.forEach(f => f()) } })
apply()
