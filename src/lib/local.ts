import { stayAwake } from './awake'
import { backend } from './backend'
import { NARROW, WIDE } from './fit'
import { loopIn, LoopError, UseCloud } from './loop'
import { dropFiles, hasFiles } from './store'

export { looping, loopIn, LoopError, orCloud, UseCloud } from './loop'

/*
 * Experiment: a small AI that runs on this device, without internet and without using up requests. It explains
 * terms, gives hints and writes solutions from text. It cannot see images, so checks and courses need the cloud.
 * The choice belongs to the device and is never synced.
 */
export const MODELS = {
  // Ordered by the memory they need while running. "bit": weights of 1 or 2 bits, run by bit.worker.ts.
  // All of these but Light and Larger ran on an iPhone 16 Pro (December 2026). Light closed Safari there.
  bonsai: { name: 'Bonsai 1.7B', id: 'bonsai-1.7b', kind: 'bit', gb: 0.25, about: 'Needs the least memory. A good start on phones.' },
  tiny: { name: 'Tiny', id: 'LFM2.5-350M', kind: 'mlc', gb: 0.2, about: 'The smallest, but its answers are often weak.' },
  ternary: { name: 'Ternary Bonsai 2 2B', id: 'ternary-bonsai-2-2b', kind: 'bit', gb: 0.43, about: 'Newer, and stores its knowledge a little finer.' },
  bonsai4: { name: 'Bonsai 4B', id: 'bonsai-4b', kind: 'bit', gb: 0.57, about: 'Knows more, but is slower.' },
  light: { name: 'Light', id: 'LFM2.5-1.2B-Instruct', kind: 'mlc', gb: 0.7, about: 'For tablets and computers. Has closed Safari on an iPhone.' },
  larger: { name: 'Larger', id: 'Qwen3.5-2B', kind: 'mlc', gb: 1.1, about: 'For laptops and computers. Closes the browser on most phones.' },
} as const
export type Size = keyof typeof MODELS
export interface Local { size: Size | null; state: 'off' | 'loading' | 'ready' | 'asleep'; /** From 0 to 1, of the download or then of the start. */ progress: number; /** How many tokens the running model can read and write together. */ window: number; /** Megabytes, while downloading. */ got: number; of: number; note: string; choice: Choice }
export type By = 'cloud' | 'device'
export type Choice = By | 'ask'

const PICK = 'akademiq-local-choice', KEY = 'akademiq-local', TRY = 'akademiq-local-try'
const stored = (typeof localStorage === 'undefined' ? null : localStorage.getItem(KEY)), saved = stored && Object.hasOwn(MODELS, stored) ? stored as Size : null
let now: Local = { size: saved, state: saved ? 'asleep' : 'off', progress: 0, window: NARROW, got: 0, of: 0, note: '', choice: ((typeof localStorage === 'undefined' ? null : localStorage.getItem(PICK)) as Choice | null) ?? 'ask' }
const subs = new Set<() => void>()
export const localState = () => now
export const onLocal = (f: () => void) => { subs.add(f); return () => { subs.delete(f) } }
const set = (c: Partial<Local>) => { now = { ...now, ...c }; subs.forEach(f => f()) }

/** What the model was doing when the browser was closed for lack of memory. A normal exit removes the mark. */
const mark = (what: string) => localStorage.setItem(TRY, what), unmark = () => localStorage.removeItem(TRY)
export function choose(choice: Choice) { localStorage.setItem(PICK, choice); set({ choice }) }
/** The kinds of work that both the cloud and an AI on this device can do, each with its own choice. */
export const TASKS = ['explain', 'simplify', 'rework', 'draw', 'hint', 'solve', 'practice', 'notebook', 'topics', 'forensics'] as const
export type Task = (typeof TASKS)[number]
export const TASK_NAMES: Record<Task, string> = { explain: 'Explaining terms', simplify: 'Simpler words', rework: 'Fixing passages', draw: 'Drawing terms', hint: 'Hints', solve: 'Solutions', practice: 'Practice problems', notebook: 'Notebooks', topics: 'Suggesting topics', forensics: 'Exam forensics' }
const CHOICES = 'akademiq-local-choices'
const perTask = (): Partial<Record<Task, Choice>> => { try { return JSON.parse(localStorage.getItem(CHOICES) ?? '{}') as Partial<Record<Task, Choice>> } catch { return {} } }
/** The choice for one kind of work, or '' while it follows the choice above. */
export const choiceOf = (task: Task): Choice | '' => perTask()[task] ?? ''
export function chooseTask(task: Task, choice: Choice | '') {
  const next = { ...perTask() }; if (choice) next[task] = choice; else delete next[task]
  try { localStorage.setItem(CHOICES, JSON.stringify(next)) } catch { /* private mode */ }
  set({})
}
/** Who does a task that both could do. The person is only asked when there is a choice. */
export function route(task?: Task): Choice {
  if (!now.size) return 'cloud'
  if (!navigator.onLine || !backend.signedIn()) return 'device'
  if (task) { const own = perTask()[task]; if (own) return own }
  return now.choice
}

type Gpu = { requestAdapter(): Promise<{ features: { has(n: string): boolean } } | null> }
/** Half precision needs less memory, but not every graphics chip has it. null: this device cannot do it. */
export async function precision(): Promise<'f16' | 'f32' | null> {
  const gpu = (navigator as { gpu?: Gpu }).gpu
  if (!gpu) return null
  const a = await gpu.requestAdapter().catch(() => null)
  return a ? (a.features.has('shader-f16') ? 'f16' : 'f32') : null
}
const dropModels = (but?: Size) => dropFiles((Object.keys(MODELS) as Size[]).filter(k => k !== but).map(k => MODELS[k].id))
export const hasModel = (size: Size) => hasFiles(MODELS[size].id)
export const hasLocal = () => !!now.size
export const canRun = async () => (await precision()) !== null

/** The two kinds of models need different programs, which speak the same language. */
export const open = (size: Size) => (MODELS[size].kind === 'bit' ? new Worker(new URL('./bit.worker.ts', import.meta.url), { type: 'module', name: 'bit' }) : new Worker(new URL('./local.worker.ts', import.meta.url), { type: 'module', name: 'local' }))
export const loadName = (size: Size, p: 'f16' | 'f32') => (MODELS[size].kind === 'bit' ? MODELS[size].id : `${MODELS[size].id}-q4${p}_1-MLC`)

/** Set when the larger window was too much for this device. */
const SMALL = 'akademiq-local-window'
/** The window to try. A larger one needs more memory all the time, so phones and weak computers keep the small one. The worker goes down by itself if the graphics chip refuses. */
export function windowFor(): number {
  if (localStorage.getItem(SMALL)) return NARROW
  const n = navigator as { deviceMemory?: number; userAgent?: string; maxTouchPoints?: number }, ua = n.userAgent ?? ''
  if (n.deviceMemory !== undefined) return n.deviceMemory >= 8 ? WIDE : NARROW
  // Safari and Firefox do not tell. An iPad says that it is a Mac.
  return /iPhone|iPad|iPod|Android|Mobile/i.test(ua) || (/Macintosh/.test(ua) && (n.maxTouchPoints ?? 0) > 1) ? NARROW : WIDE
}

let active = ''
/** Counts how often the model was put to sleep, so that a start that was overtaken gives up. */
let turn = 0, abort: ((e: Error) => void) | null = null
let worker: Worker | null = null, loading: Promise<void> | null = null, n = 0, idle = 0
const waiting = new Map<number, { ok: (t: string) => void; no: (e: Error) => void }>()
/** Frees the memory. The model starts again when it is asked something. */
export function sleep() {
  turn++; abort?.(new Error('stopped')); abort = null
  worker?.terminate(); worker = null; loading = null; clearTimeout(idle)
  for (const w of waiting.values()) w.no(new Error('stopped')); waiting.clear()
  set({ state: now.size ? 'asleep' : 'off', progress: 0 })
}
function wake(size: Size): Promise<void> {
  if (loading) return loading
  const mine = turn
  return loading = (async () => {
    set({ state: 'loading', progress: 0, got: 0, of: 0, note: '' })
    const p = await precision()
    if (mine !== turn) throw new Error('stopped')
    if (!p) throw new Error('unsupported')
    const window = windowFor(), name = `${MODELS[size].id} ${p}`
    active = `${name} ${window}`
    const w = worker = open(size)
    await new Promise<void>((ok, no) => {
      // A worker that is terminated says nothing more, so sleeping has to end this wait itself.
      abort = no
      w.onerror = () => no(new Error('worker'))
      w.onmessage = (e: MessageEvent<{ ready?: boolean; window?: number; loop?: boolean; got?: number; of?: number; starting?: number; ask?: number; answer?: string; error?: string }>) => {
        const m = e.data
        if (m.got !== undefined) set({ progress: m.got / m.of!, got: Math.round(m.got / 1e6), of: Math.round(m.of! / 1e6) })
        else if (m.starting !== undefined) { mark(`${active} starting`); set({ progress: m.starting, got: 0, of: 0 }) }
        else if (m.ready) { set({ window: m.window ?? NARROW }); active = `${name} ${now.window}`; ok() }
        else if (m.ask !== undefined) { const x = waiting.get(m.ask); waiting.delete(m.ask); if (m.loop) x?.no(new LoopError()); else if (m.error !== undefined) x?.no(new Error(m.error)); else x?.ok(m.answer ?? '') }
        else no(new Error(m.error))
      }
      w.postMessage({ load: loadName(size, p), window })
    })
    unmark()
    set({ state: 'ready', progress: 1 })
  })().catch(e => { if (mine === turn) { unmark(); console.warn('akademiq local', e); sleep() } throw e })
}

/** Downloads the model once and turns it on. */
export async function turnOn(size: Size): Promise<void> {
  sleep()
  set({ state: 'loading', progress: 0, got: 0, of: 0, note: '' })
  // Another model, or parts of one, would only take up room.
  await dropModels(size)
  // Asked first, because some browsers give more room to a site that may keep its data.
  await navigator.storage?.persist?.().catch(() => false)
  const room = await navigator.storage?.estimate?.().catch(() => null), free = room?.quota ? room.quota - (room.usage ?? 0) : Infinity
  // Courses and handwriting live in the same storage, so a model may never fill it up. Parts of an earlier download count as used.
  if (free < (MODELS[size].gb + 0.3) * 1e9 && !(await hasModel(size))) { set({ state: 'off', note: `The browser gives this website only ${(free / 1e9).toFixed(1)} GB more, and ${(MODELS[size].gb + 0.3).toFixed(1)} GB are needed. This is a limit of the browser, not the free space of your device. A private window has the least.` }); return }
  // A phone that switches its screen off would interrupt the download.
  const done = stayAwake()
  // Answers once right away: if this device is too weak, that shows here and not in the middle of studying.
  try { await wake(size); await put('You explain terms in one short sentence.', 'Explain: derivative'); localStorage.setItem(KEY, size); set({ size }); rest() } catch (e) {
    const why = (e as Error).message
    if (why === 'stopped') return
    const full = /quota/i.test(why)
    if (full) await dropModels()
    set({ note: why === 'unsupported' ? 'The browser on this device cannot run it.' : full ? 'The browser ran out of room for this website. The download was removed again, your courses are untouched.' : !navigator.onLine ? 'You are offline. The download needs the internet once.' : /exceeds limit|f16|GPU|WebGPU|adapter|device/i.test(why) ? `The graphics chip of this device cannot run it. Details: ${why.slice(0, 220)}` : `It could not be started. Try again: finished parts are kept. Details: ${why.slice(0, 220)}` })
  } finally { done() }
}
/** Removes the model. The library keeps it in caches of its own, apart from the courses. */
export async function turnOff(note = '') {
  localStorage.removeItem(KEY); localStorage.removeItem(SMALL); unmark(); set({ size: null, note }); sleep()
  await dropModels()
}
// Frees the memory when nothing was asked for a while.
function rest() { clearTimeout(idle); idle = window.setTimeout(sleep, 180_000) }

// The models can only do one thing at a time, for example when a term is explained while a course is being written.
let line: Promise<unknown> = Promise.resolve()
function put(system: string, user: string, max = 400, schema?: object, how: object = {}): Promise<string> {
  const mine = worker, next = line.then(() => { if (worker !== mine) throw new Error('stopped'); return send(system, user, max, schema, how) })
  line = next.catch(() => {})
  return next
}
function send(system: string, user: string, max: number, schema: object | undefined, how: object): Promise<string> {
  mark(`${active} answering`)
  return new Promise<string>((ok, no) => { const id = ++n; waiting.set(id, { ok, no }); worker!.postMessage({ ask: id, system, user, max, schema, ...how }) }).finally(unmark)
}
/** What the person can do when the model got stuck. `cloud`: there is an account and a connection. `retry`: it did not have a second try yet. */
export interface Stuck { cloud: boolean; retry: boolean }
export type Way = 'cloud' | 'retry' | 'cancel'
let asker: ((s: Stuck) => Promise<Way>) | null = null, questions: Promise<unknown> = Promise.resolve()
/** The page that asks the person. Without one, a loop is an ordinary error. */
export function onStuck(f: (s: Stuck) => Promise<Way>) { asker = f; return () => { if (asker === f) asker = null } }
/** One question at a time: a term can be explained while a course is being written. */
function askPerson(retry: boolean): Promise<Way> {
  const next = questions.then(() => { const s = { cloud: navigator.onLine && backend.signedIn(), retry }; return asker && (s.cloud || s.retry) ? asker(s) : 'cancel' })
  questions = next.catch(() => {})
  return next
}

export interface Extra { /** Never ask the person: this is only a help on the side. */ quiet?: boolean; /** The text may not be shortened, because the answer replaces it. */ whole?: boolean }
/**
 * Asks the model on this device. It never passes a task on to the cloud by itself: that is the person's choice. If the model
 * gets stuck, the person is asked. "Use cloud AI" arrives as the error UseCloud, which `orCloud` answers.
 */
export async function askLocal(system: string, user: string, max = 400, schema?: object, least = 20, { quiet, whole }: Extra = {}): Promise<{ text: string; model: string }> {
  // Whoever repeats a text that repeats itself is not stuck.
  const guard = !(whole && loopIn(user))
  for (let again = false; ; again = true) {
    try { return await once(system, user, max, schema, least, { guard, whole, again }) } catch (e) {
      if (!(e instanceof LoopError) || quiet) throw e
      const way = await askPerson(!again)
      if (way === 'cloud') throw new UseCloud()
      if (way !== 'retry') throw e
    }
  }
}
async function once(system: string, user: string, max: number, schema: object | undefined, least: number, how: { guard: boolean; whole?: boolean; again: boolean }): Promise<{ text: string; model: string }> {
  const size = now.size
  if (!size) throw new Error('local')
  let late = 0
  const done = stayAwake()
  try {
    const text = await Promise.race([
      wake(size).then(() => put(system, user, max, schema, how)),
      new Promise<string>((_, no) => { late = window.setTimeout(() => no(new Error('slow')), 120_000 + max * 200) }),
    ])
    rest()
    const t = text.replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim()
    // The worker stops most loops early. This also finds one at the very end.
    if (how.guard && loopIn(t)) throw new LoopError()
    if (t.length <= least) throw new Error('empty answer')
    return { text: t, model: `device:${MODELS[size].id}` }
  } catch (e) {
    const why = (e as Error).message
    console.warn('akademiq local', e)
    // The model itself is fine, so it stays ready.
    if (e instanceof LoopError || why === 'toolong') { rest(); throw e }
    // The chip gave up in the middle: the next start takes less memory.
    if (now.window > NARROW && /out of memory|device (?:was |is )?lost|alloc/i.test(why)) localStorage.setItem(SMALL, '1')
    // Stopped by someone else: another start may be running, and sleeping now would end that one too.
    if (why !== 'stopped') sleep()
    throw new Error('local')
  } finally { clearTimeout(late); done() }
}

if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
  const crashed = localStorage.getItem(TRY)
  addEventListener('pagehide', unmark)
  if (crashed) {
    const report = () => window.akademiqTell?.(`local ai: ${crashed}, memory ${(navigator as { deviceMemory?: number }).deviceMemory ?? '?'} GB`)
    if (navigator.onLine) report(); else addEventListener('online', report, { once: true })
    // With the larger window it may only have been that. The model stays, and starts smaller from now on.
    if (saved && crashed.split(' ').includes(String(WIDE))) { localStorage.setItem(SMALL, '1'); unmark(); set({ note: 'The AI on this device closed the app, so it uses less memory from now on. It can read less text at once.' }) }
    else {
      void turnOff('The model was too large for this device and closed the app, so it was turned off and deleted. Try a smaller one, or stay with the online AI.')
      if (crashed.split(' ').includes(String(WIDE))) localStorage.setItem(SMALL, '1')
    }
  // The first version offered a model that needs too much memory for phones.
  } else if (stored && !saved) void turnOff('The earlier model needed too much memory and was deleted. The new ones are lighter.')
}
