import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { canRun, localState, onLocal } from '../lib/local'
import { PASTE } from '../lib/own'
import { awakeFor } from '../lib/awake'
import { ApiError, backend } from '../lib/backend'
import { chaptersFromText, outlineOf, toChapters, topicsOf, type Chapter } from '../lib/book'
import { aiError } from '../lib/check'
import { guessLang } from '../lib/classify'
import { addChapters, addSites, addSources, chapterExercises, createCourse, sourceId, LEVELS, suggestForPapers, suggestForSites, suggestHere, suggestTopics, type Level, type PaperFile, type Room, type SIZES } from '../lib/create'
import * as db from '../lib/db'
import type { DraftTopic } from '../lib/parse'
import { loadPdf, type Pdf } from '../lib/pdf'
import { readText } from '../lib/pdftext'
import type { DocText } from '../lib/split'
import { openFile } from '../lib/sync'
import type { CourseRec, FileRec, PlanRec } from '../lib/types'
import { address, readLinks, splitLinks, type Link } from '../lib/links'
import { clock, forgetWatched, LONGEST, PIECE, piecesOf, readLength, VIDEO, videoBlob, videoDoc, watch, watchAt, type VideoInfo } from '../lib/video'
import { MAX_SITES, readSite } from '../lib/web'
import { go, useLive } from './hooks'
import { HomeButton } from './Main'
import { detailOf, PickDetail, usualDetail, type Detail } from './Length'
import { DEPTHS } from '../lib/depth'
import { howOfPick, ModelSelect } from './Which'
import { Button, Check, Icon, IconButton, Meter, Notice, Row, Stack } from './kit'

const mb = (n: number) => `${Math.max(1, Math.round(n / 1024 ** 2))} MB`
const plainName = (s: string) => s.replace(/\.pdf$/i, '').replace(/_+/g, ' ').trim()
type Lang = 'de' | 'en'

export function Page({ title, busy, part, back, children }: { title: string; busy?: string; /** How much of it is done, if that is known. */ part?: number; back?: string; children: ReactNode }) {
  return <main className="course">
    <header className="bar"><HomeButton disabled={!!busy} />{back && <IconButton label="Back to the course" icon="back" disabled={!!busy} onClick={() => go(back)} />}</header>
    <div className="course-in narrow new"><h1>{title}</h1>{busy ? <div role="status" className="stack"><Meter working percent={part === undefined ? undefined : Math.max(2, part * 100)} /><p>{busy}</p><p className="fine">Keep akademiq open until this finishes.</p></div> : children}</div>
  </main>
}
/** These courses need AI, so an account comes first. Also says if there is room for one more course. */
function useRoom() {
  const [room, setRoom] = useState<Room | null>(null)
  useEffect(() => { if (backend.signedIn()) backend.limits().then(setRoom, () => {}) }, [])
  const have = useLive(async () => (await db.list('course')).filter(c => !c.deleted).length, ['course'], []) ?? 0
  return { room, full: !!room && Math.max(have, room.used.courses) >= room.limit.courses, free: room ? Math.max(0, room.limit.bytes - room.used.bytes) : Infinity }
}
const Full = ({ room }: { room: Room | null }) => <Notice as="p">Your account has room for {room!.limit.courses} {room!.limit.courses === 1 ? 'course' : 'courses'}. Delete one to create another.</Notice>
export const NeedAccount = ({ onAccount, children }: { onAccount: () => void; children?: ReactNode }) => <Notice as="section"><span>{children ?? 'AI writes this course, so you need an account.'}</span><Button variant="primary" onClick={onAccount}>Sign in</Button></Notice>

function LevelAndLang({ level, onLevel, lang, onLang }: { level: Level; onLevel: (l: Level) => void; lang: Lang; onLang: (l: Lang) => void }) {
  return <div className="pair"><label>Your level<select value={level} onChange={e => onLevel(e.target.value as Level)}>{LEVELS.map(l => <option key={l}>{l}</option>)}</select></label>
    <label>Language of the course<select value={lang} onChange={e => onLang(e.target.value as Lang)}><option value="en">English</option><option value="de">German</option></select></label></div>
}

/** The suggested topics. Nothing is written before the person agrees with them. */
function Outline({ topics, onChange, places, films }: { topics: DraftTopic[]; onChange: (t: DraftTopic[]) => void; places?: string[]; /** The notes of the videos among them: these have times instead of pages. */ films?: (DocText | null)[] }) {
  const set = (i: number, t: Partial<DraftTopic>) => onChange(topics.map((x, n) => (n === i ? { ...x, ...t } : x)))
  const move = (i: number, d: number) => { const t = [...topics]; t.splice(i + d, 0, ...t.splice(i, 1)); onChange(t) }
  return <section><h2>Topics</h2><p className="fine">Rename, remove or reorder them. AI only writes what is on this list.</p>
    <ol className="outline">{topics.map((t, i) => <li key={i}><span className="no">{i + 1}</span>
      <div><input aria-label={`Topic ${i + 1}`} value={t.title} onChange={e => set(i, { title: e.target.value })} />{(t.summary || t.pages.length > 0) && <p className="fine">{t.summary && t.pages.length ? t.summary.replace(/([^.!?…])$/, '$1.') : t.summary}{t.pages.map((p, n) => <span key={n}>{n || t.summary ? ' ' : ''}{places && places.length > 1 ? `${places[p.file]}, ` : ''}{films?.[p.file] ? `${places!.length > 1 ? 'from' : 'From'} ${films[p.file]!.lines.find(l => l.page === p.from)?.text.split(' ')[0]}.` : `${places && places.length > 1 ? 'p' : 'P'}${p.from === p.to ? `age ${p.from}` : `ages ${p.from} to ${p.to}`}.`}</span>)}</p>}</div>
      <span className="moves"><IconButton label="Move up" icon="up" size={18} type="button" disabled={!i} onClick={() => move(i, -1)} /><IconButton label="Move down" icon="down" size={18} type="button" disabled={i === topics.length - 1} onClick={() => move(i, 1)} /><IconButton label={`Remove ${t.title || 'topic'}`} icon="close" size={18} type="button" onClick={() => onChange(topics.filter((_, n) => n !== i))} /></span></li>)}</ol>
    {!places && <Button type="button" onClick={() => onChange([...topics, { title: '', summary: '', pages: [] }])}><Icon name="plus" size={18} />Add topic</Button>}
  </section>
}
function Finish({ detail, onDetail, model, onModel, cloudOnly, device, topics, practice, onPractice, extra = 0, blocked, error, label = 'Create course', onGo }: { detail?: Detail; onDetail?: (d: Detail) => void; model?: string; onModel?: (m: string) => void; cloudOnly?: boolean; topics: number; practice: boolean; onPractice?: (v: boolean) => void; device?: boolean; extra?: number; blocked: boolean; error: string; label?: string; onGo: () => void }) {
  const n = topics * ((detail ? DEPTHS[detail.depth].requests : 1) + (practice ? 1 : 0)) + extra, own = !!model && (model === PASTE || model.startsWith('own:'))
  return <>
    {detail && onDetail && <PickDetail value={detail} onChange={onDetail} />}
    {onModel && <ModelSelect value={model ?? ''} onChange={onModel} kind="writes" cloudOnly={cloudOnly} />}
    {onPractice && <Check checked={practice} onChange={e => onPractice(e.target.checked)}><span>Add 5 practice problems with solutions to every topic. AI makes them, and they are marked as such.</span></Check>}
    <p className="fine">{device ? 'Uses none of your AI requests. The AI on this device writes while akademiq is open and the screen is on, one topic after the other.' : own ? 'AI writes while akademiq is open, and you can start with the first topic as soon as it is there.' : <>Needs about {n} AI {n === 1 ? 'request' : 'requests'}. AI writes while akademiq is open, and you can start with the first topic as soon as it is there.</>}</p>
    {error && <p className="bad" role="alert">{error}</p>}
    <Button variant="primary" disabled={blocked || !topics} onClick={onGo}>{label}</Button>
  </>
}
const problemOf = (e: unknown) => (e instanceof Error && e.name === 'QuotaExceededError' ? 'This device has too little free space for these files.' : e instanceof Error && e.message === 'no topics' ? 'AI did not find a good list of topics. Try again, or describe it differently.' : aiError(e))
const named = (t: DraftTopic[]) => t.filter(x => x.title.trim()).map(x => ({ ...x, title: x.title.trim() }))

export function TopicCourse({ onAccount }: { onAccount: () => void }) {
  const [what, setWhat] = useState(''), [syllabus, setSyllabus] = useState(''), [level, setLevel] = useState<Level>('Bachelor'), [size, setSize] = useState<keyof typeof SIZES>('normal'), [lang, setLang] = useState<Lang>('en')
  const [plan, setPlan] = useState<{ title: string; topics: DraftTopic[] } | null>(null), [practice, setPractice] = useState(true), [detail, setDetail] = useState(usualDetail), [busy, setBusy] = useState(''), [error, setError] = useState('')
  const { room, full } = useRoom(), here = useSyncExternalStore(onLocal, localState), [model, setModel] = useState(''), [can, setCan] = useState(false)
  const how = howOfPick(model), by = how.by === 'device' && !!here.size
  const pickModel = (m: string) => { setModel(m); if (m === 'device' && size === 'deep') setSize('normal') }
  useEffect(() => { canRun().then(setCan, () => {}) }, [])
  const suggest = async () => { setBusy(by ? 'The AI on this device is planning the topics' : 'AI is planning the topics'); setError(''); try { setPlan(await (by ? suggestHere(what, syllabus, level, size, lang) : suggestTopics(what, syllabus, level, size, lang, how.model))) } catch (e) { setError(problemOf(e)) } setBusy('') }
  const create = async () => { setBusy('Creating the course'); try { go(`/c/${await createCourse({ title: plan!.title, lang, level, notes: syllabus.trim().slice(0, 4000), from: 'topic', practice: practice && !by, ...(by ? { by: 'device' as const } : detail), ...(how.model ? { model: how.model } : {}), topics: named(plan!.topics), files: [] })}`, true) } catch (e) { setError(problemOf(e)); setBusy('') } }
  return <Page title="Course from a topic" busy={busy}>{!backend.signedIn() ? <NeedAccount onAccount={onAccount} /> : full ? <Full room={room} /> : !plan ? <Stack as="form" onSubmit={e => { e.preventDefault(); void suggest() }}>
    <label>What do you want to learn?<input autoFocus required={!syllabus.trim()} maxLength={200} value={what} onChange={e => setWhat(e.target.value)} placeholder="For example Kalman filters" /></label>
    <label>Syllabus or list of topics<textarea rows={5} value={syllabus} onChange={e => setSyllabus(e.target.value)} placeholder="Optional: paste a module description or what the exam covers" /><small>If you paste one, the course covers exactly that.</small></label>
    <LevelAndLang level={level} onLevel={setLevel} lang={lang} onLang={setLang} />
    {!syllabus.trim() && <label>Number of topics<select value={size} onChange={e => setSize(e.target.value as keyof typeof SIZES)}><option value="short">Few, about 4</option><option value="normal">Normal, about 8</option>{!by && <option value="deep">Many, about 14</option>}</select></label>}
    <ModelSelect value={model} onChange={pickModel} kind="writes" />
    {!here.size && can && <p className="fine">A small AI on this device can write courses too, without using your requests. <a href="#/settings">Turn one on in the settings</a></p>}
    <p className="fine">The text is based on Wikipedia{by ? '' : ' and arXiv'} where {by ? 'it fits' : 'they fit'}, with links to check. You see the topics before anything is written.</p>
    {error && <p className="bad" role="alert">{error}</p>}
    <Button variant="primary">Suggest topics</Button></Stack>
    : <><label>Course name<input value={plan.title} onChange={e => setPlan({ ...plan, title: e.target.value })} /></label><Outline topics={plan.topics} onChange={topics => setPlan({ ...plan, topics })} />
      <Finish device={by} detail={by ? undefined : detail} onDetail={setDetail} model={model} onModel={pickModel} topics={named(plan.topics).length} practice={practice && !by} onPractice={by ? undefined : setPractice} blocked={false} error={error} onGo={() => void create()} /><Button variant="text" className="start" onClick={() => setPlan(null)}>Change what I entered</Button></>}</Page>
}

type Entry = { key: string } & ({ kind: 'paper'; paper: PaperFile } | { kind: 'video'; info: VideoInfo; notes?: PaperFile } | { kind: 'site'; url: string; title: string; text: string })
const nameOf = (x: Entry) => (x.kind === 'video' ? x.info.title : x.kind === 'paper' ? x.paper.name : x.title)
const linkError = (e: unknown, kind: 'arxiv' | 'youtube') => {
  const m = e instanceof ApiError ? e.message : ''
  if (kind === 'youtube') return m === 'novideo' ? 'YouTube does not show this video to everyone. It has to be public.' : 'YouTube could not be reached. Try again in a moment.'
  return m === 'nopaper' ? 'This paper is not on arXiv. Check the address.' : 'This paper could not be loaded from arXiv. Download the PDF there and add it as a file.'
}
/** A course from addresses: YouTube videos and arXiv papers, all through one field. With `courseId` they are added to a course that exists. `links` are those from the inbox: they are looked up at once, but nothing is made before the person agrees. */
export function LinkCourse({ onAccount, courseId, links: given }: { onAccount: () => void; courseId?: string; links?: string }) {
  const [items, setItems] = useState<Entry[]>([]), [link, setLink] = useState(''), [level, setLevel] = useState<Level>('Bachelor'), [lang, setLang] = useState<Lang>('en'), [lengths, setLengths] = useState<Record<string, string>>({})
  const [plan, setPlan] = useState<{ title: string; topics: DraftTopic[]; files: PaperFile[] } | null>(null), [practice, setPractice] = useState(false), [detail, setDetail] = useState(usualDetail), [model, setModel] = useState(''), [busy, setBusy] = useState(''), [part, setPart] = useState<number | undefined>(), [error, setError] = useState('')
  const how = howOfPick(model)
  const pick = useRef<HTMLInputElement>(null), { room, full, free } = useRoom()
  const own = useLive(async () => ({ course: courseId ? await db.get('course', courseId) : undefined, files: courseId ? (await db.list('file', courseId)).filter(f => !f.deleted).map(f => f.id) : [] }), ['course', 'file'], [courseId])
  const papers = items.flatMap(x => (x.kind === 'paper' ? [x.paper] : [])), videos = items.flatMap(x => (x.kind === 'video' ? [x] : [])), sites = items.flatMap(x => (x.kind === 'site' ? [x] : [])), size = papers.reduce((n, p) => n + p.blob.size, 0)
  const lengthOf = (v: VideoInfo) => v.seconds || readLength(lengths[v.id] ?? ''), requests = videos.reduce((n, v) => n + (v.notes ? 0 : piecesOf(lengthOf(v.info)).length), 0)
  const tooLong = videos.find(v => lengthOf(v.info) > LONGEST), open = videos.some(v => !lengthOf(v.info))
  async function paperOf(name: string, blob: Blob): Promise<PaperFile> { const pdf = await loadPdf(blob); try { return { name, blob, doc: await readText(pdf, 120) } } finally { void pdf.loadingTask.destroy() } }
  const put = (e: Entry) => setItems(l => (l.some(x => x.key === e.key) ? l : [...l, e]))
  const files = async (list: FileList | null) => { setError(''); for (const f of [...(list ?? [])]) { setBusy(`Reading ${f.name}`); try { put({ key: `${f.name} ${f.size}`, kind: 'paper', paper: await paperOf(plainName(f.name), new Blob([await f.arrayBuffer()], { type: 'application/pdf' })) }) } catch { setError(`${f.name} is not a readable PDF.`) } } setBusy('') }
  const fetchIt = async () => {
    const { links, bad } = readLinks(link), left = [...bad]
    // A single website is searched for the files of a course.
    const site = !links.length && bad.length === 1 ? address(bad[0]) : null
    if (site) { go(`${courseId ? `/c/${courseId}` : '/new'}/site/${encodeURIComponent(site)}`); return }
    const wrong = bad.length ? [ `${bad.length === 1 ? 'This is not an address of a video or paper' : 'These are not addresses of videos or papers'}: ${bad.join(', ').slice(0, 200)}. They look like youtube.com/watch?v=… or arxiv.org/abs/1706.03762.`] : []
    await lookFor(links, [], left, wrong)
  }
  async function lookFor(links: Link[], pages: string[], left: string[], wrong: string[]) {
    setError('')
    for (const l of links) {
      setBusy(l.kind === 'youtube' ? 'Looking up the video' : 'Getting the paper from arXiv')
      try {
        if (l.kind === 'youtube') {
          if (own?.files.includes(await sourceId(courseId ?? '', `yt:${l.id}`))) { wrong.push('This video is already in the course.'); continue }
          put({ key: `yt:${l.id}`, kind: 'video', info: await backend.video(l.id) })
        } else { const r = await backend.arxiv(l.id); put({ key: `arxiv:${l.id}`, kind: 'paper', paper: await paperOf(r.title || `arXiv ${l.id}`, r.blob) }) }
      } catch (e) { wrong.push(linkError(e, l.kind)); left.push(l.kind === 'youtube' ? watchAt(l.id) : `arxiv.org/abs/${l.id}`) }
    }
    for (const url of pages) {
      setBusy('Reading the website')
      try { const r = await readSite(url); put({ key: url, kind: 'site', url, ...r }) } catch { wrong.push(`${url.slice(0, 120)} cannot be read. It may need a sign-in, or build its text only in the browser.`) }
    }
    setLink(left.join(' ')); setError([...new Set(wrong)].join(' ')); setBusy('')
  }
  const began = useRef(false), ready = !!own && backend.signedIn() && !(courseId && !own.course)
  useEffect(() => { if (!given || !ready || began.current) return; began.current = true; const { links, sites } = splitLinks(given); void lookFor(links, sites, [], []) }, [given, ready])
  /** Everything as text. The videos are watched for this, which is the long part. */
  async function read(): Promise<PaperFile[]> {
    const out: PaperFile[] = []
    let gone = 0
    for (const x of items) {
      if (x.kind === 'paper') { out.push({ ...x.paper, key: x.key }); continue }
      if (x.kind === 'site') continue
      if (x.notes) { out.push(x.notes); continue }
      const info = { ...x.info, seconds: lengthOf(x.info) }
      const notes = await watch(info, courseId ? own!.course!.lang : lang, (done, all, note) => { setBusy(note ?? `AI is watching “${info.title}”${all > 1 ? `, part ${done + 1} of ${all}` : ''}`); setPart(requests ? (gone + done) / requests : undefined) })
      gone += piecesOf(info.seconds).length
      const file: PaperFile = { name: info.title, blob: videoBlob(notes), doc: videoDoc(notes), mime: VIDEO, key: x.key }
      setItems(l => l.map(i => (i.key === x.key && i.kind === 'video' ? { ...i, notes: file } : i)))
      out.push(file)
    }
    setPart(undefined)
    return out
  }
  const failed = (e: unknown) => { setError(e instanceof Error && e.message === 'nonotes' ? 'AI found nothing to learn in this video.' : e instanceof ApiError && e.message === 'refused' && videos.some(v => !v.notes) ? 'The AI could not open a video. It has to be public, not unlisted, and without an age limit. Remove it or try another one.' : problemOf(e)); setBusy(''); setPart(undefined) }
  const forget = () => videos.forEach(v => void forgetWatched({ ...v.info, seconds: lengthOf(v.info) }))
  // The websites from the list, then those that were added below the topics.
  const allSites = [...new Map([...sites.map(({ url, title }) => ({ url, title })), ...detail.sites].map(s => [s.url, s])).values()]
  const crowded = new Set([...(own?.course?.sites ?? []).map(s => s.url), ...sites.map(s => s.url)]).size > MAX_SITES
  const suggest = () => awakeFor(async () => { setError(''); try { const got = await read(); setBusy('AI is planning the topics'); setPlan({ ...(await (got.length ? suggestForPapers(got, level, lang, how.model) : suggestForSites(sites, level, lang, how.model))), files: got }) } catch (e) { failed(e); return } setBusy('') })
  const create = async () => { setBusy('Creating the course'); try { const id = await createCourse({ title: plan!.title, lang, level, from: videos.length ? 'link' : papers.length ? 'paper' : 'topic', practice, ...detail, ...(how.model ? { model: how.model } : {}), sites: allSites, topics: named(plan!.topics), files: plan!.files }); forget(); go(`/c/${id}`, true) } catch (e) { failed(e) } }
  const add = () => awakeFor(async () => { setError(''); try { const got = await read(); setBusy('Adding to the course'); if (sites.length) await addSites(courseId!, sites.map(({ url, title }) => ({ url, title }))); if (got.length) await addSources(own!.course!, got); forget(); go(`/c/${courseId}`, true) } catch (e) { failed(e) } })
  if (courseId && own && (!own.course || own.course.deleted)) return <Page title="Add links"><p>This course is not on this device.</p></Page>
  return <Page title={courseId ? 'Add links' : 'Course from links'} busy={busy} part={part} back={courseId && `/c/${courseId}`}>{!backend.signedIn() ? <NeedAccount onAccount={onAccount} /> : full && !courseId ? <Full room={room} /> : !plan ? <>
    <section><Stack as="form" onSubmit={e => { e.preventDefault(); void fetchIt() }}><label htmlFor="address">YouTube, arXiv or course website address</label><Row className="join"><input id="address" inputMode="url" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={link} onChange={e => setLink(e.target.value)} placeholder="Paste one or more links" /><Button disabled={!link.trim()}>Add</Button></Row></Stack>
      {items.length > 0 && <ul className="picked papers">{items.map(x => <li key={x.key}><Icon name={x.kind === 'video' ? 'play' : x.kind === 'site' ? 'link' : 'file'} />
        <span>{nameOf(x)}<small>{x.kind === 'site' ? new URL(x.url).hostname : x.kind === 'video' ? [x.info.channel, x.info.seconds ? clock(x.info.seconds) : '', x.notes ? 'Watched' : ''].filter(Boolean).join(', ') : `${x.paper.doc.pages} pages, ${mb(x.paper.blob.size)}${x.paper.doc.lines.length < 20 ? '. No text found, so this looks like a scan' : ''}`}</small>
          {x.kind === 'video' && !x.info.seconds && <label className="length">Length of the video<input value={lengths[x.info.id] ?? ''} onChange={e => setLengths({ ...lengths, [x.info.id]: e.target.value })} placeholder="For example 45:10" /></label>}</span>
        <IconButton label={`Remove ${nameOf(x)}`} icon="close" onClick={() => setItems(items.filter(i => i !== x))} /></li>)}</ul>}
      <p className="fine">You can mix videos and papers. The address of a course website leads to the files on it. <Button variant="text" type="button" className="inline" onClick={() => pick.current?.click()}>Choose PDFs</Button> works too.</p></section>
    {!courseId && <><LevelAndLang level={level} onLevel={setLevel} lang={lang} onLang={setLang} /><ModelSelect value={model} onChange={setModel} kind="writes" cloudOnly /></>}
    {videos.length > 0 && <p className="fine">AI watches the videos and takes notes with times, so every topic leads back to its place in the video. {requests > 0 && `This needs ${requests} AI ${requests === 1 ? 'request' : 'requests'}, one for every ${PIECE / 60} minutes.`}</p>}
    {sites.length > 0 && <p className="fine">{courseId ? own?.course?.depth === 'short' ? 'The topics of this course are short, and short topics are written without websites. AI reads them if you have a topic written longer.' : 'AI reads the websites for every topic that it writes in this course from now on. Topics that are finished stay as they are.' : 'AI reads the websites while it writes the topics.'}</p>}
    {crowded && <p className="bad">A course can have up to {MAX_SITES} websites. Remove some of them.</p>}
    {courseId ? <p className="fine">What is new goes into the topics where it fits, or becomes topics of its own. Your handwriting and progress stay.</p> : <p className="fine">You see the topics before anything is written.</p>}
    {tooLong && <p className="bad">“{tooLong.info.title}” is longer than {LONGEST / 3600} hours, which is too much for one video.</p>}
    {size > free && <p className="bad">These papers need {mb(size)}, and {mb(free)} are free.</p>}{error && <p className="bad" role="alert">{error}</p>}
    <Button variant="primary" disabled={!items.length || size > free || open || crowded || !!tooLong || (!!courseId && !own?.course)} onClick={() => void (courseId ? add() : suggest())}>{courseId ? 'Add to the course' : 'Suggest topics'}</Button></>
    : <><label>Course name<input value={plan.title} onChange={e => setPlan({ ...plan, title: e.target.value })} /></label><Outline topics={plan.topics} onChange={topics => setPlan({ ...plan, topics })} places={plan.files.length ? plan.files.map(p => p.name) : undefined} films={plan.files.map(p => (p.mime === VIDEO ? p.doc : null))} />
      <Finish detail={detail} onDetail={setDetail} model={model} onModel={setModel} cloudOnly topics={named(plan.topics).length} practice={practice} onPractice={setPractice} blocked={allSites.length > MAX_SITES} error={error || (allSites.length > MAX_SITES ? `A course can have up to ${MAX_SITES} websites, and these are ${allSites.length}. Remove some of them.` : '')} onGo={() => void create()} />{sites.length > 0 && detail.depth === 'short' && <Notice as="p">Short topics are written without the websites. Choose a longer version if AI should read them.</Notice>}<Button variant="text" className="start" onClick={() => setPlan(null)}>Back to the links</Button></>}
    <input ref={pick} type="file" multiple accept=".pdf,application/pdf" hidden onChange={e => { void files(e.target.files); e.target.value = '' }} /></Page>
}

/** Creates a course from chapters of a book, or adds more chapters to such a course. */
export function BookCourse({ onAccount, courseId }: { onAccount: () => void; courseId?: string }) {
  const [book, setBook] = useState<{ name: string; blob: Blob; pages: number; chapters: Chapter[]; own?: { course: CourseRec; file: FileRec; plan: PlanRec } } | null>(null)
  const [on, setOn] = useState<Set<number>>(new Set()), [title, setTitle] = useState(''), [level, setLevel] = useState<Level>('Bachelor'), [lang, setLang] = useState<Lang>('en')
  const [plan, setPlan] = useState<{ topics: DraftTopic[]; found: ReturnType<typeof chapterExercises> } | null>(null), [practice, setPractice] = useState(false), [detail, setDetail] = useState(usualDetail), [model, setModel] = useState(''), [busy, setBusy] = useState(courseId ? 'Opening the book' : ''), [error, setError] = useState('')
  const how = howOfPick(model)
  const [row, setRow] = useState({ title: '', from: '', to: '' })
  const pick = useRef<HTMLInputElement>(null), pdf = useRef<Pdf | null>(null), { room, full, free } = useRoom()
  useEffect(() => () => { void pdf.current?.loadingTask.destroy() }, [])
  async function open(name: string, blob: Blob, own?: { course: CourseRec; file: FileRec; plan: PlanRec }) {
    void pdf.current?.loadingTask.destroy()
    pdf.current = await loadPdf(blob)
    let chapters = await outlineOf(pdf.current).catch(() => [] as Chapter[])
    const probe = await readText(pdf.current, 40, Math.min(20, pdf.current.numPages))
    if (chapters.length < 2) { setBusy('Looking for the chapters'); chapters = chaptersFromText(await readText(pdf.current, 1500)) }
    if (!own) setLang(guessLang(probe.lines.map(l => l.text).join(' ')))
    setOn(new Set()); setTitle(name); setBook({ name, blob, pages: pdf.current.numPages, chapters, own })
  }
  useEffect(() => { if (courseId) void (async () => {
    try {
      const [course, files, plan] = await Promise.all([db.get('course', courseId), db.list('file', courseId), db.get('plan', courseId)]), file = files.find(f => !f.deleted && f.category === 'lecture' && f.folder === 'Book')
      if (!course || !file || !plan) throw new Error('This course has no book.')
      await open(plainName(file.name), await openFile(file.sha), { course, file, plan })
    } catch (e) { setError(e instanceof Error ? e.message : String(e)) }
    setBusy('')
  })() }, [courseId])
  const own = book?.own
  const there = useMemo(() => new Set((own?.plan.topics ?? []).flatMap(t => t.sources.filter(s => s.fileId === own!.file.id).flatMap(s => Array.from({ length: s.to - s.from + 1 }, (_, i) => s.from + i)))), [own])
  const taken = (c: Chapter) => there.has(c.from) && there.has(c.to)
  const file = async (f?: File) => { if (!f) return; setError(''); setBusy('Reading the book'); try { await open(plainName(f.name), new Blob([await f.arrayBuffer()], { type: 'application/pdf' })) } catch { setError('This file is not a readable PDF.') } setBusy('') }
  const addRow = () => {
    const from = Number(row.from), to = Number(row.to)
    if (!book || !(from >= 1 && to >= from && to <= book.pages)) { setError(`Enter pages between 1 and ${book?.pages}.`); return }
    const c: Chapter = { ...toChapters([{ title: row.title.trim() || `Pages ${from} to ${to}`, page: from, items: [] }], to)[0] }, chapters = [...book.chapters, c]
    setError(''); setBook({ ...book, chapters }); setOn(new Set([...on, chapters.length - 1])); setRow({ title: '', from: '', to: '' })
  }
  async function prepare() {
    const chosen = book!.chapters.filter((_, i) => on.has(i)).sort((a, b) => a.from - b.from)
    setBusy('Looking for exercises'); setError('')
    try {
      const found: ReturnType<typeof chapterExercises> = []
      for (const c of chosen) { const doc: DocText = await readText(pdf.current, c.to - c.from + 1, c.from); found.push(...chapterExercises(doc, [c])) }
      setPlan({ topics: chosen.flatMap(c => topicsOf(c)), found }); setPractice(own ? !!own.course.practice : !found.length)
    } catch { setError('These pages could not be read.') }
    setBusy('')
  }
  const create = async () => {
    setBusy(own ? 'Adding the chapters' : 'Creating the course')
    try {
      if (own) { await addChapters(own.course, own.file, named(plan!.topics), plan!.found); go(`/c/${own.course.id}`, true) }
      else go(`/c/${await createCourse({ title, lang, level, from: 'book', practice, ...detail, ...(how.by === 'device' ? { by: 'device' as const } : how.model ? { model: how.model } : {}), topics: named(plan!.topics), files: [{ name: book!.name, blob: book!.blob }], exercises: plan!.found })}`, true)
    } catch (e) { setError(problemOf(e)); setBusy('') }
  }
  const count = plan?.found.reduce((n, x) => n + x.markers.filter(m => !m.skip).length, 0) ?? 0, tooBig = !own && !!book && book.blob.size > free
  return <Page title={courseId ? 'Add chapters' : 'Course from a book'} busy={busy} back={courseId && `/c/${courseId}`}>{!backend.signedIn() ? <NeedAccount onAccount={onAccount} /> : full && !courseId ? <Full room={room} /> : !book ? <>
    {!courseId && <div className="drop"><p>The PDF of a textbook or script. You then choose the chapters.</p><Button variant="primary" onClick={() => pick.current?.click()}>Choose PDF</Button></div>}{error && <p className="bad" role="alert">{error}</p>}</>
    : !plan ? <>
      <p className="big-line">{book.name}<small className="fine"> {book.pages} pages, {mb(book.blob.size)}</small></p>
      <section><h2>Chapters</h2>{!book.chapters.length && <p>This PDF has no list of chapters. Enter the pages you want.</p>}
        <ul className="chapters">{book.chapters.map((c, i) => <li key={i}><Check disabled={taken(c)} checked={on.has(i) || taken(c)} onChange={() => { const s = new Set(on); if (!s.delete(i)) s.add(i); setOn(s) }}><span>{c.title}<small className="fine"> {taken(c) ? 'In the course' : `Pages ${c.from} to ${c.to}`}</small></span></Check></li>)}</ul>
        <details open={!book.chapters.length}><summary>Add pages by hand</summary><Row as="form" className="byhand" onSubmit={e => { e.preventDefault(); addRow() }}><input aria-label="Name" placeholder="Name" value={row.title} onChange={e => setRow({ ...row, title: e.target.value })} /><input type="number" required min={1} max={book.pages} aria-label="First page" placeholder="From" value={row.from} onChange={e => setRow({ ...row, from: e.target.value })} /><input type="number" required min={1} max={book.pages} aria-label="Last page" placeholder="To" value={row.to} onChange={e => setRow({ ...row, to: e.target.value })} /><Button>Add</Button></Row><p className="fine">Page numbers of the PDF, not the ones printed in the book.</p></details></section>
      {!own && <LevelAndLang level={level} onLevel={setLevel} lang={lang} onLang={setLang} />}
      {tooBig && <p className="bad">This book needs {mb(book.blob.size)}, and {mb(free)} are free.</p>}{error && <p className="bad" role="alert">{error}</p>}
      <Button variant="primary" disabled={!on.size || tooBig} onClick={() => void prepare()}>Continue with {on.size} {on.size === 1 ? 'chapter' : 'chapters'}</Button></>
    : <>{!own && <label>Course name<input value={title} onChange={e => setTitle(e.target.value)} /></label>}<Outline topics={plan.topics} onChange={topics => setPlan({ ...plan, topics })} places={[book.name]} />
      <p>{count ? `Found ${count} exercises in the book. AI typesets them, and you can solve them like any other problem.` : 'No exercises were found in these pages.'}</p>
      <Finish detail={own ? detailOf(own.course) : detail} onDetail={own ? undefined : setDetail} model={own ? undefined : model} onModel={own ? undefined : setModel} device={!own && how.by === 'device'} topics={named(plan.topics).length} practice={practice} onPractice={own ? undefined : setPractice} extra={plan.found.reduce((n, x) => n + Math.ceil(x.markers.length / 12), 0)} blocked={false} error={error} label={own ? 'Add to the course' : 'Create course'} onGo={() => void create()} /><Button variant="text" className="start" onClick={() => setPlan(null)}>Back to the chapters</Button></>}
    <input ref={pick} type="file" accept=".pdf,application/pdf" hidden onChange={e => { void file(e.target.files?.[0]); e.target.value = '' }} /></Page>
}
