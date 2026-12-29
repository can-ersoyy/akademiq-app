import { useState, useSyncExternalStore } from 'react'
import { backend } from '../lib/backend'
import { AI_ERRORS } from '../lib/check'
import { OLLAMA, ollamaModels, ollamaUrl } from '../lib/ollama'
import { modelsOf, onOwn, own, PASTE, PROVIDERS, setOwn, type Job, type Own, type Provider } from '../lib/own'
import { ChatbotSwitch } from './PasteAsk'
import { Button, Notice, Row, Stack } from './kit'

export const useOwn = (): Own => useSyncExternalStore(onOwn, own)
const JOBS: Record<Job, [string, string]> = { writes: ['Writing courses', 'Topics, typeset problems, practice and translations'], checks: ['Questions and checks', 'aka, hints, terms, solutions and checking your handwriting'] }
const said = (e: unknown) => AI_ERRORS[(e as Error).message === 'busy' ? '' : (e as Error).message] ?? 'The provider did not answer. Check your connection and try again.'
/** Without a system of its own, a phone or tablet has no Ollama, and Safari does not let a website reach it. */
const cannot = () => /iPhone|iPad|Android/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1)
const safari = () => /^((?!chrome|chromium|android|crios|fxios).)*safari/i.test(navigator.userAgent)

function Key({ id }: { id: Provider }) {
  const o = useOwn(), have = o.keys[id], p = PROVIDERS[id], [text, setText] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const save = async () => {
    setBusy(true); setError('')
    try { const key = text.trim(), models = await backend.ownModels(id, key); setOwn(o => ({ ...o, keys: { ...o.keys, [id]: { key, models } } })); setText('') } catch (e) { setError(said(e)) }
    setBusy(false)
  }
  return <details className="own-key"><summary>{p.name}{have && <span className="good">{have.models.length} models</span>}</summary>
    {have ? <Row><span>Key ending in {have.key.slice(-4)}</span><Button onClick={() => setOwn(o => { const { [id]: _, ...keys } = o.keys; return { ...o, keys } })}>Remove</Button></Row>
      : <Stack as="form" onSubmit={e => { e.preventDefault(); void save() }}><label>API key<input type="password" autoComplete="off" spellCheck={false} required minLength={10} value={text} onChange={e => setText(e.target.value)} /></label>
        <Row><Button variant="primary" disabled={busy || text.trim().length < 10}>{busy ? 'Checking the key' : 'Save key'}</Button><a href={p.url} target="_blank" rel="noopener noreferrer">Get one at {p.where}</a></Row></Stack>}
    {error && <p className="bad" role="alert">{error}</p>}</details>
}

function Ollama() {
  const o = useOwn(), have = o.ollama, [url, setUrl] = useState(have?.url ?? OLLAMA), [busy, setBusy] = useState(false), [error, setError] = useState('')
  const connect = async () => {
    const at = ollamaUrl(url)
    if (!at) { setError('Use the address of this computer, like http://localhost:11434, or an https address that ends in .ts.net.'); return }
    setBusy(true); setError('')
    try { const models = await ollamaModels(at); if (!models.length) setError('Ollama runs, but has no models yet. Get one first, for example with: ollama pull gemma3'); else setOwn(o => ({ ...o, ollama: { url: at, ctx: o.ollama?.ctx ?? 16_384, models } })); setUrl(at) } catch { setError('Ollama does not answer. Follow the steps below, and allow akademiq.app to reach your local network if the browser asks.') }
    setBusy(false)
  }
  const site = location.origin
  return <details className="own-key"><summary>Ollama on your computer{have && <span className="good">{have.models.length} {have.models.length === 1 ? 'model' : 'models'}</span>}</summary><Stack>
    <p>Runs open models on your own computer. Nothing is sent to an AI provider, and there are no limits. Small models make more mistakes and write less.</p>
    {cannot() ? <Notice as="p">Ollama does not run on this device. You can use the one on your computer through a private Tailscale address (https, ending in .ts.net).</Notice> : safari() && <Notice as="p">Safari does not let websites reach Ollama. Open akademiq in Chrome, Edge or Firefox for this.</Notice>}
    <Stack as="form" onSubmit={e => { e.preventDefault(); void connect() }}><label>Address<input value={url} inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} onChange={e => setUrl(e.target.value)} /></label>
      <Row><button className={have ? '' : 'main'} disabled={busy}>{busy ? 'Connecting' : have ? 'Look for models again' : 'Connect'}</button>{have && <Button type="button" onClick={() => setOwn(({ ollama: _, ...o }) => o)}>Remove</Button>}</Row></Stack>
    {error && <p className="bad" role="alert">{error}</p>}
    {have && <><ul className="plain">{have.models.map(m => <li key={m.id}>{m.name}<span className="fine">{m.sees ? ' Sees pictures' : ' Text only: cannot check handwriting or typeset sheets'}</span></li>)}</ul>
      <label>How much it reads at once<select value={have.ctx} onChange={e => setOwn(o => ({ ...o, ollama: { ...o.ollama!, ctx: Number(e.target.value) } }))}>{[[8192, 'Little, for 8 GB of memory'], [16_384, 'Normal'], [32_768, 'Much, for 24 GB or more'], [65_536, 'Very much']].map(([n, name]) => <option key={n} value={n}>{name}</option>)}</select><small>More needs more memory and is slower. Too little leaves out part of the slides.</small></label></>}
    {!have && <><h3>Once, before you connect</h3><ol className="steps"><li>Install Ollama from <a href="https://ollama.com/download" target="_blank" rel="noopener noreferrer">ollama.com</a> and get a model. For handwriting it has to see pictures.</li><li>Allow this website, then quit Ollama and start it again:
      <dl><dt>Mac</dt><dd><code>launchctl setenv OLLAMA_ORIGINS "{site}"</code></dd><dt>Windows</dt><dd><code>setx OLLAMA_ORIGINS "{site}"</code></dd><dt>Linux</dt><dd><code>OLLAMA_ORIGINS="{site}" ollama serve</code></dd></dl></li><li>Connect, and allow access to your local network if the browser asks.</li></ol></>}
  </Stack></details>
}

/** Own keys and models, and what they are used for. */
export function OwnAi() {
  const o = useOwn(), models = modelsOf(o), cloud = backend.signedIn()
  const group = (id: string) => (id.startsWith('ollama:') ? 'Ollama' : PROVIDERS[id.slice(0, id.indexOf(':')) as Provider].name), groups = [...new Set(models.map(m => group(m.id)))]
  return <Stack><p>Use your own account with an AI provider, or models on your own computer, instead of the free ones. A chatbot in another app works too, by copy and paste. Then akademiq’s daily limits do not apply.</p>
    {cloud ? (Object.keys(PROVIDERS) as Provider[]).map(id => <Key key={id} id={id} />) : <p>Sign in to add API keys.</p>}
    <Ollama />
    <fieldset className="own-use"><legend>Which AI does what</legend>{(Object.keys(JOBS) as Job[]).map(j => { const m = models.find(m => m.id === o.use[j]); return <label key={j}>{JOBS[j][0]}<select value={o.use[j] ?? ''} onChange={e => setOwn(o => ({ ...o, use: { ...o.use, [j]: e.target.value || undefined } }))}>
      <option value="">Free models of akademiq</option><option value={PASTE}>My own chatbot (copy and paste)</option>{groups.map(g => <optgroup key={g} label={g}>{models.filter(m => group(m.id) === g).map(m => <option key={m.id} value={m.id}>{m.name}{m.sees === false ? ' (text only)' : ''}</option>)}</optgroup>)}</select>
      <small>{JOBS[j][1]}{m?.sees === false && '. This model cannot see pictures, so handwriting and scanned sheets will not work'}.</small></label> })}
      {o.use.writes === PASTE && <p className="fine">Everything that writes a course then opens a window with a prompt. Each topic and each sheet is one round or a few. Closing the window pauses it.</p>}
      {Object.keys(o.keys).length > 0 && <p className="fine">Your provider bills you for what you use. A whole course can take more than 100 requests, many with pictures of your slides.</p>}
      <p className="fine">Videos are always watched by Gemini: with your key if it does the writing, otherwise with the free one.</p></fieldset>
    <div><ChatbotSwitch>Explain and fix passages with my own chatbot, by copy and paste</ChatbotSwitch><p className="fine">Only these, whatever is chosen above. Remembered on this device.</p></div>
    <p className="fine">Keys are kept only on this device, not in your account or backup, and are removed when you sign out. A key goes through akademiq’s server together with each request and is not stored or logged there. If you use several devices, add it on each.</p>
  </Stack>
}
