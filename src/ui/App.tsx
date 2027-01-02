import { lazy, Suspense, useEffect, useState } from 'react'
import { backend, type User } from '../lib/backend'
import { countTime } from '../lib/clock'
import * as db from '../lib/db'
import { startSync, syncSoon } from '../lib/sync'
import { go as writeOn } from '../lib/writer'
import { flush } from '../pen/ink'
import { Account } from './Account'
import { BriefingToast } from './BriefingPrompt'
import { CommandPalette } from './CommandPalette'
import { Course } from './Course'
import { Aka } from './Chat'
import { Scratch } from './Scratch'
import { Home } from './Home'
import { Landing, setStarted, started } from './Landing'
import { BookCourse, LinkCourse, TopicCourse } from './Create'
import { LoopAsk } from './LoopAsk'
import { PasteAsk } from './PasteAsk'
import { NewCourse } from './NewCourse'
import { PageRefs } from './PageRefs'
import { StorageNote } from './Saved'
import { Study } from './Study'
import { TopicPage } from './Topics'
import { forgetOwn } from '../lib/own'
import { notNow, updateNow, useVersion } from '../lib/version'
import { go, useRoute } from './hooks'
import { watchPages } from './nav'
import { Button, TooltipHost } from './kit'

import { ExamPage, ExamStart } from './Exam'
import { Learn } from './Learn'
import { Settings } from './Settings'
import { Viewer } from './Viewer'
const Admin = lazy(() => import('./Admin').then(m => ({ default: m.Admin })))
const Analytics = lazy(() => import('./Analytics').then(m => ({ default: m.Analytics })))
const Daily = lazy(() => import('./Daily').then(m => ({ default: m.Daily })))
const FormulaSheet = lazy(() => import('./FormulaSheet').then(m => ({ default: m.FormulaSheet })))
const Inbox = lazy(() => import('./Inbox').then(m => ({ default: m.Inbox })))
const Lab = lazy(() => import('./Lab').then(m => ({ default: m.Lab })))
const QuizPage = lazy(() => import('./Quiz').then(m => ({ default: m.QuizPage })))
const SiteCourse = lazy(() => import('./SiteCourse').then(m => ({ default: m.SiteCourse })))
const Receive = lazy(() => import('./Receive').then(m => ({ default: m.Receive })))
const Search = lazy(() => import('./Search').then(m => ({ default: m.Search })))
const SplitEditor = lazy(() => import('./SplitEditor').then(m => ({ default: m.SplitEditor })))

watchPages()

const LAST = 'akademiq-user'
const remembered = (): User | null => { try { return JSON.parse(localStorage.getItem(LAST) ?? 'null') } catch { return null } }

export function App() {
  // The last account opens straight away, so the app also starts offline.
  const [user, setUser] = useState<User | null>(() => { const u = remembered(); db.openAccount(u?.id ?? 'local'); return u })
  const [dialog, setDialog] = useState<'account' | null>(null)
  const route = useRoute()
  // New visitors first see what this is. Whoever has an account, a course or the installed app goes straight in.
  const [known, setKnown] = useState<boolean | null>(() => (user || started() || matchMedia('(display-mode: standalone)').matches ? true : null))
  useEffect(() => { if (known === null) void Promise.all([db.list('course'), db.list('inbox')]).then(([l, links]) => setKnown(l.some(c => !c.deleted) || links.length > 0), () => setKnown(true)) }, [known])
  const enter = () => { setStarted(); setKnown(true); go('/'); scrollTo(0, 0) }

  useEffect(() => {
    backend.onExpired(() => startSync(null))
    startSync(user && backend.signedIn() ? user.id : null)
    writeOn()
    const wake = () => { if (document.visibilityState === 'visible') syncSoon(300) }
    const online = () => syncSoon(300)
    document.addEventListener('visibilitychange', wake); addEventListener('online', online)
    const every = setInterval(() => { if (document.visibilityState === 'visible') syncSoon(0) }, 60_000)
    void navigator.storage?.persist?.()
    return () => { document.removeEventListener('visibilitychange', wake); removeEventListener('online', online); clearInterval(every) }
  }, [])

  function signedIn(u: User) {
    localStorage.setItem(LAST, JSON.stringify(u))
    setStarted(); setKnown(true)
    db.openAccount(u.id); setUser(u); startSync(u.id); writeOn()
  }
  async function signOut() {
    await flush()
    await backend.signOut()
    forgetOwn()
    localStorage.removeItem(LAST)
    startSync(null); db.openAccount('local'); setUser(null)
    location.hash = '/'
  }

  const [, a, id, b, c, d, topic] = route.split('/').map(s => decodeURIComponent(s))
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
  let pageKey = a || 'home'
  if (route === '/' && known === null) page = <></>
  if (a === 'welcome' || (route === '/' && known === false)) { page = <Landing onStart={enter} onSignIn={user ? undefined : () => setDialog('account')} />; pageKey = 'welcome' }
  if (a === 'analytics') page = <Analytics key={key} user={user} only={id || null} onAccount={() => setDialog('account')} />
  if (a === 'daily') page = <Daily key={key} user={user} onAccount={() => setDialog('account')} />
  if (a === 'inbox') page = <Inbox key={key} user={user} onAccount={() => setDialog('account')} />
  if (a === 'settings') page = <Settings key={key} user={user} onAccount={() => setDialog('account')} onSignOut={signOut} />
  if (a === 'new') { const New = id === 'topic' ? TopicCourse : id === 'book' ? BookCourse : id === 'link' || id === 'papers' ? LinkCourse : NewCourse; page = New === LinkCourse ? <LinkCourse key={key + id + (b ?? '')} links={b} onAccount={() => setDialog('account')} /> : <New key={key + id} onAccount={() => setDialog('account')} />; pageKey = `new/${id ?? ''}` }
  if (a === 'new' && id === 'site') page = <SiteCourse key={key + (b ?? '')} address={b} onAccount={() => setDialog('account')} />
  if (a === 'receive') page = <Receive key={key} />
  if (a === 'lab') page = <Lab />
  if (a === 'admin') page = <Admin />
  if (a === 'c' && id) {
    if (b === 'p') { page = <Study key={key + id} courseId={id} fileId={c} markerId={d} topicId={topic} onAccount={() => setDialog('account')} />; pageKey = `c/${id}/p` }
    else if (b === 'chapters') { page = <BookCourse key={key + id} courseId={id} onAccount={() => setDialog('account')} />; pageKey = `c/${id}/chapters` }
    else if (b === 'link') { page = <LinkCourse key={key + id + (c ?? '')} courseId={id} links={c} onAccount={() => setDialog('account')} />; pageKey = `c/${id}/link/${c ?? ''}` }
    else if (b === 'site') { page = <SiteCourse key={key + id + (c ?? '')} courseId={id} address={c} onAccount={() => setDialog('account')} />; pageKey = `c/${id}/site/${c ?? ''}` }
    else if (b === 'x' && c) { page = <ExamStart key={key + c} courseId={id} fileId={c} />; pageKey = `c/${id}/x/${c}` }
    else if (b === 'a' && c) { page = <ExamPage key={key + c} courseId={id} attemptId={c} markerId={d} onAccount={() => setDialog('account')} />; pageKey = `c/${id}/a/${c}` }
    else if (b === 't') { page = <TopicPage key={key + c} courseId={id} topicId={c} />; pageKey = `c/${id}/t/${c}` }
    else if (b === 'f') { page = <Viewer key={key + c} courseId={id} fileId={c} />; pageKey = `c/${id}/f/${c}` }
    else if (b === 'split') { page = <SplitEditor key={key + c} courseId={id} fileId={c} />; pageKey = `c/${id}/split/${c}` }
    else if (b === 'quiz' && c) { page = <QuizPage key={key + c} courseId={id} quizId={c} />; pageKey = `c/${id}/quiz/${c}` }
    else if (b === 'learn' && c) { page = <Learn key={key + c + (d ?? '')} courseId={id} topicId={c} part={d} onAccount={() => setDialog('account')} />; pageKey = `c/${id}/learn/${c}/${d ?? ''}` }
    else if (b === 'search') { page = <Search key={key + id} courseId={id} />; pageKey = `c/${id}/search` }
    else if (b === 'sheet') { page = <FormulaSheet key={key + id} courseId={id} />; pageKey = `c/${id}/sheet` }
    else { page = <Course key={key + id} courseId={id} tab={b ?? ''} />; pageKey = `c/${id}` }
  }
  return <><PageRefs route={route}><div key={key + ':' + pageKey} className="page-enter"><Suspense fallback={null}>{page}</Suspense></div>{studying && <Aka key={key} route={route} />}{studying && <Scratch key={key + ':pad'} route={route} />}</PageRefs>{(dialog || a === 'invite') && <Account invite={a === 'invite' ? id : undefined} onUser={signedIn} onClose={() => { setDialog(null); if (a === 'invite') go('/', true) }} />}<CommandPalette /><BriefingToast /><LoopAsk /><PasteAsk /><Update /><StorageNote /><TooltipHost /></>
}

function Update() {
  const v = useVersion()
  if (!v.found || v.later) return null
  return <div className="toast" role="status">A new version is ready.
    <Button variant="text" onClick={() => void updateNow()}>Update now</Button><Button variant="text" onClick={notNow}>Later</Button></div>
}
