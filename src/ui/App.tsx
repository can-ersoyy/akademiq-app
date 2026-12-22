import { lazy, Suspense, useEffect, useState } from 'react'
import { App as Native } from '@capacitor/app'
import { Capacitor } from '@capacitor/core'
import { backend, type User } from '../lib/backend'
import { countTime } from '../lib/clock'
import * as db from '../lib/db'
import { startSync, syncSoon } from '../lib/sync'
import { go as writeOn } from '../lib/writer'
import { flush } from '../pen/ink'
import { Account } from './Account'
import { Analytics } from './Analytics'
import { ExamPage, ExamStart } from './Exam'
import { Course } from './Course'
import { Admin } from './Admin'
import { Home } from './Home'
import { BookCourse, PaperCourse, TopicCourse } from './Create'
import { NewCourse } from './NewCourse'
import { Settings } from './Settings'
import { SplitEditor } from './SplitEditor'
import { Study } from './Study'
import { TopicPage } from './Topics'
import { Viewer } from './Viewer'
import { notNow, updateNow, useVersion } from '../lib/version'
import { go, useRoute } from './hooks'

const Lab = lazy(() => import('./Lab').then(m => ({ default: m.Lab })))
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
  const studying = a === 'c' ? id : ''
  // Keeps the number of AI requests true when another device used some, or a new day began.
  useEffect(() => {
    if (!user) return
    let last = 0
    const ask = () => { if (document.visibilityState === 'visible' && navigator.onLine && Date.now() - last > 5 * 60_000) { last = Date.now(); void backend.limits().catch(() => { last = 0 }) } }
    ask(); document.addEventListener('visibilitychange', ask); addEventListener('online', ask)
    return () => { document.removeEventListener('visibilitychange', ask); removeEventListener('online', ask) }
  }, [user?.id])
  useEffect(() => (studying ? countTime(studying) : undefined), [studying, user?.id])
  let page = <Home key={key} user={user} onAccount={() => setDialog('account')} />
  if (a === 'analytics') page = <Analytics key={key} user={user} only={id || null} onAccount={() => setDialog('account')} />
  if (a === 'settings') page = <Settings key={key} user={user} onAccount={() => setDialog('account')} onSignOut={signOut} />
  if (a === 'new') { const New = id === 'topic' ? TopicCourse : id === 'book' ? BookCourse : id === 'papers' ? PaperCourse : NewCourse; page = <New key={key + id} onAccount={() => setDialog('account')} /> }
  if (a === 'lab') page = <Suspense fallback={null}><Lab /></Suspense>
  if (a === 'admin') page = <Admin />
  if (a === 'c' && id) {
    if (b === 'p') page = <Study key={key + id} courseId={id} fileId={c} markerId={d} onAccount={() => setDialog('account')} />
    else if (b === 'chapters') page = <BookCourse key={key + id} courseId={id} onAccount={() => setDialog('account')} />
    else if (b === 'x' && c) page = <ExamStart key={key + c} courseId={id} fileId={c} />
    else if (b === 'a' && c) page = <ExamPage key={key + c} courseId={id} attemptId={c} markerId={d} onAccount={() => setDialog('account')} />
    else if (b === 't') page = <TopicPage key={key + c} courseId={id} topicId={c} />
    else if (b === 'f') page = <Viewer key={key + c} courseId={id} fileId={c} />
    else if (b === 'split') page = <SplitEditor key={key + c} courseId={id} fileId={c} />
    else page = <Course key={key + id} courseId={id} tab={b ?? ''} />
  }
  return <>{page}{(dialog || a === 'invite') && <Account invite={a === 'invite' ? id : undefined} onUser={signedIn} onClose={() => { setDialog(null); if (a === 'invite') go('/', true) }} />}<Update /></>
}

function Update() {
  const v = useVersion()
  if (!v.found || v.later) return null
  return <div className="toast" role="status">A new version is ready.
    <button className="text" onClick={() => void updateNow()}>Update now</button><button className="text" onClick={notNow}>Later</button></div>
}
