import { useEffect, useRef, useState } from 'react'
import { flush } from '../pen/ink'
import { syncNow, syncState } from '../lib/sync'
import { Icon } from './bits'

const ENOUGH = 72

/** Pull the page down at its top and let go to sync, with a finger or the pen. */
export function PullToSync({ signedIn }: { signedIn: boolean }) {
  const [pull, setPull] = useState(0)
  const [note, setNote] = useState('')
  const busy = useRef(false)
  useEffect(() => {
    let from: { x: number; y: number } | null = null, far = 0, hide = 0
    const reset = () => { from = null; far = 0; setPull(0) }
    const start = (e: TouchEvent) => { from = !busy.current && e.touches.length === 1 && scrollY <= 0 && !document.querySelector('dialog[open]') && !(e.target as Element).closest?.('.grab') ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null }
    const move = (e: TouchEvent) => {
      if (!from) return
      const dy = e.touches[0].clientY - from.y, dx = Math.abs(e.touches[0].clientX - from.x)
      if (e.touches.length > 1 || scrollY > 0 || (far === 0 && dx > Math.abs(dy))) return reset()
      // The further, the heavier, so that it feels like pulling on something.
      far = dy > 8 ? Math.min(120, (dy - 8) * 0.5) : 0
      setPull(far)
    }
    const end = async () => {
      const go = far >= ENOUGH
      reset()
      if (!go) return
      busy.current = true; clearTimeout(hide)
      if (!signedIn) setNote('Sign in to sync')
      else {
        setNote('Syncing')
        await flush()
        await Promise.all([syncNow(), new Promise(r => setTimeout(r, 600))])
        // A sync that was already running finishes first.
        for (let i = 0; i < 240 && syncState().state === 'busy'; i++) await new Promise(r => setTimeout(r, 250))
        const s = syncState().state
        setNote(s === 'idle' ? 'Synced' : s === 'offline' ? 'Offline, saved here' : s === 'off' ? 'Sign in again to sync' : s === 'busy' ? 'Still syncing' : 'Sync problem')
      }
      hide = window.setTimeout(() => { setNote(''); busy.current = false }, 1400)
    }
    addEventListener('touchstart', start, { passive: true }); addEventListener('touchmove', move, { passive: true }); addEventListener('touchend', end); addEventListener('touchcancel', reset)
    return () => { removeEventListener('touchstart', start); removeEventListener('touchmove', move); removeEventListener('touchend', end); removeEventListener('touchcancel', reset); clearTimeout(hide); busy.current = false }
  }, [signedIn])
  if (!pull && !note) return null
  return <div className={'pull' + (pull ? ' held' : '')} role="status" style={{ height: note ? 52 : pull }}><span style={{ opacity: note ? 1 : Math.min(1, pull / ENOUGH) }}><Icon name="cloud" size={18} />{note || (pull >= ENOUGH ? 'Let go to sync' : 'Pull to sync')}</span></div>
}
