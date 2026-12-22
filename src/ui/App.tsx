import { useEffect, useState } from 'react'
import { App as Native } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { useRegisterSW } from 'virtual:pwa-register/react'
import { APK, backend, type User } from '../lib/backend'
import * as db from '../lib/db'
import { startSync, syncSoon } from '../lib/sync'
import { go as writeOn } from '../lib/writer'
import { flush } from '../pen/ink'
import { Account } from './Account'
import { Course } from './Course'
import { Admin } from './Admin'
import { Home } from './Home'
import { NewCourse } from './NewCourse'
import { Settings } from './Settings'
import { SplitEditor } from './SplitEditor'
import { Study } from './Study'
import { TopicPage } from './Topics'
import { Viewer } from './Viewer'
import { applyUpdate, checkUpdate } from '../lib/update'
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
    writeOn()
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
    db.openAccount(u.id); setUser(u); startSync(u.id); writeOn()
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
  if (a === 'new') page = <NewCourse key={key} onAccount={() => setDialog('account')} />
  if (a === 'admin') page = <Admin />
  if (a === 'c' && id) {
    if (b === 'p') page = <Study key={key + id} courseId={id} fileId={c} markerId={d} onAccount={() => setDialog('account')} />
    else if (b === 't') page = <TopicPage key={key + c} courseId={id} topicId={c} />
    else if (b === 'f') page = <Viewer key={key + c} courseId={id} fileId={c} />
    else if (b === 'split') page = <SplitEditor key={key + c} courseId={id} fileId={c} />
    else page = <Course key={key + id} courseId={id} tab={b ?? ''} />
  }
  return <>{page}{(dialog || a === 'invite') && <Account invite={a === 'invite' ? id : undefined} onUser={signedIn} onClose={() => { setDialog(null); if (a === 'invite') go('/', true) }} />}{Capacitor.isNativePlatform() ? <AppUpdate /> : <Update />}</>
}

function Update() {
  const { needRefresh: [need, setNeed], updateServiceWorker } = useRegisterSW({
    // An installed app is rarely loaded anew, so it looks for updates when it comes back to the front.
    onRegisteredSW(_url, r) {
      if (!r) return
      let last = Date.now()
      const look = () => { if (document.visibilityState === 'visible' && navigator.onLine && Date.now() - last > 5 * 60_000) { last = Date.now(); r.update().catch(() => {}) } }
      document.addEventListener('visibilitychange', look)
      setInterval(look, 10 * 60_000)
    },
  })
  if (!need) return null
  return <div className="toast" role="status">A new version is ready.<button className="text" onClick={() => void flush().then(() => updateServiceWorker(true))}>Update now</button><button className="text" onClick={() => setNeed(false)}>Later</button></div>
}

/** The Android app updates itself from the website. Only changes to its native part need a new APK. */
function AppUpdate() {
  const [found, setFound] = useState<'ready' | 'apk' | null>(null)
  useEffect(() => {
    const run = () => { if (document.visibilityState === 'visible') void checkUpdate().then(r => { if (r) setFound(r) }, () => {}) }
    run()
    document.addEventListener('visibilitychange', run)
    return () => document.removeEventListener('visibilitychange', run)
  }, [])
  if (!found) return null
  return <div className="toast" role="status">{found === 'ready' ? 'A new version is ready.' : 'This update needs a new installation.'}
    <button className="text" onClick={() => { if (found === 'ready') void flush().then(applyUpdate); else { window.open(APK, '_blank'); setFound(null) } }}>{found === 'ready' ? 'Restart now' : 'Download'}</button><button className="text" onClick={() => setFound(null)}>Later</button></div>
}
