import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { canRun, choose, choiceOf, chooseTask, localState, MODELS, onLocal, TASKS, TASK_NAMES, turnOff, turnOn, type Choice, type Size } from '../lib/local'
import { best, labState } from '../lib/lab'
import { SPEECH, speechState, onSpeech, turnOnSpeech, turnOffSpeech, chooseSpeech, speechChoice, speechReady } from '../lib/speech'
import { backend, type User } from '../lib/backend'
import { setTools, useTools } from '../pen/tools'
import { builtAt, checkNow, updateNow, useVersion } from '../lib/version'
import { makeBackup, restoreBackup, backupName, type Backup as BackupFile } from '../lib/backup'
import { install, useInstall } from '../lib/install'
import { Looks } from './Theme'
import { MoodleExtension } from './MoodleExtension'
import { OwnAi } from './OwnAi'
import { HomeButton } from './Main'
import { go, useSync } from './hooks'
import { syncNow } from '../lib/sync'
import { Button, Check, Radio, Row, Stack } from './kit'
import { useFolio } from './folio/look'
import { Margin, OutlineButton } from './folio/Outline'

export function PenSettings() {
  const t = useTools()
  const [now, setNow] = useState(0)
  const [max, setMax] = useState(0)
  const pad = useRef<HTMLDivElement>(null)
  const read = (e: React.PointerEvent) => { if (e.pressure > 0 && e.buttons) { setNow(e.pressure); setMax(m => Math.max(m, e.pressure)) } }
  return <div className="pen-settings">
    <Check checked={t.pressErase} onChange={e => setTools({ pressErase: e.target.checked })}>Press harder to erase, lift to write again</Check>
    {t.pressErase && <>
      <label>How hard to press<input type="range" min={0.35} max={0.98} step={0.01} value={t.pressLevel} onChange={e => setTools({ pressLevel: Number(e.target.value) })} /><span className="ends"><span>Light</span><span>Hard</span></span></label>
      <div ref={pad} className={'press-pad' + (now >= t.pressLevel ? ' over' : '')} onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); setMax(0); read(e) }} onPointerMove={read} onPointerUp={() => setNow(0)} onPointerCancel={() => setNow(0)}>
        <i style={{ width: `${now * 100}%` }} /><b style={{ left: `${t.pressLevel * 100}%` }} />
        <span>{now >= t.pressLevel ? 'Erasing' : max ? `Hardest press so far: ${Math.round(max * 100)} %` : 'Try it here: write normally, then press hard'}</span>
      </div>
    </>}
    <Check checked={t.eraseWhole} onChange={e => setTools({ eraseWhole: e.target.checked })}>Erase whole strokes at once</Check>
    <Check checked={t.eraseMarker} onChange={e => setTools({ eraseMarker: e.target.checked })}>Erase only the highlighter</Check>
    <h3>Hand and touch</h3>
    <label>I write with my<select value={t.hand} onChange={e => setTools({ hand: e.target.value as 'right' })}><option value="right">Right hand</option><option value="left">Left hand</option></select></label>
    <Check checked={t.strictPalm} onChange={e => setTools({ strictPalm: e.target.checked })}><span>Strict palm rejection<br /><small>With a pen, one finger does nothing and two fingers move the page.</small></span></Check>
    <Check checked={t.tapUndo} onChange={e => setTools({ tapUndo: e.target.checked })}>Tap with two fingers to undo, with three to redo</Check>
    <Check checked={t.finger} onChange={e => setTools({ finger: e.target.checked })}>Write with a finger when no pen is used</Check>
    <h3>Tidy up</h3>
    <Check checked={t.holdShape} onChange={e => setTools({ holdShape: e.target.checked })}>Hold the pen still at the end to get a clean line or shape</Check>
    <Check checked={t.autoLine} onChange={e => setTools({ autoLine: e.target.checked })}>Straighten long lines by themselves</Check>
    <label>Paper<select value={t.paper} onChange={e => setTools({ paper: e.target.value as 'grid' })}><option value="grid">Squared</option><option value="lines">Lined</option><option value="dots">Dotted</option><option value="blank">Blank</option></select></label>
  </div>
}

export function Settings({ user, onAccount, onSignOut }: { user: User | null; onAccount: () => void; onSignOut: () => void }) {
  const s = useSync(), folio = useFolio()
  return <main className="course">
    <header className="bar"><HomeButton />{folio && <><span className="grow" /><OutlineButton /></>}</header>
    <div className="course-in settings">
      <h1>Settings</h1>
      <section><h2>Account</h2>
        {user ? <><p>Signed in as {user.email}. Only you can open your courses.</p>
          <Room />
          <Backup />
          {s.state === 'error' && <p className="bad">{s.note}</p>}
          <Row><Button onClick={() => void syncNow()}>{s.state === 'busy' ? s.note : 'Sync now'}</Button>{s.state === 'off' && <Button onClick={onAccount}>Sign in again</Button>}<Button onClick={onSignOut}>Sign out</Button></Row>
          <Danger user={user} onGone={onSignOut} />
          <p><small>Your courses stay stored on this device after you sign out and open again when you sign back in.</small></p></>
          : <><p>Your courses are only on this device.</p><Button variant="primary" onClick={onAccount}>Sign in or create account</Button></>}
      </section>
      {user?.owner && <section><h2>Admin</h2><p>Choose the AI models, set limits and see usage.</p><Row><Button onClick={() => go('/admin')}>Open admin panel</Button></Row></section>}
      {user?.owner && <Invites />}
      <section><h2>Look</h2><Looks /></section>
      <section><h2>Pen</h2><PenSettings /></section>
      <section><h2>Version</h2><Version /><p><a href="#/welcome">What akademiq can do</a></p></section>
      <section><h2>Web app</h2><InstallWeb /></section>
      <section><h2>Chrome extension</h2><MoodleExtension /></section>
      <section><h2>Your own AI</h2><OwnAi /></section>
      <section><h2>AI on this device (experiment)</h2><OnDevice /></section>
      <section><h2>Speech on this device (experiment)</h2><SpeechOn /></section>
      <section><h2>Free AI of akademiq</h2><p>Free models from Google Gemini, with OpenRouter as a backup, unless you chose your own AI above. For a check, the problem, its official solution and the pages you wrote on are sent. To write a course, the lecture, exercise and exam pages are sent. On free plans, providers may use what they receive to improve their products, so leave out names and student numbers.</p></section>
    </div>
    {folio && <Margin />}
  </main>
}

function OnDevice() {
  const s = useSyncExternalStore(onLocal, localState), [can, setCan] = useState<boolean | null>(null), [pick, setPick] = useState<Size>('bonsai')
  useEffect(() => { canRun().then(setCan, () => setCan(false)) }, [])
  const bestK = best(labState().runs, s.size)
  if (can === null) return null
  if (!can && !s.size) return <p>This browser cannot run an AI by itself. It works in current versions of Chrome and Edge on most newer devices.</p>
  return <Stack>
    <p>A small AI that runs on this device can explain terms, draw them, give hints and write solutions. It works offline, uses none of your AI requests and sends the text to no AI provider. It knows much less than the cloud AI and cannot see images, so checking your handwriting, exams and writing courses always use the cloud.</p>
    {s.state === 'loading' && !s.size ? <><progress max={1} value={s.progress} aria-label="Progress" /><p role="status">{s.of ? `${s.got} of ${s.of} MB` : s.progress > 0 ? `Downloaded. Starting and trying it out: ${Math.round(s.progress * 100)} %` : 'Getting ready'}. Keep this page open. If it is interrupted, finished parts are kept. If the browser closes, the model is too large for this device.</p><Row><Button onClick={() => void turnOff()}>Cancel</Button></Row></>
      : s.size ? <><p className="good">On: {MODELS[s.size].name}, {MODELS[s.size].id}.</p>
        <fieldset className="choice"><legend>For terms, drawings, hints and solutions</legend>{([['ask', 'Ask me each time'], ['cloud', 'Always the cloud'], ['device', 'Always this device']] as [Choice, string][]).map(([k, name]) => <Radio key={k} name="choice" checked={s.choice === k} onChange={() => choose(k)}>{name}</Radio>)}<p className="fine">Offline, this device always answers.</p></fieldset>
        <fieldset className="choice"><legend>For each task on its own</legend>{TASKS.map(t => <div key={t} className="task-choice"><span>{TASK_NAMES[t]}</span><select aria-label={`Who does: ${TASK_NAMES[t]}`} value={choiceOf(t)} onChange={e => chooseTask(t, e.target.value as Choice)}><option value="">As above</option><option value="cloud">Always the cloud</option><option value="device">Always this device</option><option value="ask">Ask me each time</option></select></div>)}</fieldset>
        <Row><Button onClick={() => void turnOff()}>Turn off and delete the download</Button></Row></>
      : <>{(Object.keys(MODELS) as Size[]).map(k => <Radio key={k} name="local" checked={pick === k} onChange={() => setPick(k)}><span><b>{MODELS[k].name}</b>, downloads about {MODELS[k].gb} GB once. {MODELS[k].about}</span></Radio>)}
        <Row><Button onClick={() => void turnOn(pick)}>Download and turn on</Button></Row><p><small>Use Wi-Fi. The model comes from Hugging Face.</small></p></>}
    {s.note && <p className="bad" role="alert">{s.note}</p>}
    {bestK && <p className="fine">The drawing test drew best with {MODELS[bestK].name} on this device.</p>}
    <p>Can this device also draw plots and diagrams? <a href="#/lab">Open the drawing test</a></p>
  </Stack>
}

/** The tiny speech recognition on this device, like the AI above. */
function SpeechOn() {
  const s = useSyncExternalStore(onSpeech, speechState)
  const on = s.state !== 'off'
  return <Stack>
    <p>A tiny Whisper that writes down what you say to aka and in your voice notes, here on this device. It works offline and what you say never goes to any provider. It is small, so it mishears now and then. Without it, the browser listens, which is better but needs the internet.</p>
    {s.state === 'loading' && !s.size ? <><progress max={1} value={s.progress} aria-label="Progress" /><p role="status">{s.of ? `${s.got} of ${s.of} MB` : 'Getting the model'}. Keep this page open.</p></>
      : s.size ? <><p className="good">On: {SPEECH.tiny.name}. {speechChoice() === 'device' ? 'aka hears through it.' : 'The browser listens at the moment.'}</p>
        <fieldset className="choice"><legend>Where aka hears the voice</legend>{([['browser', 'The browser, without a download'], ['device', 'This device, offline']] as ['browser' | 'device', string][]).map(([k, name]) => <Radio key={k} name="speech" checked={speechChoice() === k} onChange={() => { chooseSpeech(k); if (k === 'device' && !speechReady()) void turnOnSpeech() }}>{name}</Radio>)}</fieldset>
        <Row><Button onClick={() => turnOffSpeech('The model is deleted.')}>Turn off and delete the download</Button></Row></>
      : <Row><Button onClick={() => void turnOnSpeech()}>Download and turn on ({SPEECH.tiny.mb} MB)</Button></Row>}
    {s.note && <p className="bad" role="alert">{s.note}</p>}
  </Stack>
}

/** Everything on this device for this account, in one file, and its way back in. */
function Backup() {
  const [note, setNote] = useState(''), [busy, setBusy] = useState('')
  const save = async () => {
    setBusy('save'); setNote('')
    try {
      const b = await makeBackup(), a = document.createElement('a')
      a.href = URL.createObjectURL(new Blob([JSON.stringify(b)], { type: 'application/json' }))
      a.download = backupName(Date.parse(b.made)); a.click()
      setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
      setNote(`${b.rows.length} records and ${b.files.length} files, including your handwriting and chats. Keep the file safe.`)
    } catch (e) { setNote('The backup could not be made: ' + (e as Error).message) }
    setBusy('')
  }
  const back = async (file: File) => {
    setBusy('restore'); setNote('')
    try { const n = await restoreBackup(JSON.parse(await file.text()) as BackupFile); setNote(`${n} records came back. They sync to your account.`) } catch (e) { setNote('This file is not a backup of akademiq, or it is damaged.') }
    setBusy('')
  }
  return <div className="backup">
    <Row><Button disabled={busy !== ''} onClick={() => void save()}>{busy === 'save' ? 'Gathering' : 'Download backup'}</Button>
      <label className={'text' + (busy === 'restore' ? ' busy' : '')}>{busy === 'restore' ? 'Putting back' : 'Put a backup back'}<input type="file" accept="application/json,.json" hidden onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void back(f) }} /></label></Row>
    {note && <p className="fine" role="status">{note}</p>}
  </div>
}

function Invites() {  const [link, setLink] = useState('')
  const [note, setNote] = useState('')
  return <section><h2>Invite someone</h2><p>Each link creates one account and works for 30 days. In the app, nobody can open another person's courses.</p>
    {link && <input readOnly aria-label="Invite link" value={link} onFocus={e => e.target.select()} />}
    {note && <p className={note === 'Copied.' ? 'good' : 'bad'}>{note}</p>}
    <Row><Button onClick={() => { setNote(''); backend.invite().then(setLink, () => setNote('No link could be created. Check your connection.')) }}>Create invite link</Button>{link && <Button onClick={() => void navigator.clipboard.writeText(link).then(() => setNote('Copied.'))}>Copy link</Button>}</Row></section>
}

function Danger({ user, onGone }: { user: User; onGone: () => void }) {
  const [mode, setMode] = useState<'' | 'password' | 'delete'>('')
  const [old, setOld] = useState(''), [next, setNext] = useState('')
  const [note, setNote] = useState(''), [code, setCode] = useState(''), [busy, setBusy] = useState(false)
  async function run() {
    setBusy(true); setNote('')
    try { if (mode === 'password') { setCode(await backend.changePassword(user.email, old, next)); setMode('') } else { await backend.deleteAccount(user.email, old); onGone() } } catch (e) { setNote((e as Error).message === 'wrong' ? 'This password is wrong.' : (e as Error).message === 'slow' ? 'Too many tries. Wait 15 minutes.' : 'That did not work. Check your connection.') }
    setOld(''); setNext(''); setBusy(false)
  }
  if (code) return <Recovery code={code} onDone={() => setCode('')} />
  if (!mode) return <Row><Button onClick={() => setMode('password')}>Change password</Button><Button variant="danger" onClick={() => setMode('delete')}>Delete account</Button></Row>
  return <Stack as="form" onSubmit={e => { e.preventDefault(); void run() }}>
    {mode === 'delete' && <p>This deletes your account and everything stored for it in the cloud. It cannot be undone.</p>}
    <label>Current password<input type="password" autoComplete="current-password" required value={old} onChange={e => setOld(e.target.value)} /></label>
    {mode === 'password' && <label>New password<input type="password" autoComplete="new-password" minLength={10} required value={next} onChange={e => setNext(e.target.value)} /></label>}
    {note && <p className="bad" role="alert">{note}</p>}
    <Row><button className={mode === 'delete' ? 'danger' : 'main'} disabled={busy}>{busy ? 'One moment' : mode === 'delete' ? 'Delete account' : 'Change password'}</button><Button type="button" onClick={() => setMode('')}>Cancel</Button></Row>
  </Stack>
}

export function Recovery({ code, onDone }: { code: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false)
  return <Stack><p>Keep this recovery code somewhere safe. It is the only way back in if you forget your password, and it is shown only now.</p>
    <p className="code">{code}</p>
    <Row><Button onClick={() => void navigator.clipboard.writeText(code).then(() => setCopied(true))}>{copied ? 'Copied' : 'Copy code'}</Button><Button variant="primary" onClick={onDone}>I saved it</Button></Row></Stack>
}

function Room() {
  const [r, setR] = useState<Awaited<ReturnType<typeof backend.limits>> | null>(null)
  useEffect(() => { backend.limits().then(setR, () => {}) }, [])
  if (!r) return null
  const mb = (n: number) => Math.round(n / 1024 ** 2)
  return <p>{r.used.courses}{r.limit.courses < 1000 ? ` of ${r.limit.courses}` : ''} {(r.limit.courses < 1000 ? r.limit.courses : r.used.courses) === 1 ? 'course' : 'courses'} and {mb(r.used.bytes)} of {mb(r.limit.bytes)} MB in use.</p>
}

export function InstallWeb() {
  const s = useInstall()
  if (s === 'installed') return <p>The web app is installed on this device. It updates from the website.</p>
  return <><p>Opens from your home screen in its own window, works offline and updates from the website.</p>
    {s === 'ready' ? <Row><Button variant="primary" onClick={() => void install()}>Install web app</Button></Row> : <p>In Chrome, open the menu and choose “Install app” or “Add to home screen”.</p>}</>
}

function Version() {
  const v = useVersion()
  const [note, setNote] = useState('')
  const check = async () => { setNote(''); setNote((await checkNow()) ? 'You have the newest version.' : 'Could not check. Are you online?') }
  return <><p>You are using the version from {builtAt.toLocaleString([], { day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' })}.</p>
    {v.found === 'ready' ? <><p className="good">A new version is ready.</p><Row><Button variant="primary" onClick={() => void updateNow()}>Update now</Button></Row></>
      : <Row><Button disabled={v.checking} onClick={() => void check()}>{v.checking ? 'Checking' : 'Check for updates'}</Button>{note && !v.checking && <span role="status">{note}</span>}</Row>}</>
}
