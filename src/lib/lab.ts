import { hasModel, loadName, localState, MODELS, open, precision, sleep, type Size } from './local'
import { dropFiles } from './store'
import { FORMS, HOW, read, right, TASKS, type Kind } from './drawing'

/*
 * The drawing test: small models draw the same tasks on this device, one model after the other. It keeps its results on
 * this device and sends a short summary to the server, so that devices can be compared. It never touches the AI that is
 * turned on in the settings, only puts it to sleep to make room.
 */
export type Rival = Exclude<Size, 'larger'>
export const RIVALS = (Object.keys(MODELS) as Size[]).filter(k => k !== 'larger') as Rival[]
export interface Drawn { answer: string; right: boolean; ms: number }
export interface Run { at: number; /** Milliseconds from the finished download to ready. */ start: number; drawn: Drawn[]; /** Empty: finished. */ end: string }
export interface Lab { runs: Partial<Record<Rival, Run>>; on: Rival | null; state: 'off' | 'loading' | 'ready'; busy: boolean; got: number; of: number; note: string }

// A new number whenever the tasks change, because results belong to their tasks.
const KEY = 'akademiq-lab-2', TRY = 'akademiq-lab-try'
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
  window.akademiqTell?.(`drawing test 2: ${MODELS[k].id}, ${r.end || 'finished'}, start ${(r.start / 1000).toFixed(1)} s, drawn ${s.read}/${s.n}, right ${s.right}/${s.n}, ${s.each.toFixed(1)} s each, memory ${(navigator as { deviceMemory?: number }).deviceMemory ?? '?'} GB. ${wrong.join(' ')}`)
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
  const r = MODELS[k]
  set({ on: k, state: 'loading', busy: true })
  await removeAll(k)
  const p = await precision()
  if (!p) throw new Error('This browser cannot run an AI by itself.')
  const room = await navigator.storage?.estimate?.().catch(() => null), free = room?.quota ? room.quota - (room.usage ?? 0) : Infinity
  // Courses and handwriting live in the same storage, so a model may never fill it up.
  if (free < (r.gb + 0.3) * 1e9 && !(await hasModel(k))) throw new Error(`The browser gives this website only ${(free / 1e9).toFixed(1)} GB more, and ${(r.gb + 0.3).toFixed(1)} GB are needed.`)
  if (now.on !== k) throw new Error('stopped')
  const w = worker = open(k)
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
    w.postMessage({ load: loadName(k, p) })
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
    keep(k, { ...run }); report(k, run); stop(`${MODELS[k].name}: ${run.end}`)
  } finally { void awake?.release().catch(() => {}) }
}
/** Draws something else with the model that is ready. */
export async function draw(kind: Kind, task: string): Promise<{ answer: string; ms: number }> {
  set({ busy: true, note: '' })
  try { return await ask(kind, task, 'drawing an own task') } catch (e) { const why = (e as Error).message; if (why !== 'stopped') stop(`It did not work: ${why.slice(0, 220)}`); throw e } finally { set({ busy: false }) }
}

/** Deletes the downloads of this test, except those of one model and of the AI in the settings. */
export async function removeAll(but?: Rival): Promise<void> {
  const s = localState()
  // Never under a download that is running for the settings.
  if (s.state === 'loading') return
  await dropFiles(RIVALS.filter(k => k !== but && k !== s.size).map(k => MODELS[k].id))
}
export async function forgetAll() { stop(); await removeAll(); localStorage.removeItem(KEY); localStorage.removeItem('akademiq-lab'); localStorage.removeItem('akademiq-lab-bit'); set({ runs: {}, note: 'The downloads of this test are deleted.' }) }

/** Whether two results of the test count as equally good. */
const sameRank = (a: number[], b: number[]) => a.every((v, i) => Math.abs(v - b[i]) < (i < 2 ? .01 : 1e-9))
/**
 * The model that drew best on this device: right more often, then drawn at all, then faster, then lighter.
 * The model that is already on stays while it draws as well. null: no finished test says anything yet.
 */
export function best(runs: Lab['runs'], now?: Size | null): Rival | null {
  const done = RIVALS.filter(k => runs[k] && !runs[k]!.end)
  if (!done.length) return null
  const rank = (k: Rival) => { const s = score(runs[k]!); return [s.n ? s.right / s.n : 0, s.n ? s.read / s.n : 0, -s.each, -MODELS[k].gb] as number[] }
  const [top, topRank] = done.map(k => [k, rank(k)] as const).sort((a, b) => (b[1][0] - a[1][0]) || (b[1][1] - a[1][1]) || (b[1][2] - a[1][2]) || (b[1][3] - a[1][3]))[0]
  if (now && now !== 'larger' && done.includes(now) && sameRank(rank(now), topRank)) return null
  return top
}

if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
  const [k, ...what] = (localStorage.getItem(TRY) ?? '').split(' ')
  localStorage.removeItem(TRY)
  if ((RIVALS as string[]).includes(k)) {
    const old = now.runs[k as Rival], going = what[0] === 'drawing' && what[1] !== 'an' && old?.end === 'stopped'
    const run: Run = { at: Date.now(), start: going ? old.start : 0, drawn: going ? old.drawn : [], end: `closed the app while ${what.join(' ')}` }
    // A finished test stays as it is when only an own task failed.
    if (old && what[1] === 'an') run.start = old.start, run.drawn = old.drawn
    keep(k as Rival, run); set({ note: `${MODELS[k as Rival].name} needed more memory than this device gives and closed the app. Your courses are untouched. Try a smaller one.` })
    const tell = () => report(k as Rival, run)
    if (navigator.onLine) setTimeout(tell, 0); else addEventListener('online', tell, { once: true })
  }
  addEventListener('pagehide', () => localStorage.removeItem(TRY))
  document.addEventListener('visibilitychange', () => { if (now.on) mark(doing) })
}
