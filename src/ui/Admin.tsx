import { useCallback, useEffect, useState } from 'react'
import { backend } from '../lib/backend'
import { HomeButton } from './Main'
import { Icon } from './bits'
import { go } from './hooks'

interface AiSettings { check: string[]; write: string[]; checksPerDay: number; writesPerDay: number; storageMb: number; courses: number; routes?: Record<string, string[]>; thinking?: Record<string, string>; gemini?: Record<string, number> }
interface UserRow { id: string; email: string; owner: number; created: number; blocked: number; checks_limit: number | null; writes_limit: number | null; storage_mb: number | null; courses_limit: number | null; seen: number | null; bytes: number; courses: number; checks_today: number; writes_today: number; month: number }
interface Data { settings: AiSettings; users: UserRow[]; models: { model: string; ok: number; failed: number; ok_day: number; failed_day: number; tin: number; tout: number; ms: number | null }[]; errors: { at: number; model: string; mode: string; note: string }[]; rest: { model: string; until: number; note: string }[]; bytes: number; keys: { gemini: boolean; openrouter: boolean; workersai?: boolean }; providers?: { openrouter: { used: number; limit: number; remaining: number } | null; gemini: { model: string; used: number; cap?: number; exact?: boolean }[] } }

const mb = (n: number) => (n >= 1024 ** 3 ? `${(n / 1024 ** 3).toFixed(1)} GB` : `${Math.round(n / 1024 ** 2)} MB`)
const short = (m: string) => m.slice(m.indexOf(':') + 1)
const PROVIDERS = { gemini: 'Google Gemini', openrouter: 'OpenRouter', workersai: 'Cloudflare Workers AI' }
/** Tasks that can have models of their own. `list` is the one they use without. */
const TASKS: { id: string; name: string; list: 'check' | 'write' }[] = [
  { id: 'check', name: 'Checking handwriting and mock exams', list: 'check' }, { id: 'hint', name: 'Hints', list: 'check' }, { id: 'solve', name: 'Solutions', list: 'check' }, { id: 'chat', name: 'aka, the chat', list: 'check' }, { id: 'explain', name: 'Explaining terms', list: 'check' }, { id: 'draw', name: 'Drawing terms', list: 'check' }, { id: 'rework', name: 'Fixing selected passages', list: 'check' },
  { id: 'lesson', name: 'Topics', list: 'write' }, { id: 'typeset', name: 'Problems as clean text', list: 'write' }, { id: 'practice', name: 'Practice problems', list: 'write' }, { id: 'quiz', name: 'Quizzes', list: 'write' }, { id: 'notebook', name: 'Notebooks', list: 'write' }, { id: 'fingerprint', name: 'Exam forensics', list: 'write' }, { id: 'plan', name: 'Table of contents from files', list: 'write' }, { id: 'outline', name: 'Table of contents from a topic or papers', list: 'write' }, { id: 'extras', name: 'Tips and visuals', list: 'write' }, { id: 'translate', name: 'Translating', list: 'write' }, { id: 'sort', name: 'Sorting files', list: 'write' }, { id: 'split', name: 'Finding problems on sheets', list: 'write' },
]
const without = <T,>(o: Record<string, T> | undefined, k: string) => { const { [k]: _, ...rest } = o ?? {}; return rest }
const time = (t: number) => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

export function Admin() {
  const [d, setD] = useState<Data | null>(null)
  const [error, setError] = useState('')
  const [offer, setOffer] = useState<{ id: string; name: string }[]>([])
  const [router, setRouter] = useState<{ used?: number; limit?: number; remaining?: number } | null>(null)
  const [draft, setDraft] = useState<AiSettings | null>(null)
  const [saved, setSaved] = useState('')
  const load = useCallback(() => backend.admin().then((x: Data) => { setD(x); setDraft(s => s ?? x.settings) }, e => setError(e.message === 'owner' ? 'Only the owner can open this page.' : 'The server could not be reached.')), [])
  useEffect(() => { void load(); backend.adminModels().then(m => { setOffer(m.models); setRouter(m.openrouterToday) }, () => {}) }, [load])
  const save = async () => { try { await backend.adminSet('settings', { ...draft!, routes: draft!.routes ?? {}, thinking: draft!.thinking ?? {} }); setSaved('Saved.'); void load() } catch { setSaved('Not saved. Check the numbers and try again.') } }
  const set = (x: Partial<AiSettings>) => { setDraft({ ...draft!, ...x }); setSaved('') }
  const broken = (d?.rest ?? []).filter(r => r.note.startsWith('setup: '))
  return <main className="course">
    <header className="bar"><HomeButton /><button className="icon" aria-label="Back to settings" onClick={() => go('/settings')}><Icon name="back" /></button><span className="grow" /><button onClick={() => void load()}>Refresh</button></header>
    <div className="course-in admin"><h1>Admin</h1>
      {error && <p className="bad">{error}</p>}
      {d && draft && <>
        <section><h2>AI models</h2><p>The first model that answers is used. If one fails or reaches its limit, the next one takes over.</p>
          {broken.length > 0 && <div className="note error" role="alert"><div><b>{broken.length === 1 ? 'One model cannot be used' : `${broken.length} models cannot be used`}</b><p>The key is wrong, or the model is no longer offered. Courses wait and do not count this as a failure. Correct it, then press Test next to the model.</p><ul className="errors">{broken.map(r => <li key={r.model}><b>{short(r.model)}</b><br />{r.note.slice(7)}</li>)}</ul></div></div>}
          {(!d.keys.gemini || !d.keys.openrouter) && <p className="note">{!d.keys.gemini && 'No Gemini key is set. '}{!d.keys.openrouter && 'No OpenRouter key is set. '}Add keys as secrets in Cloudflare.</p>}
          {!d.keys.workersai && [draft.check, draft.write, ...Object.values(draft.routes ?? {})].flat().some(m => m.startsWith('workersai:')) && <p className="note">Workers AI is not connected to this server, so its models are skipped.</p>}
          <div className="two"><Models title="Checking work and solutions" list={draft.check} offer={offer} data={d} onChange={check => set({ check })} /><Models title="Writing courses" list={draft.write} offer={offer} data={d} onChange={write => set({ write })} /></div>
          {router?.limit !== undefined && <p className="fine">OpenRouter free requests today: {router.used ?? 0} of {router.limit}. Gemini does not report what is left, so a model shows its limit once it is reached.</p>}
          <details><summary>Own models for single tasks{Object.keys(draft.routes ?? {}).length + Object.keys(draft.thinking ?? {}).length ? ' (in use)' : ''}</summary><p>Optional. A task without its own models uses the list above. More thinking can make Gemini more careful, and slower.</p>
            {TASKS.map(t => { const own = draft.routes?.[t.id]; return <section key={t.id}><h3>{t.name}</h3><div className="limits">
              <label>Models<select value={own ? 'own' : ''} onChange={e => set({ routes: e.target.value ? { ...draft.routes, [t.id]: [...draft[t.list]] } : without(draft.routes, t.id) })}><option value="">{t.list === 'check' ? 'As in “Checking work and solutions”' : 'As in “Writing courses”'}</option><option value="own">Its own list</option></select></label>
              <label>Thinking of Gemini<select value={draft.thinking?.[t.id] ?? ''} onChange={e => set({ thinking: e.target.value ? { ...draft.thinking, [t.id]: e.target.value } : without(draft.thinking, t.id) })}><option value="">Standard of the model</option><option value="minimal">Minimal</option><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select></label></div>
              {own && <Models title={`Models for “${t.name}”`} list={own} offer={offer} data={d} onChange={l => set({ routes: { ...draft.routes, [t.id]: l } })} />}</section> })}
          </details>
        </section>
        <section><h2>What the keys have left</h2>
          {d.providers?.openrouter ? <p>OpenRouter free models today: {d.providers.openrouter.used} of {d.providers.openrouter.limit} — <b>{d.providers.openrouter.remaining} left</b>. Exact, asked from OpenRouter.</p>
            : <p className="fine">{d.keys.openrouter ? 'OpenRouter did not answer with its numbers right now.' : 'No OpenRouter key is set.'}</p>}
          <p className="fine">Gemini says nothing about what is left. Counted here: what this server's Gemini key was asked today, in the days of the west coast of America, where the daily limits of Gemini turn over. The caps are yours to copy from AI Studio; they hold the count, they are no promise.</p>
          {(() => {
            const names = [...new Set([...(d.providers?.gemini ?? []).map(g => g.model), ...Object.keys(draft.gemini ?? {})])].sort()
            const used = (m: string) => d.providers?.gemini.find(g => g.model === m)?.used ?? 0
            return names.length ? <div className="limits">{names.map(m => { const g = d.providers?.gemini.find(x => x.model === m), used = g?.used ?? 0; return <label key={m}>{short(m)}{used ? `, ${used} today` : ''}<input type="number" min="0" placeholder={g?.exact && g.cap ? `Learned by itself: ${g.cap}` : 'Cap from AI Studio'} value={draft.gemini?.[m] ?? ''} onChange={e => { const v = e.target.value, next = { ...draft.gemini }; if (v === '') delete next[m]; else next[m] = Number(v); set({ gemini: next }) }} /></label> })}</div> : <p className="fine">No Gemini model has been asked today.</p>
          })()}
          {draft.gemini && Object.keys(draft.gemini).length > 0 && <div className="row"><button className="main" onClick={() => void save()}>Save the caps</button></div>}
        </section>
        <section><h2>Limits per user</h2><p>They apply to everyone except you. You can set other limits for single users below.</p><div className="limits">
          <label>Courses<input type="number" min="0" value={draft.courses} onChange={e => set({ courses: Number(e.target.value) })} /></label>
          <label>Storage in MB, all courses together<input type="number" min="0" max="9000" value={draft.storageMb} onChange={e => set({ storageMb: Number(e.target.value) })} /></label>
          <label>Checks per day<input type="number" min="0" value={draft.checksPerDay} onChange={e => set({ checksPerDay: Number(e.target.value) })} /></label>
          <label>Course-writing requests per day<small>A whole course needs about 35 to 80.</small><input type="number" min="0" value={draft.writesPerDay} onChange={e => set({ writesPerDay: Number(e.target.value) })} /></label></div>
          <div className="row"><button className="main" onClick={() => void save()}>Save models and limits</button>{saved && <span className={saved === 'Saved.' ? 'good' : 'bad'} role="status">{saved}</span>}</div>
        </section>
        <section><h2>Users</h2><p>{mb(d.bytes)} of 9 GB storage used by everyone.</p>
          <div className="scroll"><table><thead><tr><th>Account</th><th>Courses</th><th>Storage</th><th>Checks today</th><th>Writing today</th><th>AI, 30 days</th><th>Last seen</th><th></th></tr></thead><tbody>{d.users.map(u => <User key={u.id} u={u} s={d.settings} onSaved={load} />)}</tbody></table></div></section>
        <section><h2>Model results, last 30 days</h2>{d.models.length ? <div className="scroll"><table><thead><tr><th>Model</th><th>Answered</th><th>Failed</th><th>Last 24 hours</th><th>Average time</th><th>Tokens in, out</th></tr></thead><tbody>{d.models.map(m => <tr key={m.model}><td>{short(m.model)}</td><td>{m.ok}</td><td>{m.failed}</td><td>{m.ok_day} answered, {m.failed_day} failed</td><td>{m.ms ? `${Math.round(m.ms / 1000)} s` : ''}</td><td>{Math.round(m.tin / 1000)}k, {Math.round(m.tout / 1000)}k</td></tr>)}</tbody></table></div> : <p>No AI requests yet.</p>}
          {d.errors.length > 0 && <details><summary>Latest failures</summary><ul className="errors">{d.errors.map((e, i) => <li key={i}><b>{short(e.model)}</b> {time(e.at)}<br />{e.note}</li>)}</ul></details>}
        </section>
      </>}
    </div>
  </main>
}

function Models({ title, list, offer, data, onChange }: { title: string; list: string[]; offer: { id: string; name: string }[]; data: Data; onChange: (l: string[]) => void }) {
  const [test, setTest] = useState<Record<string, string>>({})
  const run = async (m: string) => { setTest(t => ({ ...t, [m]: 'Testing' })); const r = await backend.adminSet('test', { model: m }).catch(() => ({ ok: false, note: 'server not reached' })); setTest(t => ({ ...t, [m]: r.ok ? `Works, ${(r.ms / 1000).toFixed(1)} s` : `Failed: ${r.note}` })) }
  const move = (i: number, d: number) => { const l = [...list]; [l[i], l[i + d]] = [l[i + d], l[i]]; onChange(l) }
  return <div className="models"><h3>{title}</h3><ol>{list.map((m, i) => { const rest = data.rest.find(r => r.model === m) ?? data.rest.find(r => r.model === `${m}#write`), provider = m.slice(0, m.indexOf(':')) as keyof typeof PROVIDERS; return <li key={m}>
    <div className="model-name"><b>{short(m)}</b><span>{PROVIDERS[provider] ?? provider}</span>{rest && <span className="bad">{rest.note.startsWith('setup: ') ? 'Cannot be used right now, see above' : `${/^\d+x /.test(rest.note) ? 'Overloaded, rests' : 'At its limit'} until ${time(rest.until)}${rest.model.endsWith('#write') ? ', only for writing courses' : ''}`}</span>}{test[m] && <span className={test[m].startsWith('Failed') ? 'bad' : 'good'}>{test[m]}</span>}</div>
    <div className="row"><button className="text" onClick={() => void run(m)}>Test</button><button className="icon up" aria-label={`Move ${short(m)} up`} disabled={!i} onClick={() => move(i, -1)}><Icon name="back" /></button><button className="icon down" aria-label={`Move ${short(m)} down`} disabled={i === list.length - 1} onClick={() => move(i, 1)}><Icon name="back" /></button><button className="icon" aria-label={`Remove ${short(m)}`} disabled={list.length === 1} onClick={() => onChange(list.filter(x => x !== m))}><Icon name="close" /></button></div></li> })}</ol>
    <select aria-label={`Add a model for ${title}`} value="" onChange={e => { if (e.target.value) onChange([...list, e.target.value]) }}><option value="">{offer.length ? 'Add a model' : 'Loading models'}</option>{(['gemini', 'openrouter', 'workersai'] as const).filter(p => p !== 'workersai' || offer.some(o => o.id.startsWith(p))).map(p => <optgroup key={p} label={p === 'openrouter' ? 'OpenRouter, free' : PROVIDERS[p]}>{offer.filter(o => o.id.startsWith(p) && !list.includes(o.id)).map(o => <option key={o.id} value={o.id}>{o.name} ({short(o.id)})</option>)}</optgroup>)}</select></div>
}

function User({ u, s, onSaved }: { u: UserRow; s: AiSettings; onSaved: () => void }) {
  const [edit, setEdit] = useState(false), [v, setV] = useState({ checks_limit: u.checks_limit ?? '', writes_limit: u.writes_limit ?? '', storage_mb: u.storage_mb ?? '', courses_limit: u.courses_limit ?? '' } as Record<string, string | number>), [bad, setBad] = useState(false)
  const send = async (blocked: number) => { try { await backend.adminSet('user', { id: u.id, blocked, ...Object.fromEntries(Object.entries(v).map(([k, x]) => [k, x === '' ? null : Number(x)])) }); setEdit(false); onSaved() } catch { setBad(true) } }
  const field = (k: string, label: string, usual: number) => <label>{label}<input type="number" min="0" placeholder={u.owner ? 'No limit' : `${usual} (standard)`} value={v[k]} onChange={e => setV({ ...v, [k]: e.target.value })} /></label>
  return <><tr className={u.blocked ? 'off' : ''}><td>{u.email}{u.owner ? <small> Owner</small> : ''}{u.blocked ? <small className="bad"> Paused</small> : ''}</td><td>{u.courses}{u.owner && u.courses_limit === null ? '' : ` of ${u.courses_limit ?? s.courses}`}</td><td>{mb(u.bytes)}{u.owner && u.storage_mb === null ? '' : ` of ${u.storage_mb ?? s.storageMb} MB`}</td><td>{u.checks_today}{u.owner && u.checks_limit === null ? '' : ` of ${u.checks_limit ?? s.checksPerDay}`}</td><td>{u.writes_today}{u.owner && u.writes_limit === null ? '' : ` of ${u.writes_limit ?? s.writesPerDay}`}</td><td>{u.month}</td><td>{u.seen ? new Date(u.seen).toLocaleDateString() : 'Never'}</td><td><button className="text" onClick={() => setEdit(!edit)}>{edit ? 'Close' : 'Change'}</button></td></tr>
    {edit && <tr><td colSpan={8}><div className="limits">{field('courses_limit', 'Courses', s.courses)}{field('storage_mb', 'Storage in MB', s.storageMb)}{field('checks_limit', 'Checks per day', s.checksPerDay)}{field('writes_limit', 'Writing per day', s.writesPerDay)}</div><div className="row"><button className="main" onClick={() => void send(u.blocked)}>Save limits</button>{!u.owner && <button className={u.blocked ? '' : 'danger'} onClick={() => void send(u.blocked ? 0 : 1)}>{u.blocked ? 'Allow again' : 'Pause account'}</button>}{bad && <span className="bad">Not saved.</span>}</div></td></tr>}</>
}
