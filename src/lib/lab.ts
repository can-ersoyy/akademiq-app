import { localState, MODELS, precision, sleep } from './local'
import { FORMS, HOW, read, right, TASKS, type Kind } from './drawing'

/*
 * The drawing test: small models draw the same tasks on this device, one model after the other. It keeps its results on
 * this device and sends a short summary to the server, so that devices can be compared. It never touches the AI that is
 * turned on in the settings, only puts it to sleep to make room.
 */
export const RIVALS = {
  // Ordered by the memory they need while running.
  bonsai: { name: 'Bonsai 1.7B', id: 'bonsai-1.7b', kind: 'bit', gb: 0.25, about: 'Needs the least memory. The best first try on an iPhone.' },
  tiny: { name: `Tiny (${MODELS.tiny.id})`, id: MODELS.tiny.id, kind: 'mlc', gb: MODELS.tiny.gb, about: 'The smallest AI of the settings, to compare.' },
  ternary: { name: 'Ternary Bonsai 2 2B', id: 'ternary-bonsai-2-2b', kind: 'bit', gb: 0.43, about: 'Newer, and stores its knowledge a little finer.' },
  bonsai4: { name: 'Bonsai 4B', id: 'bonsai-4b', kind: 'bit', gb: 0.57, about: 'Knows the most, but is slower.' },
  light: { name: `Light (${MODELS.light.id})`, id: MODELS.light.id, kind: 'mlc', gb: MODELS.light.gb, about: 'Has closed Safari on an iPhone before. For tablets and computers.' },
} as const
export type Rival = keyof typeof RIVALS
export interface Drawn { answer: string; right: boolean; ms: number }
export interface Run { at: number; /** Milliseconds from the finished download to ready. */ start: number; drawn: Drawn[]; /** Empty: finished. */ end: string }
export interface Lab { runs: Partial<Record<Rival, Run>>; on: Rival | null; state: 'off' | 'loading' | 'ready'; busy: boolean; got: number; of: number; note: string }

const KEY = 'akademiq-lab', TRY = 'akademiq-lab-try'
const load = (): Lab['runs'] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '{}') as Lab['runs'] } catch { return {} } }
let now: Lab = { runs: typeof localStorage === 'undefined' ? {} : load(), on: null, state: 'off', busy: false, got: 0, of: 0, note: '' }
const subs = new Set<() => void>()
export const labState = () => now
export const onLab = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
const set = (c: Partial<Lab>) => { now = { ...now, ...c }; subs.forEach(f => f()) }
function keep(k: Rival, run: Run) { set({ runs: { ...now.runs, [k]: run } }); try { localStorage.setItem(KEY, JSON.stringify(now.runs)) } catch { /* only the results of this test */ } }

export const score = (r: Run) => { const n = r.drawn.length; return { n, right: r.drawn.filter(d => d.right).length, read: r.drawn.filter((d, i) => read(TASKS[i].kind, d.answer)).length, each: n ? r.drawn.reduce((a, d) => a + d.ms, 0) / n / 1000 : 0 } }
function report(k: Rival, r: Run) {
  const s = score(r), wrong = r.drawn.map((d, i) => (d.right ? '' : `#${i + 1} ${d.answer.replace(/\s+/g, ' ').slice(0, 170)}`)).filter(Boolean)
  window.akademiqTell?.(`drawing test: ${RIVALS[k].id}, ${r.end || 'finished'}, start ${(r.start / 1000).toFixed(1)} s, drawn ${s.read}/${s.n}, right ${s.right}/${s.n}, ${s.each.toFixed(1)} s each, memory ${(navigator as { deviceMemory?: number }).deviceMemory ?? '?'} GB. ${wrong.join(' ')}`)
}

// What was going on when the browser closed the page for lack of memory. Leaving the page, or another app in front, is no crash.
let doing = ''
const mark = (what: string) => { doing = what; if (what && document.visibilityState === 'visible') localStorage.setItem(TRY, `${now.on} ${what}`); else localStorage.removeItem(TRY) }

let worker: Worker | null = null, n = 0
let answer: ((m: { answer?: string; error?: string }) => void) | null = null
export function stop(note = '') {
  mark(''); worker?.terminate(); worker = null
  const a = answer; answer = null
  set({ on: null, state: 'off', busy: false, got: 0, of: 0, note }); a?.({ error: 'stopped' })
}
async function start(k: Rival): Promise<number> {
  stop(); sleep()
  const r = RIVALS[k]
  set({ on: k, state: 'loading', busy: true })
  await removeAll(k)
  const p = await precision()
  if (!p) throw new Error('This browser cannot run an AI by itself.')
  const room = await navigator.storage?.estimate?.().catch(() => null), free = room?.quota ? room.quota - (room.usage ?? 0) : Infinity
  // Courses and handwriting live in the same storage, so a model may never fill it up.
  if (free < (r.gb + 0.3) * 1e9 && !(await has(k))) throw new Error(`The browser gives this website only ${(free / 1e9).toFixed(1)} GB more, and ${(r.gb + 0.3).toFixed(1)} GB are needed.`)
  if (now.on !== k) throw new Error('stopped')
  const w = worker = r.kind === 'bit' ? new Worker(new URL('./bit.worker.ts', import.meta.url), { type: 'module', name: 'bit' }) : new Worker(new URL('./local.worker.ts', import.meta.url), { type: 'module', name: 'local' })
  mark('loading')
  let since = performance.now()
  await new Promise<void>((ok, no) => {
    answer = m => no(new Error(m.error))
    w.onerror = () => no(new Error('The program for this AI could not be loaded. Are you online?'))
    w.onmessage = (e: MessageEvent<{ ready?: boolean; got?: number; of?: number; starting?: number; ask?: number; answer?: string; error?: string }>) => {
      const m = e.data
      if (m.got !== undefined) { since = performance.now(); set({ got: Math.round(m.got / 1e6), of: Math.round(m.of! / 1e6) }) }
      else if (m.starting !== undefined) set({ got: 0, of: 0 })
      else if (m.ready) ok()
      else if (m.ask === undefined) no(new Error(m.error))
      else if (m.ask === n) { const a = answer; answer = null; a?.(m) }
    }
    w.postMessage({ load: r.kind === 'bit' ? r.id : `${r.id}-q4${p}_1-MLC` })
  })
  answer = null
  set({ state: 'ready', got: 0, of: 0 })
  return performance.now() - since
}
async function ask(kind: Kind, task: string, what: string): Promise<{ answer: string; ms: number }> {
  const w = worker, t0 = performance.now()
  if (!w) throw new Error('stopped')
  mark(what)
  let late = 0
  try {
    const m = await new Promise<{ answer?: string; error?: string }>(ok => { answer = ok; late = window.setTimeout(() => ok({ error: 'slow' }), 180_000); w.postMessage({ ask: ++n, system: HOW[kind], user: `Task: ${task}`, max: 450, schema: FORMS[kind] }) })
    if (m.error !== undefined) throw new Error(m.error)
    return { answer: m.answer ?? '', ms: performance.now() - t0 }
  } finally { clearTimeout(late); if (worker === w) mark('') }
}
/** One model draws all tasks. It stays ready afterwards, for tasks of one's own. */
export async function test(k: Rival): Promise<void> {
  const run: Run = { at: Date.now(), start: 0, drawn: [], end: 'stopped' }
  // A screen that switches off would end it.
  const awake = await (navigator as { wakeLock?: { request(t: 'screen'): Promise<{ release(): Promise<void> }> } }).wakeLock?.request('screen').catch(() => null)
  try {
    run.start = await start(k)
    keep(k, { ...run })
    for (const [i, t] of TASKS.entries()) {
      const d = await ask(t.kind, t.ask, `drawing ${i + 1}`), v = read(t.kind, d.answer)
      run.drawn = [...run.drawn, { answer: d.answer.slice(0, 1500), right: !!v && right(t, v), ms: Math.round(d.ms) }]
      keep(k, { ...run })
    }
    run.end = ''; keep(k, { ...run }); set({ busy: false }); report(k, run)
  } catch (e) {
    const why = (e as Error).message
    if (why === 'stopped') return
    run.end = why === 'slow' ? 'took more than 3 minutes for one drawing' : why.slice(0, 220)
    keep(k, { ...run }); report(k, run); stop(`${RIVALS[k].name}: ${run.end}`)
  } finally { void awake?.release().catch(() => {}) }
}
/** Draws something else with the model that is ready. */
export async function draw(kind: Kind, task: string): Promise<{ answer: string; ms: number }> {
  set({ busy: true, note: '' })
  try { return await ask(kind, task, 'drawing an own task') } catch (e) { const why = (e as Error).message; if (why !== 'stopped') stop(`It did not work: ${why.slice(0, 220)}`); throw e } finally { set({ busy: false }) }
}

const FOLDER = 'bitgpu-cache'
/** The AI of the settings may be one of the rivals. Its download is not ours to delete. */
const settings = (id: string) => { const s = localState(); return (s.size && MODELS[s.size].id === id) || s.state === 'loading' }
const files = async (k: Rival): Promise<{ cache: Cache; url: string }[]> => {
  const out: { cache: Cache; url: string }[] = [], bit = RIVALS[k].kind === 'bit'
  for (const c of await caches.keys()) if (c.startsWith(bit ? FOLDER : 'webllm/')) { const cache = await caches.open(c); for (const r of await cache.keys()) if (decodeURIComponent(r.url).toLowerCase().includes(RIVALS[k].id.toLowerCase())) out.push({ cache, url: r.url }) }
  return out
}
const folder = async () => { try { const root = await navigator.storage.getDirectory(); for await (const name of (root as unknown as { keys(): AsyncIterable<string> }).keys()) if (name === FOLDER) return root } catch { /* no such storage here */ } return null }
const LAST = 'akademiq-lab-bit'
async function has(k: Rival) { return (RIVALS[k].kind === 'bit' && localStorage.getItem(LAST) === k && !!(await folder())) || (await files(k)).length > 0 }
/** Deletes the downloads of this test, except those of one model and of the AI in the settings. */
export async function removeAll(but?: Rival): Promise<void> {
  for (const k of Object.keys(RIVALS) as Rival[]) if (k !== but && !settings(RIVALS[k].id)) for (const f of await files(k)) await f.cache.delete(f.url)
  // This storage holds one of these models at a time.
  if (localStorage.getItem(LAST) !== but) await (await folder())?.removeEntry(FOLDER, { recursive: true }).catch(() => {})
  if (but && RIVALS[but].kind === 'bit') localStorage.setItem(LAST, but); else localStorage.removeItem(LAST)
}
export async function forgetAll() { stop(); await removeAll(); localStorage.removeItem(KEY); set({ runs: {}, note: 'The downloads of this test are deleted.' }) }

if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
  const [k, ...what] = (localStorage.getItem(TRY) ?? '').split(' ')
  localStorage.removeItem(TRY)
  if (Object.hasOwn(RIVALS, k)) {
    const old = now.runs[k as Rival], going = what[0] === 'drawing' && what[1] !== 'an' && old?.end === 'stopped'
    const run: Run = { at: Date.now(), start: going ? old.start : 0, drawn: going ? old.drawn : [], end: `closed the app while ${what.join(' ')}` }
    // A finished test stays as it is when only an own task failed.
    if (old && what[1] === 'an') run.start = old.start, run.drawn = old.drawn
    keep(k as Rival, run); set({ note: `${RIVALS[k as Rival].name} needed more memory than this device gives and closed the app. Your courses are untouched. Try a smaller one.` })
    const tell = () => report(k as Rival, run)
    if (navigator.onLine) setTimeout(tell, 0); else addEventListener('online', tell, { once: true })
  }
  addEventListener('pagehide', () => localStorage.removeItem(TRY))
  document.addEventListener('visibilitychange', () => { if (now.on) mark(doing) })
}
