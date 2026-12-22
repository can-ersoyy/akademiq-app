import { useEffect, useState } from 'react'
import { App as Native } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { APK, backend, BUILD, type User } from '../lib/backend'
import * as db from '../lib/db'
import { startSync, syncSoon } from '../lib/sync'
import { flush } from '../pen/ink'
import { Account } from './Account'
import { Course } from './Course'
import { Home } from './Home'
import { Settings } from './Settings'
import { SplitEditor } from './SplitEditor'
import { Study } from './Study'
import { Viewer } from './Viewer'
import { go, useRoute } from './hooks'

const LAST = 'akademiq-user'
const remembered = (): User | null => { try { return JSON.parse(localStorage.getItem(LAST) ?? 'null') } catch { return null } }

export function App() {
  // The last account opens straight away, so the app also starts offline.
  const [user, setUser] = useState<User | null>(() => { const u = remembered(); db.openAccount(u?.id ?? 'local'); return u })
  const [dialog, setDialog] = useState<'account' | null>(null)
  const route = useRoute()

  useEffect(() => {
    backend.onExpired(() => startSync(null))
    startSync(user && backend.signedIn() ? user.id : null)
    const wake = () => { if (document.visibilityState === 'visible') syncSoon(300) }
    const online = () => syncSoon(300)
    document.addEventListener('visibilitychange', wake); addEventListener('online', online)
    const every = setInterval(() => { if (document.visibilityState === 'visible') syncSoon(0) }, 60_000)
    void navigator.storage?.persist?.()
    let back: { remove: () => void } | undefined
    if (Capacitor.isNativePlatform()) void Native.addListener('backButton', () => { const h = location.hash.slice(1) || '/'; if (h === '/') void Native.exitApp(); else history.back() }).then(l => { back = l })
    return () => { document.removeEventListener('visibilitychange', wake); removeEventListener('online', online); clearInterval(every); back?.remove() }
  }, [])

  function signedIn(u: User) {
    localStorage.setItem(LAST, JSON.stringify(u))
    db.openAccount(u.id); setUser(u); startSync(u.id)
  }
  async function signOut() {
    await flush()
    await backend.signOut()
    localStorage.removeItem(LAST)
    startSync(null); db.openAccount('local'); setUser(null)
    location.hash = '/'
  }

  const [, a, id, b, c, d] = route.split('/').map(s => decodeURIComponent(s))
  const key = `${user?.id ?? 'local'}`
  let page = <Home key={key} user={user} onAccount={() => setDialog('account')} />
  if (a === 'settings') page = <Settings key={key} user={user} onAccount={() => setDialog('account')} onSignOut={signOut} />
  if (a === 'c' && id) {
    if (b === 'p') page = <Study key={key + id} courseId={id} fileId={c} markerId={d} onAccount={() => setDialog('account')} />
    else if (b === 'f') page = <Viewer key={key + c} courseId={id} fileId={c} />
    else if (b === 'split') page = <SplitEditor key={key + c} courseId={id} fileId={c} />
    else page = <Course key={key + id} courseId={id} tab={b ?? ''} />
  }
  return <>{page}{(dialog || a === 'invite') && <Account invite={a === 'invite' ? id : undefined} onUser={signedIn} onClose={() => { setDialog(null); if (a === 'invite') go('/', true) }} />}{Capacitor.isNativePlatform() ? <AppUpdate /> : <Update />}</>
}

function Update() {
  const { needRefresh: [need, setNeed], updateServiceWorker } = useRegisterSW()
  if (!need) return null
  return <div className="toast" role="status">A new version is ready.<button className="text" onClick={() => void flush().then(() => updateServiceWorker(true))}>Update now</button><button className="text" onClick={() => setNeed(false)}>Later</button></div>
}

/** The Android app is not in a store, so it looks for new versions itself. */
function AppUpdate() {
  const [need, setNeed] = useState(false)
  useEffect(() => { if (BUILD) backend.androidApp().then(a => setNeed(a.build > BUILD), () => {}) }, [])
  if (!need) return null
  return <div className="toast" role="status">A new version of the app is ready.<button className="text" onClick={() => { window.open(APK, '_blank'); setNeed(false) }}>Download</button><button className="text" onClick={() => setNeed(false)}>Later</button></div>
}
