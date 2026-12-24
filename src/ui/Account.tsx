import { useState } from 'react'
import { backend, type User } from '../lib/backend'
import { Recovery } from './Settings'
import { Button, Dialog } from './kit'

const TEXT: Record<string, string> = {
  wrong: 'Email or password is wrong.', taken: 'There is already an account with this email. Sign in instead.', invite: 'This invite is not valid any more. Ask for a new link.',
  recovery: 'Email or recovery code is wrong.', slow: 'Too many tries. Wait 15 minutes and try again.', email: 'This is not a valid email address.',
}

export function Account({ invite, onUser, onClose }: { invite?: string; onUser: (u: User) => void; onClose: () => void }) {
  const [tab, setTab] = useState<'in' | 'up' | 'forgot'>(invite ? 'up' : 'in')
  const [email, setEmail] = useState(''), [pass, setPass] = useState(''), [code, setCode] = useState(invite ?? '')
  const [note, setNote] = useState(''), [busy, setBusy] = useState(false)
  const [fresh, setFresh] = useState('')
  async function send() {
    setBusy(true); setNote('')
    try {
      if (tab === 'in') { onUser(await backend.signIn(email, pass)); onClose() }
      else { const r = tab === 'up' ? await backend.signUp(email, pass, code) : await backend.recover(email, code, pass); onUser(r.user); setFresh(r.recovery) }
    } catch (e) { setNote(TEXT[(e as Error).message] ?? 'No connection to the server. Try again in a moment.') }
    setBusy(false)
  }
  const swap = (t: typeof tab) => { setTab(t); setNote(''); setCode(t === 'up' ? invite ?? '' : '') }
  if (fresh) return <Dialog title="Your recovery code" onClose={() => {}}><Recovery code={fresh} onDone={onClose} /></Dialog>
  const title = tab === 'in' ? 'Sign in' : tab === 'up' ? 'Create account' : 'Reset password'
  return <Dialog title={title} onClose={onClose}>
    <form onSubmit={e => { e.preventDefault(); void send() }}>
      <label>Email<input type="email" autoComplete="username" required value={email} onChange={e => setEmail(e.target.value)} /></label>
      {tab !== 'in' && !(tab === 'up' && invite) && <label>{tab === 'up' ? 'Invite code' : 'Recovery code'}<input autoComplete="off" required value={code} onChange={e => setCode(e.target.value)} /></label>}
      <label>{tab === 'forgot' ? 'New password' : 'Password'}<input type="password" autoComplete={tab === 'in' ? 'current-password' : 'new-password'} minLength={tab === 'in' ? undefined : 10} required value={pass} onChange={e => setPass(e.target.value)} />{tab !== 'in' && <small>At least 10 characters.</small>}</label>
      {note && <p className="bad" role="alert">{note}</p>}
      <Button variant="primary" disabled={busy}>{busy ? 'One moment' : title}</Button>
    </form>
    <p className="switch">{tab === 'in' ? <><Button variant="text" onClick={() => swap('up')}>I have an invite</Button><Button variant="text" onClick={() => swap('forgot')}>Forgot password</Button></> : <Button variant="text" onClick={() => swap('in')}>I have an account</Button>}</p>
  </Dialog>
}
