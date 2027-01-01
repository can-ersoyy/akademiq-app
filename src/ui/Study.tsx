import { useCallback, useEffect, useMemo, useRef, useState, lazy, Suspense } from 'react'
import * as db from '../lib/db'
import { answerOf, isPractice, isText, pretty, problemsOf, regionOf, startersOf, wholeFile, workInk, type Problem } from '../lib/course'
import { isMarkdown } from '../lib/classify'
import { openFile } from '../lib/sync'
import { aiError, askHint, checkWork, writeSolution, writtenPages } from '../lib/check'
import { syncSoon } from '../lib/sync'
import { Surface, type PageSpec } from '../pen/surface'
import { countUse } from '../lib/clock'
import { note as evidence } from '../lib/log'
import type { AiSolutionRec, AttemptRec, CheckMark, CheckRec, CourseRec, FileRec, HintRec, Stroke } from '../lib/types'
import { AkaButton } from './Chat'
import { HomeButton } from './Main'
import { Rich, ScoreStrip } from './bits'
import { PaperBar, PhoneBottom, PhoneTools, useNarrow, usePhone, useSwipeDown, type View } from './Phone'
import { colourName, INKS, Toolbar } from './Toolbar'
import { OtherFile } from './Viewer'
import { go, useLive } from './hooks'
import { back, cameFrom, pageOf } from './nav'
import { inPoints, lectureTopics, link, openAfter, topicProblems } from './steps'
import { Explain } from './Explain'
import { Left, QuotaPill, useQuota } from './Quota'
import { modelName, PickModel, Which } from './Which'
import { route, type By } from '../lib/local'
import { LEVELS } from '../lib/level'
import { checkResultWork } from '../lib/practice'
import { pagesOf, printPages } from '../lib/export'
import { Content } from './Reader'
import { Lecture } from './Lecture'
import { Similar, type Made } from './Similar'
import { canVary } from '../lib/variant'
import { shownOf, zipTexts, type Shown } from '../lib/translate'
import { isRtl } from '../lib/languages'
import { SavedMark } from './Saved'
import { TypedAnswer, useTyped, WorkHead } from './TypedAnswer'
// It brings the parts of the notebooks along, so it is only loaded once someone writes code.
const CodeAnswer = lazy(() => import('./CodeAnswer'))
import { AddButtons, NotesPane, RecordingNow, Snipper } from './Notes'
import { addPicture, startRecording, voicesOf } from '../lib/notes'
import { setTools, useTools } from '../pen/tools'
import { Looks, ThemeButton } from './Theme'
import { LanguageButton } from './Languages'
import { useWriter } from './Generate'
import { areaOf } from '../lib/match'
import { setLook, useLook } from '../lib/theme'
import { onItsWay, preferNow, repairTexts, writeNow, type How } from '../lib/writer'
import { separate } from '../lib/separate'
import { backend } from '../lib/backend'
import { Button, Dialog, Icon, IconButton, Missing, Notice, Row, Segmented } from './kit'

type Hist = { undo: boolean; redo: boolean }
const PAPER = { w: 1000, h: 1414 }

/** Puts a writing surface on the page and hands it to the parent. */
export function Board({ label, locked = false, late = false, pages, courseId, resetKey, onReady, onHistory, onWrote, onFocus }: { /** For screen readers. */ label?: string; locked?: boolean; late?: boolean; pages: PageSpec[] | null; courseId: string; resetKey: string; onReady?: (s: Surface | null) => void; onHistory?: (h: Hist) => void; onWrote?: (key: string) => void; onFocus?: () => void }) {
  const host = useRef<HTMLDivElement>(null)
  const surface = useRef<Surface | null>(null)
  const cbs = useRef({ onHistory, onWrote, onFocus }); cbs.current = { onHistory, onWrote, onFocus }
  const shown = useRef('')
  const [error, setError] = useState('')
  const [sel, setSel] = useState(0), mine = useRef<Surface | null>(null)
  useEffect(() => {
    const el = host.current!
    const s = new Surface(el, courseId, { history: (undo, redo) => cbs.current.onHistory?.({ undo, redo }), wrote: k => cbs.current.onWrote?.(k), focus: () => cbs.current.onFocus?.(), selection: n => setSel(n) })
    surface.current = s; mine.current = s; shown.current = ''
    const bad = (e: Event) => setError(((e as CustomEvent).detail as Error)?.message ?? 'This page could not be shown.')
    el.addEventListener('surface-error', bad)
    onReady?.(s)
    return () => { el.removeEventListener('surface-error', bad); s.destroy(); onReady?.(null) }
    // eslint-disable-next-line
  }, [courseId])
  useEffect(() => { const s = surface.current; if (s) { s.locked = locked; s.late = late } }, [locked, late, courseId])
  useEffect(() => { if (!pages) return; setError(''); surface.current?.setPages(pages, shown.current === resetKey); shown.current = resetKey }, [pages, resetKey])
  return <div className="board" role={label && 'group'} aria-label={label}><div ref={host} className="board-host" />
    {sel > 0 && <div className="sel-actions" role="group" aria-label="What to do with the selected writing"><Button onClick={() => mine.current?.copySelection()}>Copy</Button><Button aria-label="Smaller" title="Smaller" onClick={() => mine.current?.resizeSelection(1 / 1.15)}>−</Button><Button aria-label="Bigger" title="Bigger" onClick={() => mine.current?.resizeSelection(1.15)}>+</Button>{INKS.slice(0, 5).map(c => <button key={c} className="dot" aria-label={`Make it ${colourName(c).toLowerCase()}`} title={colourName(c)} style={{ '--c': c } as React.CSSProperties} onClick={() => mine.current?.recolourSelection(c)} />)}<Button variant="danger" onClick={() => mine.current?.deleteSelection()}>Delete</Button><Button onClick={() => mine.current?.dropSelection()}>Done</Button></div>}
    {error && <p className="board-error bad">{error}</p>}</div>
}

export function Study({ courseId, fileId, markerId, topicId, onAccount }: { courseId: string; fileId: string; markerId?: string; /** Set if it was opened from a topic. */ topicId?: string; onAccount: () => void }) {
  const data = useLive(async () => {
    const [course, files] = await Promise.all([db.get('course', courseId), db.list('file', courseId)])
    return { course, shown: await shownOf(course), files: files.filter(f => !f.deleted) }
  }, ['course', 'file', 'translation'], [courseId])
  const plans = useLive(async () => ({ topic: topicId ? (await db.get('plan', courseId))?.topics.find(t => t.id === topicId) : undefined }), ['plan'], [courseId, topicId])
  const file = data?.files.find(f => f.id === fileId), topic = plans?.topic
  const sheet = useMemo(() => (file ? problemsOf(file) : []), [file])
  const asked = sheet.find(p => p.marker.id === markerId) ?? sheet[0]
  const ofTopic = useMemo(() => (topic && data ? topicProblems(data.files, topic) : []), [topic, data?.files])
  // A problem that has left the topic since then goes on with its sheet.
  const inTopic = ofTopic.find(p => p.key === asked?.key), problems = inTopic ? ofTopic : sheet, problem = inTopic ?? asked
  if (!data || !plans) return null
  if (!data.course || !file || !problem) return <Missing title="This sheet is no longer in the course."><Button onClick={() => go(`/c/${courseId}`)}>Back to the course</Button></Missing>
  return <Desk key={problem.key} shown={data.shown} course={data.course} files={data.files} problems={problems} problem={problem} topicId={inTopic && topicId} onAccount={onAccount} />
}

export function useSplitPane() {
  const [part, setPart] = useState(() => Number(localStorage.getItem('akademiq-split')) || 46)
  const box = useRef<HTMLDivElement>(null)
  const drag = (e: React.PointerEvent) => {
    const r = box.current!.getBoundingClientRect(), tall = getComputedStyle(box.current!).flexDirection === 'column'
    const move = (m: PointerEvent) => setPart(Math.round(Math.min(80, Math.max(20, tall ? ((m.clientY - r.top) / r.height) * 100 : ((m.clientX - r.left) / r.width) * 100)) * 10) / 10)
    const el = e.currentTarget as HTMLElement
    el.setPointerCapture(e.pointerId)
    const end = () => { el.removeEventListener('pointermove', move); el.removeEventListener('pointerup', end); el.removeEventListener('pointercancel', end) }
    el.addEventListener('pointermove', move); el.addEventListener('pointerup', end); el.addEventListener('pointercancel', end)
  }
  useEffect(() => { localStorage.setItem('akademiq-split', String(part)) }, [part])
  // Upright, the parts lie on top of each other.
  const [tall, setTall] = useState(false)
  useEffect(() => { const look = () => { if (box.current) setTall(getComputedStyle(box.current).flexDirection === 'column') }; look(); addEventListener('resize', look); return () => removeEventListener('resize', look) })
  const key = (e: React.KeyboardEvent) => {
    const d = e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -4 : e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 4 : 0
    const to = d ? part + d : e.key === 'Home' ? 20 : e.key === 'End' ? 80 : e.key === 'Enter' ? 46 : null
    if (to !== null) { e.preventDefault(); setPart(Math.min(80, Math.max(20, to))) }
  }
  const grip = <div className="grip" role="separator" tabIndex={0} aria-label="Size of the problem next to the paper" title="Drag, or use the arrow keys" aria-orientation={tall ? 'horizontal' : 'vertical'} aria-valuemin={20} aria-valuemax={80} aria-valuenow={Math.round(part)} onPointerDown={drag} onKeyDown={key} onDoubleClick={() => setPart(46)} />
  return { part, box, grip }
}

function Desk({ shown, course, files, problems, problem, topicId, onAccount }: { topicId?: string; shown: Shown; course: NonNullable<Awaited<ReturnType<typeof db.get<'course'>>>>; files: FileRec[]; problems: Problem[]; problem: Problem; onAccount: () => void }) {
  const { file, marker } = problem, practice = isPractice(file)
  const linked = files.filter(f => f.forId === file.id)
  const solutions = linked.filter(f => f.category === 'solution'), hints = linked.filter(f => f.category === 'hint'), extras = linked.filter(f => f.category === 'supplement')
  const solution = solutions.find(f => f.mime === 'application/pdf') ?? solutions.find(isText) ?? null
  const starters = useMemo(() => startersOf(file, files), [file, files])
  const [tab, setTab] = useState('problem')
  // The lecture that belongs to this problem, unless another one was chosen.
  const plan = useLive(() => db.get('plan', course.id), ['plan'], [course.id]), [chosen, setChosen] = useState('')
  const lecture = plan && (plan.topics.find(t => t.id === chosen) ?? lectureTopics(plan.topics, problem, topicId)[0])
  // A phone shows one side at a time and starts with the problem.
  const phone = usePhone(), narrow = useNarrow() || phone, quota = useQuota(), [view, setView] = useState<View>('problem'), [menu, setMenu] = useState(false)
  const [left, setLeft] = useState<Surface | null>(null)
  const [right, setRight] = useState<Surface | null>(null)
  const [focus, setFocus] = useState<'left' | 'right'>('right')
  const [hist, setHist] = useState<Record<'left' | 'right', Hist>>({ left: { undo: false, redo: false }, right: { undo: false, redo: false } })
  const [ref, setRef] = useState<{ key: string; pages: PageSpec[] | null; note?: string }>({ key: '', pages: null })
  const [count, setCount] = useState(1)
  const [busy, setBusy] = useState<'' | 'check' | 'solve' | 'hint'>('')
  const [error, setError] = useState(''), [said, setSaid] = useState('')
  const progress = useLive(() => db.get('progress', problem.key), ['progress'], [problem.key])
  const checks = useLive(async () => (await db.list('check', course.id)).filter(c => c.problemId === problem.key).sort((a, b) => b.at - a.at), ['check'], [problem.key])
  const exams = useLive(async () => (await db.list('attempt', course.id)).filter(a => !a.deleted), ['attempt'], [course.id])
  const ai = useLive(() => db.get('aisolution', problem.key), ['aisolution'], [problem.key])
  const given = useLive(() => db.get('hint', problem.key), ['hint'], [problem.key])
  const [tip, setTip] = useState(false)
  const typed = useTyped(problem.key, `w:${problem.key}:`, true), { mode, setTyping } = typed, covered = mode !== 'pen'
  const typeset = useLive(async () => { const t = await db.get('typeset', problem.key); return t?.sha === file.sha && (!t.area || t.area === areaOf(file, problem.index)) ? t : undefined }, ['typeset'], [problem.key, file])
  useEffect(() => { void repairTexts(course.id).catch(() => {}) }, [course.id])
  const [original, setOriginal] = useState<boolean | null>(null)
  const [size, setSize] = useState(() => Number(localStorage.getItem('akademiq-text')) || 1)
  const writer = useWriter()
  const look = useLook()
  const { part, box, grip } = useSplitPane()

  const extra = extras.find(f => tab === 'x' + f.id)
  const answer = tab === 'solution' ? solution : tab === 'hint' ? hints[0] : null
  // A Markdown or text file that is shown in place of pages.
  const source = tab === 'problem' || tab === 'sheet' ? file : answer, plain = source && isText(source) ? source : null
  useEffect(() => {
    let live = true
    const key = `${problem.key}|${tab}|${file.sha}|${JSON.stringify(marker)}|${answer?.id}`
    const load = async (): Promise<{ pages: PageSpec[] | null; note?: string }> => {
      if (tab === 'problem') return { pages: await regionOf(file, problem.index) }
      if (tab === 'sheet') return { pages: await wholeFile(file) }
      if (extra) return { pages: extra.mime === 'application/pdf' ? await wholeFile(extra) : null }
      if (answer) {
        const own = await answerOf(problem, answer)
        return own ? { pages: own } : { pages: await wholeFile(answer), note: tab === 'hint' ? 'The hints skip this problem. Here is the whole file.' : 'This problem was not found in the solution. Here is the whole file.' }
      }
      return { pages: null }
    }
    load().then(r => { if (live) setRef({ key, ...r }) }, e => { if (live) setRef({ key, pages: null, note: e.message }) })
    return () => { live = false }
  }, [tab, file, problem, marker, answer, extra])

  // Writing pages: as many as were used, plus an empty one to continue on.
  const last = useRef(0)
  const recount = useCallback(async () => {
    let n = 0
    for (const i of await db.range('ink', `w:${problem.key}:`)) if (i.strokes.length) n = Math.max(n, Number(i.id.split(':').pop()) + 1)
    last.current = Math.max(last.current, n)
    setCount(c => Math.max(c, last.current + 1))
  }, [course.id, problem.key])
  useEffect(() => { const run = () => void recount().catch(() => {}); run(); return db.onChange((k, id) => { if (k === 'ink' && id.startsWith(`w:${problem.key}:`)) run() }) }, [recount, problem.key])
  const work = useMemo<PageSpec[]>(() => Array.from({ length: count }, (_, i) => ({ ...PAPER, key: workInk(problem.key, i) })), [count, problem.key])
  const note = useCallback((key: string) => {
    if (key.startsWith('w:')) { const n = Number(key.split(':').pop()) + 1; if (n > last.current) { last.current = n; setCount(c => Math.max(c, n + 1)) } }
    void db.get('progress', problem.key).then(p => { if (!p || p.status === 'open' || p.pages < last.current) void db.put('progress', { id: problem.key, courseId: course.id, status: p?.status === 'done' ? 'done' : 'started', pages: Math.max(1, last.current), at: Date.now() }) })
  }, [course.id, problem.key])

  const side = (phone ? view === 'problem' : focus === 'left') && left ? 'left' : 'right'
  const target = side === 'left' ? left : covered ? null : right
  const h = target ? hist[side] : { undo: false, redo: false }
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || /input|select|textarea/i.test((e.target as HTMLElement).tagName)) return
      if (e.key === 'z' && !e.shiftKey) { e.preventDefault(); target?.undo() } else if (e.key === 'y' || (e.key.toLowerCase() === 'z' && e.shiftKey)) { e.preventDefault(); target?.redo() }
    }
    addEventListener('keydown', key)
    return () => removeEventListener('keydown', key)
  }, [target])

  async function check() {
    setBusy('check'); setError(''); setSaid('')
    try { await checkWork(course, problem, work, solution); setTab('check'); setView('problem'); setSaid('Your work was checked') } catch (e) { setError(aiError(e)); if ((e as Error).message === 'signin') onAccount() }
    setBusy('')
  }
  const [making, setMaking] = useState(false)
  // Pictures, screenshots and recordings.
  const voices = voicesOf(files, problem.key).length, [snipping, setSnipping] = useState(false)
  const put = useCallback(async (b: Blob) => {
    setError(''); setSnipping(false)
    try {
      const pic = await addPicture(course.id, b)
      // The lasso holds the new picture, so that it can be moved right away.
      setTools({ tool: 'lasso' }); setTyping(false); setView('work')
      if (!right?.addPicture(pic.sha, pic.w, pic.h)) setError('Your paper is not ready yet. Try again in a moment.')
    } catch (e) { setError((e as Error).message === 'picture' ? 'This picture could not be opened. Try a JPEG or PNG.' : `The picture could not be saved. ${db.why(e)}`) }
  }, [course.id, right, setTyping])
  useEffect(() => {
    const paste = (e: ClipboardEvent) => { if (/input|textarea/i.test((e.target as HTMLElement)?.tagName ?? '')) return; const f = [...(e.clipboardData?.files ?? [])].find(f => f.type.startsWith('image/')); if (f) { e.preventDefault(); void put(f) } }
    addEventListener('paste', paste); return () => removeEventListener('paste', paste)
  }, [put])
  const record = () => { setTab('notes'); setView('problem'); void startRecording(course.id, problem.key) }
  const adding = (names?: boolean) => <AddButtons names={names} onPicture={b => { setMenu(false); void put(b) }} onSnip={() => { setMenu(false); setSnipping(true) }} onRecord={() => { setMenu(false); record() }} />
  const exportPdf = async () => {
    setMaking(true); setError('')
    try {
      const statement = practice ? [] : await regionOf(file, problem.index)
      const mine = await writtenPages(problem, work)
      await printPages(await pagesOf(statement, mine))
    } catch (e) { setError('The pages could not be prepared: ' + (e as Error).message) }
    setMaking(false)
  }
  // Another exercise of the same type. It is written on while this dialog is closed.
  const [similar, setSimilar] = useState(false), [variant, setVariant] = useState<Made>({ state: 'idle' }), vary = canVary(problem) && !course.archived
  const [asking, setAsking] = useState<'' | 'hint' | 'solve'>('')
  async function hint(by?: By, model?: string) {
    const who = by ?? route('hint')
    if (who === 'ask') { setTip(true); setAsking('hint'); return }
    setAsking(''); setBusy('hint'); setError(''); setTip(true)
    try { await askHint(course, problem, work, solution, who, model) } catch (e) { setError(aiError(e)); if ((e as Error).message === 'signin') onAccount(); if (!given?.list.length) setTip(false) }
    setBusy('')
  }
  async function solve(by?: By, model?: string) {
    const who = by ?? route('solve')
    if (who === 'ask') { setAsking('solve'); return }
    setAsking(''); setBusy('solve'); setError('')
    try { await writeSolution(course, problem, who, model) } catch (e) { setError(aiError(e)); if ((e as Error).message === 'signin') onAccount() }
    setBusy('')
  }
  // `looked`: the pages were read, so that "nothing written yet" is known and not only assumed.
  const [inked, setInked] = useState(0), [looked, setLooked] = useState(false)
  const ready = inked > 0 || !!typed.text.trim() || !!typed.code.trim(), sends = [inked && `${inked} written ${inked === 1 ? 'page' : 'pages'}`, typed.text.trim() && 'your typed answer', typed.code.trim() && 'your code'].filter(Boolean).join(' and ')
  const [sent, setSent] = useState<{ page: PageSpec; strokes: Stroke[] }[]>([])
  useEffect(() => { let live = true; const run = () => void writtenPages(problem, work).then(w => { if (live) { setInked(w.length); setSent(w); setLooked(true) } }, () => {}); run(); const off = db.onChange((k, id) => { if (k === 'ink' && (id.startsWith(`w:${problem.key}:`) || id.startsWith('p:'))) run() }); return () => { live = false; off() } }, [problem, work])
  // The newest check drew on the pages: its marks are drawn straight onto the problem page and onto the paper.
  // Every mark that was kept with its page stays there; older checks follow the pages as they were sent.
  const marked = useMemo(() => {
    const c = (checks ?? []).find(x => x.marks?.length && !x.exam)
    if (!c || !c.marks) return null
    const out: { key: string; band?: [number, number]; mark: CheckMark }[] = []
    for (const m of c.marks) {
      if (m.page) { out.push({ key: m.page, band: m.band, mark: m }); continue }
      const at = sent[m.image]
      if (at) out.push({ key: at.page.key, band: [at.page.y0 ?? 0, at.page.y1 ?? 1], mark: m })
    }
    return out.length ? out : null
  }, [checks, sent])
  useEffect(() => { left?.setOverlay(marked); right?.setOverlay(marked) }, [marked, left, right])

  const [wait, setWait] = useState(false)
  // Paused, finished or given up: the button comes back instead of waiting for nothing.
  useEffect(() => { if (!wait) return; let live = true; const t = setTimeout(() => void onItsWay(problem).then(on => { if (live && !on) setWait(false) }).catch(() => {}), 400); return () => { live = false; clearTimeout(t) } }, [wait, writer, problem])
  useEffect(() => { if (!practice && !isText(file) && typeset === undefined && backend.signedIn() && course.ai !== false) { const t = setTimeout(() => void preferNow(problem).then(on => { if (on) setWait(true) }), 900); return () => clearTimeout(t) } }, [typeset, problem, course.ai])
  const resize = (d: number) => { const n = Math.round((size + d) * 10) / 10; setSize(n); localStorage.setItem('akademiq-text', String(n)) }
  const at = problems.indexOf(problem), done = progress?.status === 'done'
  const finished = useLive(async () => new Set((await db.list('progress', course.id)).filter(p => p.status === 'done').map(p => p.id)), ['progress'], [course.id])
  // Where the last problem of the list leads: to one that is still open, else back.
  const open = at === problems.length - 1 && finished ? openAfter(problems, problem, finished, topicId ? undefined : files) : undefined
  const list = topicId ? `/c/${course.id}/t/${encodeURIComponent(topicId)}` : `/c/${course.id}/${file.category === 'exam' ? 'exams' : 'exercises'}`
  const home = pageOf(cameFrom() || list), leave = () => back(list, true), backTo = home.includes('/t/') ? 'Back to the topic' : home === `/c/${course.id}` ? 'Back to the course' : 'Back'
  const step = (p: Problem) => go(link(p, topicId && problems.includes(p) ? topicId : undefined), true), nameOf = (p: Problem) => `${p.file.id === file.id ? '' : shown.name(p.file) + ', '}${p.marker.label} ${shown.marker(p.file, p.marker)}`.trim()
  const next = at < problems.length - 1 ? null : open ? <button className="end" title={`Next open problem: ${nameOf(open)}`} aria-label={`Next open problem: ${nameOf(open)}`} onClick={() => step(open)}>{phone ? 'Next open problem' : 'Next open'}<Icon name="next" size={18} /></button> : finished && <button className="end" onClick={leave}>{backTo}</button>
  const tabs: [string, string][] = [['problem', 'Problem'], ...(practice || isText(file) ? [] : [['sheet', file.category === 'exam' ? 'Whole exam' : file.part ? 'Whole chapter' : 'Whole sheet'] as [string, string]]), ['solution', 'Solution'], ...(plan?.topics.length ? [['lecture', 'Lecture'] as [string, string]] : []), ['notes', voices ? `Voice notes (${voices})` : 'Voice notes'], ...(hints.length ? [['hint', 'Hints'] as [string, string]] : []), ...(checks?.length ? [['check', 'Check'] as [string, string]] : []), ...extras.map(f => ['x' + f.id, pretty(f.name)] as [string, string])]
  // The original decides what there is to read, the translation only how it reads.
  const read = useMemo(() => typeset && shown.typeset(typeset), [typeset, shown]), tongue = read !== typeset ? '@' + shown.lang : '', title = `${marker.label} ${shown.marker(file, marker)}`.trim()
  const both = !!course.side && !!shown.lang && !!read && (tab === 'problem' || tab === 'solution')
  const written = (tab === 'problem' && read?.text) || (tab === 'solution' && (practice || (solution && typeset?.solutionSha === solution.sha)) && read?.solution) || ''
  const reading = !!written && (practice || !(original ?? typeset!.doubt))
  const text = reading || !!plain || tab === 'check' || tab === 'lecture' || tab === 'notes' || (tab === 'solution' && !solution) || (extra && extra.mime !== 'application/pdf')
  const toggleHint = () => { if (tip) { setTip(false); setAsking('') } else if (given?.list.length) setTip(true); else void hint() }
  const markDone = () => { void db.put('progress', { id: problem.key, courseId: course.id, status: done ? 'started' : 'done', pages: progress?.pages ?? 0, at: Date.now() }); syncSoon() }
  // Paper first on a phone: while nothing is written or typed yet, what someone with real paper needs is at the thumb.
  const paperFirst = phone && view === 'problem' && (tab === 'problem' || tab === 'sheet' || tab === 'solution') && looked && typed.loaded && !ready
  const camera = useRef<HTMLInputElement>(null), finger = useTools().finger
  // The tools for the problem page make room for it, unless they are in use.
  const tooled = view === 'work' ? !covered : !text && (!paperFirst || finger || h.undo || h.redo)
  const undoing = { canUndo: h.undo, canRedo: h.redo, onUndo: () => target?.undo(), onRedo: () => target?.redo() }
  const sizes = <Segmented><Button aria-label="Smaller text" disabled={size <= 0.8} onClick={() => resize(-0.1)}>A−</Button><Button aria-label="Larger text" disabled={size >= 1.7} onClick={() => resize(0.1)}>A+</Button></Segmented>
  const easier = <Button variant="text" aria-pressed={!!look.easier} title="Bigger text, more space between the lines" onClick={() => setLook({ easier: !look.easier })}>Easier</Button>
  // For the study coach: what helped with this problem, and how long it was worked on.
  const solved = tab === 'solution' && (practice ? !!written : !!solution || !!ai)
  useEffect(() => { if (solved) evidence(course.id, problem.key, 'see') }, [solved, course.id, problem.key])
  useEffect(() => countUse(s => evidence(course.id, problem.key, 'sec', s)), [course.id, problem.key])
  const tips = tip && <Tips list={given?.list ?? []} busy={busy === 'hint'} blocked={!!busy} onAsk={() => void hint()} onClose={() => { setTip(false); setAsking('') }} ask={asking === 'hint' && <Which device={inked ? 'Works offline. Cannot see your handwriting.' : 'Works offline. Knows less.'} onPick={(by, model) => void hint(by, model)} />} />
  return <main className={'study' + (phone ? ' phone' : '')}>
    <header className="bar">
      <HomeButton alone />
      <IconButton label={backTo} icon="back" onClick={leave} />
      <div className="where"><h1>{title || shown.name(file)}</h1><span>{practice && 'AI practice, '}{marker.level && LEVELS[marker.level] && `${LEVELS[marker.level].name.toLowerCase()}, `}{shown.name(file)}{marker.points ? `, ${marker.points} ${marker.points === 1 ? 'point' : 'points'}` : ''}</span><SavedMark /></div>
      {!phone && <>
      <IconButton label="Previous problem" icon="back" disabled={at < 1} onClick={() => step(problems[at - 1])} />
      <span className="pos" title={topicId ? 'Problems of this topic' : 'Problems of this sheet'}>{at + 1} / {problems.length}</span>
      {next ?? <IconButton label="Next problem" icon="next" disabled={at >= problems.length - 1} onClick={() => step(problems[at + 1])} />}
      {!narrow && <><button className={'done' + (done ? ' on' : '')} aria-pressed={done} onClick={markDone}><Icon name="check" size={18} />{done ? 'Done' : 'Mark done'}</button>
      <ThemeButton /><QuotaPill /></>}
      <button className="hint-button" aria-pressed={tip} disabled={!!busy} title="Only the next small step, never the solution" onClick={toggleHint}><Icon name="bulb" size={18} /><span>Hint</span></button>
      {vary && !narrow && <Button className="similar-button" aria-label="Similar" aria-haspopup="dialog" title="The same type of exercise with other numbers, to solve on your own" onClick={() => setSimilar(true)}><Icon name="shuffle" size={18} /><span>Similar</span></Button>}</>}
      {!phone && !practice && !isText(file) && <IconButton label={making ? 'Preparing the PDF' : 'Export as PDF'} hint={making ? undefined : 'Export with your work as PDF'} icon="pdf" aria-busy={making} disabled={making} onClick={() => void exportPdf()} />}
      <RecordingNow />
      <AkaButton courseId={course.id} />
      {!phone &&       <Button variant="primary" disabled={!!busy || !ready} title={ready ? `Sends ${sends}` : 'Write or type something first'} onClick={() => void check()}>{busy === 'check' ? 'Checking' : 'Check my work'}</Button>}
      {narrow && <IconButton label="More" icon="more" onClick={() => setMenu(true)} />}
    </header>
    {!phone && <Toolbar {...undoing} onFit={() => { left?.fit(); right?.fit() }} extra={adding()} />}
    <div role="status">{error ? <Notice error>{error}<Button variant="text" onClick={() => setError('')}>Close</Button></Notice> : busy ? <span className="unseen">{busy === 'check' ? 'Checking your work' : busy === 'hint' ? 'Thinking of a hint' : 'Writing the solution'}</span> : said && <span className="unseen">{said}</span>}</div>
    {!similar && variant.state !== 'idle' && <div role="status"><Notice error={variant.state === 'failed'}>{variant.state === 'busy' ? 'AI is writing a similar exercise. You can go on here.' : variant.state === 'failed' ? variant.error : 'Your similar exercise is ready.'}{variant.state === 'ready' && <Button variant="primary" onClick={() => go(link(variant.problem))}>Open it</Button>}{variant.state !== 'busy' && <Button variant="text" onClick={() => setVariant({ state: 'idle' })}>Close</Button>}</Notice></div>}
    <div className="panes" ref={box}>
      <section className={'pane' + (phone && view === 'work' ? ' off' : '')} style={{ flexBasis: `${part}%` }}>
        <nav className="pane-tabs" aria-label="What to show next to the paper">{tabs.map(([k, name]) => <Button key={k} aria-pressed={tab === k} onClick={() => setTab(k)}>{name}</Button>)}</nav>
        {(!phone || !written || (typeset!.doubt && !practice)) && (written || (tab === 'problem' && !practice && !plain && backend.signedIn())) && <div className="pane-tools">{written ? <>{!practice && <Segmented><Button aria-pressed={reading} onClick={() => setOriginal(false)}>Text</Button><Button aria-pressed={!reading} onClick={() => setOriginal(true)}>Original</Button></Segmented>}{reading && !phone && easier}{reading && !phone && sizes}{!phone && <LanguageButton course={course} />}{shown.lang && !tongue && <span className="fine">Not translated yet.</span>}{typeset!.doubt && <span className="fine">The text may be incomplete. Compare it with the original.</span>}</> : <><span className="fine">Original page.</span><Button variant="text" disabled={wait} onClick={() => { setWait(true); void writeNow(problem) }}>{wait ? writer.until ? writer.note : 'Typesetting this sheet' : 'Show as text'}</Button></>}</div>}
        {problem.index < 0 && !file.whole && file.mime === 'application/pdf' && tab === 'problem' && <Apart file={file} />}
        {reading && !both && <div className="read" dir={isRtl(shown.lang) ? 'rtl' : undefined} style={{ fontSize: `${size}rem` }}>{practice && tab === 'solution' && <p className="unofficial">Written by AI. It may contain mistakes.</p>}<Explain key={tab} place={`${problem.key}/${tab}${tongue}`} where={{ courseId: course.id, title, problem: tab === 'problem' }} edit={course.archived ? undefined : { kind: 'typeset', part: tab === 'problem' ? 'text' : 'solution', id: problem.key, courseId: course.id, lang: tongue ? shown.lang : undefined, title, exact: tab === 'problem' || !practice }}><Content text={written} images={typeset!.images} course={course.id} edit={!course.archived} /></Explain></div>}
        {reading && both && <div className="read both" style={{ fontSize: `${size}rem` }}><table><tbody>{zipTexts(tab === 'problem' ? typeset!.text : typeset!.solution, written).map(([p, t], i) => <tr key={i}><td><Rich text={p} /></td><td dir={isRtl(shown.lang) ? 'rtl' : undefined}>{t ? <Rich text={t} /> : null}</td></tr>)}</tbody></table></div>}
        {practice && tab === 'problem' && typeset?.result && <ResultCheck course={course} problem={problem} result={typeset.result} />}
        {plain && <TextFile key={plain.sha} file={plain} size={size} />}
        {ref.note && !text && <p className="pane-note">{ref.note}</p>}
        {!text && practice && <div className="read"><p>This problem is still syncing to this device.</p></div>}
        {!text && !practice && <Board label={tab === 'solution' ? 'Pages of the solution' : 'Pages of the sheet. You can write on them'} pages={ref.pages} resetKey={ref.key} courseId={course.id} onReady={setLeft} onFocus={() => setFocus('left')} onHistory={v => setHist(x => ({ ...x, left: v }))} onWrote={tab === 'problem' ? note : undefined} />}
        {tab === 'notes' && <NotesPane course={course} problem={problem.key} title={title} />}
        {tab === 'lecture' && plan && <Lecture course={course} plan={plan} shown={shown} topic={lecture} size={size} onTopic={setChosen} tools={!phone && <>{easier}{sizes}<LanguageButton course={course} /></>} />}
        {tab === 'check' && <Explain place={`${problem.key}/check`} where={{ courseId: course.id, title: `${marker.label} ${marker.title}` }}><Checks list={checks ?? []} points={marker.points} marker={marker.id} exams={exams ?? []} /></Explain>}
        {!reading && !practice && tab === 'solution' && !solution && <NoSolution ai={ai} busy={busy === 'solve'} blocked={!!busy} onAgain={how => void solve(how.by, how.model)} onAsk={() => void solve()} ask={asking === 'solve' && <Which device="Works offline. Often makes mistakes in longer problems." onPick={(by, model) => void solve(by, model)} />} />}
        {extra && extra.mime !== 'application/pdf' && <OtherFile file={extra} />}
        {!phone && tips}
      </section>
      {!phone && grip}
      <section className={'pane work' + (phone && view === 'problem' ? ' off' : '')} onDragOver={e => { if (e.dataTransfer.types.includes('Files')) e.preventDefault() }} onDrop={e => { const f = [...e.dataTransfer.files].find(f => f.type.startsWith('image/')); if (f) { e.preventDefault(); void put(f) } }}>
        <WorkHead answer={typed} inked={inked > 0} coding />
        <div className={'work-body' + (covered ? ' typing' : '')}><Board label="Your paper" pages={work} resetKey={problem.key} courseId={course.id} onReady={setRight} onFocus={() => setFocus('right')} onHistory={v => setHist(x => ({ ...x, right: v }))} onWrote={note} />
          {mode === 'type' && <TypedAnswer key={typed.id} answer={typed} courseId={course.id} onWrote={() => note('typed')} />}
          {mode === 'code' && <Suspense fallback={<div className="typed" />}><CodeAnswer key={typed.id} answer={typed} courseId={course.id} starters={starters} onWrote={() => note('code')} /></Suspense>}</div></section>
      {phone && tips}
    </div>
    {phone && <PhoneBottom view={view} onView={setView} tools={<>{paperFirst && <PaperBar hint={tip} solution={tab === 'solution'} done={done} busy={!!busy} onSnap={() => camera.current?.click()} onHint={toggleHint} onSolution={() => setTab(tab === 'solution' ? 'problem' : 'solution')} onDone={markDone} />}{tooled && <PhoneTools paper={view === 'work'} {...undoing} onFit={() => target?.fit()} />}</>}>
      {!paperFirst && <IconButton className="hint-icon" label="Hint" icon="bulb" aria-pressed={tip} disabled={!!busy} onClick={toggleHint} />}
      <Button variant="primary" disabled={!!busy || !ready} onClick={() => void check()}>{busy === 'check' ? 'Checking' : 'Check'}</Button></PhoneBottom>}
    {phone && <input ref={camera} type="file" accept="image/*" capture="environment" hidden aria-label="Photo of your paper" onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void put(f) }} />}
    {snipping && <Snipper onClose={() => setSnipping(false)} onPaper={b => void put(b)} />}
    {similar && <Similar course={course} problem={problem} files={files} solution={solution} finished={finished} name={nameOf} made={variant} onMade={setVariant} onAccount={onAccount} onClose={() => setSimilar(false)} />}
    {menu && <Dialog title={title} onClose={() => setMenu(false)}>
      {phone && <div className="menu-step"><Button aria-label="Previous problem" disabled={at < 1} onClick={() => step(problems[at - 1])}><Icon name="back" size={18} />Previous</Button><span className="pos">{at + 1} of {problems.length}</span>{next ?? <Button aria-label="Next problem" disabled={at >= problems.length - 1} onClick={() => step(problems[at + 1])}>Next<Icon name="next" size={18} /></Button>}</div>}
      <Button onClick={() => { markDone(); setMenu(false) }}><Icon name="check" size={18} />{done ? 'Not done yet' : 'Mark done'}</Button>
      {vary && <Button onClick={() => { setMenu(false); setSimilar(true) }}><Icon name="shuffle" size={18} />Similar exercise</Button>}
      {written && !practice && <Button onClick={() => { setOriginal(reading); setView('problem'); setMenu(false) }}>{reading ? 'Show the original page' : 'Show as text'}</Button>}
      {!practice && !isText(file) && <Button onClick={() => { setMenu(false); void exportPdf() }}><Icon name="pdf" size={18} />Export with your work as PDF</Button>}
      {phone && adding(true)}
      {quota && <div className="menu-step"><span>Cloud AI today</span><QuotaPill /></div>}
      <div className="menu-step"><span>Language</span><LanguageButton course={course} /></div>
      {(reading || plain || tab === 'lecture') && <div className="menu-step"><span>Text size</span>{sizes}</div>}
      <Looks />
    </Dialog>}
  </main>
}

/** A task or solution that is a Markdown or text file. */
function TextFile({ file, size }: { file: FileRec; size: number }) {
  const [state, setState] = useState<{ text?: string; error?: string }>({})
  useEffect(() => { let live = true; openFile(file.sha).then(b => b.text()).then(text => { if (live) setState({ text }) }, e => { if (live) setState({ error: e.message }) }); return () => { live = false } }, [file.sha])
  return <div className="read" style={{ fontSize: `${size}rem` }}>{state.error ? <p className="bad">{state.error}</p> : state.text === undefined ? <p>Opening</p> : isMarkdown(file.name) ? <Rich text={state.text} /> : <pre>{state.text}</pre>}</div>
}

/** The result of a problem written on the device, checked by calculation instead of by AI. */
function ResultCheck({ course, problem, result }: { course: CourseRec; problem: Problem; result: string }) {
  const [given, setGiven] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [said, setSaid] = useState('')
  const check = async () => {
    setBusy(true); setError(''); setSaid('')
    try { const r = await checkResultWork(course, problem, given); setSaid(r.summary) } catch (e) { setError((e as Error).message === 'notanumber' ? 'Enter the result as a number, a fraction or a formula of numbers, like 3/4 or 12.5.' : 'The result of this problem could not be checked.') }
    setBusy(false)
  }
  return <form className="result-check" onSubmit={e => { e.preventDefault(); void check() }}>
    <Row><input inputMode="decimal" aria-label="Your result" placeholder="Like 3/4 or 12.5" maxLength={60} value={given} onChange={e => setGiven(e.target.value)} /><Button disabled={busy || !given.trim()}>{busy ? 'Checking' : 'Check the result'}</Button></Row>
    {said && <p className={said === 'The result is right.' ? 'good' : 'bad'} role="status"><Rich inline text={said} /></p>}
    {error && <p className="bad" role="alert">{error}</p>}
    <p className="fine">The result is checked by calculation, without AI. The whole solution is on the “Solution” tab.</p>
  </form>
}

/** Shown when a sheet counts as one problem. */
function Apart({ file }: { file: FileRec }) {
  const [busy, setBusy] = useState(false), [note, setNote] = useState('')
  const find = async () => { setBusy(true); setNote(''); try { if (await separate(file.id, backend.signedIn())) go(`/c/${file.courseId}/p/${file.id}`, true); else setNote('No single problems were found.') } catch (e) { setNote(aiError(e)) } setBusy(false) }
  return <div className="pane-note apart-note"><span>{note || 'This sheet is not separated into problems.'}</span><Button disabled={busy} onClick={() => void find()}>{busy ? 'Looking for problems' : 'Separate them'}</Button><a href={`#/c/${file.courseId}/split/${file.id}`}>By hand</a></div>
}

/** The hints for this problem, below it, so that problem, hint and work are visible together. */
function Tips({ list, busy, blocked, onAsk, onClose, ask }: { ask: React.ReactNode; list: HintRec['list']; busy: boolean; blocked: boolean; onAsk: () => void; onClose: () => void }) {
  const [i, setI] = useState(list.length - 1)
  useEffect(() => setI(list.length - 1), [list.length])
  const h = list[Math.min(i, list.length - 1)], swipe = useSwipeDown(onClose)
  return <aside className="tips" aria-label="Hints">
    <header {...swipe}><Icon name="bulb" size={18} /><b>Hint{list.length > 1 ? ` ${i + 1} of ${list.length}` : ''}</b>
      {list.length > 1 && <><IconButton label="Earlier hint" icon="back" size={18} disabled={i < 1} onClick={() => setI(i - 1)} /><IconButton label="Later hint" icon="next" size={18} disabled={i >= list.length - 1} onClick={() => setI(i + 1)} /></>}
      <span className="grow" /><IconButton label="Close hints" icon="close" size={18} onClick={onClose} /></header>
    <div className="tip-text" aria-live="polite">{busy ? <p>Thinking of a hint</p> : ask || (h && <Rich text={h.text} />)}</div>
    {!busy && !ask && <footer><Button disabled={blocked} onClick={onAsk}>Another hint</Button><span className="fine">{h?.model.startsWith('device:') ? 'From an AI on a device, without your handwriting. Often wrong.' : <>Uses one AI request<Left before=", " />. Hints can be wrong.</>}</span></footer>}
  </aside>
}

function Checks({ list, points, marker, exams }: { list: CheckRec[]; points: number | null; marker: string; exams: AttemptRec[] }) {
  const [i, setI] = useState(0)
  useEffect(() => setI(0), [list.length])
  const c = list[i]
  if (!c) return null
  // An exam knows its exact points, a check only its place on the scale to 5.
  const of = (x: CheckRec) => { const r = inPoints(x.score, points), m = x.exam && r.of === points ? exams.find(a => a.id === x.exam)?.marks[marker] : undefined; return m ? { ...r, got: m.points } : r }, r = of(c)
  return <div className="read">
    <div className="verdict">{r.of <= 10 && Number.isInteger(r.of) && <ScoreStrip score={r.got} of={r.of} big />}<div><p className="score">{r.got} of {r.of} points</p><Rich text={c.summary} /></div></div>
    {c.marks?.length && !c.exam && <p className="fine">The notes of this check are written on your pages, at the line they are about: red with a cross where something is wrong, green with a tick where it is right.</p>}
    {c.good.length > 0 && <section><h3>What is good</h3><ul className="goods">{c.good.map((g, n) => <li key={n}><Rich inline text={g} /></li>)}</ul></section>}
    {c.wrong.length > 0 && <section><h3>What to fix</h3><ol className="wrongs">{c.wrong.map((w, n) => <li key={n}><Rich text={w.what} />{w.fix && <div className="fix"><Rich text={w.fix} /></div>}</li>)}</ol></section>}
    <p className="fine">{c.official ? 'Compared with the official solution.' : 'There is no official solution, so the AI judged on its own.'} AI feedback can be wrong. Model: {c.model}</p>
    {c.exam && <p><a href={`#/c/${c.courseId}/a/${c.exam}`}>This was written in exam mode. Open that exam</a></p>}
    {list.length > 1 && <section><h3>Earlier checks</h3><div className="chips">{list.map((x, n) => <button key={x.id} className="chip" aria-pressed={n === i} onClick={() => setI(n)}>{new Date(x.at).toLocaleDateString()} <i>{of(x).got}/{of(x).of}</i></button>)}</div></section>}
  </div>
}

function NoSolution({ ai, busy, blocked, onAsk, onAgain, ask }: { onAgain: (how: How) => void; ask: React.ReactNode; ai?: AiSolutionRec; busy: boolean; blocked: boolean; onAsk: () => void }) {
  if (ai) return <div className="read"><p className="unofficial">Unofficial solution, written by AI. It may contain mistakes.</p><Explain place={`${ai.id}/ai`} where={{ courseId: ai.courseId, title: 'Solution' }} edit={{ kind: 'aisolution', id: ai.id, courseId: ai.courseId, title: 'Solution' }}><Rich text={ai.text} /></Explain><p className="fine">Model: {modelName(ai.model)}</p><PickModel verb="Write it again" busy={busy || blocked} note="The new solution replaces this one." onPick={onAgain} /></div>
  return <div className="read"><h3>No official solution</h3><p>This course has none for this problem. The AI can write one for you, and it will be marked as unofficial.<Left before=" AI requests: " /></p>{ask || <Button variant="primary" disabled={blocked} onClick={onAsk}>{busy ? 'Writing the solution' : 'Write a solution with AI'}</Button>}</div>
}
