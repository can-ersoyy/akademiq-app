import { useMemo, useState } from 'react'
import { backend } from '../lib/backend'
import * as db from '../lib/db'
import { pretty } from '../lib/course'
import { DEPTHS, USUAL } from '../lib/depth'
import { batchFiles, batchPrompt, batchTopicOrder, readBatch, type BatchTopicInput } from '../lib/pasteBatch'
import { PASTE, PASTE_NAME } from '../lib/paste'
import { pdfOf } from '../lib/pdf'
import { readText } from '../lib/pdftext'
import { openFile, syncSoon } from '../lib/sync'
import type { CourseRec, Depth, LessonRec, PlanRec, Source } from '../lib/types'
import { isVideoNotes, parseVideo, videoDoc } from '../lib/video'
import { pagesKey, shoot, writeAllAgain } from '../lib/writer'
import { useLive } from './hooks'
import { DepthTag, PickDepth } from './Length'
import { howOfPick, ModelSelect } from './Which'
import { Button, Check, Dialog, Icon, Notice, Row, Stack } from './kit'
import { VERSIONS } from '../lib/versions'

function save(blob: Blob, name: string) {
  const a = document.createElement('a')
  const url = URL.createObjectURL(blob)
  a.href = url
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

const strip = (s: string) => s.replace(/\s+/g, ' ').trim()

/** Lets the user select multiple written topics and rewrite them all at once with any model (including one subagent-aware prompt for own chatbots). */
export function RewriteMany({ course, plan, lessons }: { course: CourseRec; plan: PlanRec; lessons: Set<string> }) {
  const [open, setOpen] = useState(false)
  const written = plan.topics.filter(t => lessons.has(`${course.id}/${t.id}`))
  if (!written.length || course.archived || !backend.signedIn()) return null
  return <>
    <Button onClick={() => setOpen(true)}><Icon name="plus" size={18} />Rewrite topics</Button>
    {open && <RewriteDialog course={course} plan={plan} writtenIds={written.map(t => t.id)} onClose={() => setOpen(false)} />}
  </>
}

function RewriteDialog({ course, plan, writtenIds, onClose }: { course: CourseRec; plan: PlanRec; writtenIds: string[]; onClose: () => void }) {
  const [picked, setPicked] = useState<string[]>(writtenIds)
  const [depth, setDepth] = useState<Depth>(course.depth ?? USUAL)
  const [wish, setWish] = useState('')
  const [model, setModel] = useState('')
  const [sendPics, setSendPics] = useState(false)
  const [busy, setBusy] = useState(false)
  const [step, setStep] = useState<'pick' | 'paste'>('pick')
  const [prepared, setPrepared] = useState<{ inputs: BatchTopicInput[]; images: string[]; pageMap: Map<string, Source[]> } | null>(null)
  const [pasted, setPasted] = useState('')
  const [copied, setCopied] = useState('')
  const [error, setError] = useState('')

  const lessonMap = useLive(async () => new Map((await db.list('lesson', course.id)).map(l => [l.id, l])), ['lesson'], [course.id])
  const written = plan.topics.filter(t => writtenIds.includes(t.id))
  const chosen = batchTopicOrder(written, picked)
  const isPaste = model === PASTE
  const isOwn = model === PASTE || model.startsWith('own:') || model === 'device'
  const est = chosen.length * DEPTHS[depth].requests

  const toggle = (id: string) => setPicked(old => (old.includes(id) ? old.filter(x => x !== id) : [...old, id]))
  const selectShort = () => {
    if (!lessonMap) return
    setPicked(written.filter(t => !lessonMap.get(`${course.id}/${t.id}`)?.depth || lessonMap.get(`${course.id}/${t.id}`)?.depth === 'short').map(t => t.id))
  }

  const start = async () => {
    setError('')
    if (!chosen.length) return
    if (!isPaste) {
      await writeAllAgain(course.id, chosen.map(t => t.id), { ...howOfPick(model), depth, ...(wish.trim() ? { wish: wish.trim() } : {}) })
      onClose()
      return
    }
    setBusy(true)
    try {
      const files = (await db.list('file', course.id)).filter(f => !f.deleted && !f.replacedBy)
      const allImages: string[] = []
      const seenPage = new Map<string, number>()
      const pageMap = new Map<string, Source[]>()
      const inputs: BatchTopicInput[] = []
      const perTopicRoom = Math.max(8_000, Math.floor(140_000 / Math.max(1, chosen.length)))
      for (const t of chosen) {
        const texts: string[] = []
        const sources: Source[] = []
        const pageNums: number[] = []
        for (const s of t.sources) {
          const f = files.find(x => x.id === s.fileId)
          if (!f) continue
          const film = isVideoNotes(f)
          let doc
          try {
            doc = film ? videoDoc(parseVideo(await (await openFile(f.sha)).text())) : await readText(await pdfOf(f.sha), s.to - s.from + 1, s.from)
          } catch { continue }
          for (let p = s.from; p <= Math.min(s.to, doc.pages); p++) {
            texts.push(`[${pretty(f.name)}, p${p}] ${strip(doc.lines.filter(l => l.page === p).map(l => l.text).join(' ')).slice(0, 4000)}`)
            if (sendPics && !film) {
              const src = { sha: f.sha, page: p }
              const key = `${f.sha}:${p}`
              let num = seenPage.get(key)
              if (num === undefined) {
                allImages.push(await shoot(src, 1000, 0.55))
                num = allImages.length
                seenPage.set(key, num)
              }
              sources.push(src)
              if (!pageNums.includes(num)) pageNums.push(num)
            }
          }
        }
        pageMap.set(t.id, sources)
        const problems = t.problems.slice(0, 30).map(k => {
          const at = k.indexOf('/')
          return files.find(x => x.id === k.slice(0, at))?.markers.find(m => m.id === k.slice(at + 1))?.title
        }).filter(Boolean) as string[]
        inputs.push({ id: t.id, title: t.title, summary: t.summary, text: texts.join('\n').slice(0, perTopicRoom), pages: pageNums, problems })
      }
      setPrepared({ inputs, images: allImages, pageMap })
      setStep('paste')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not prepare the batch prompt.')
    } finally {
      setBusy(false)
    }
  }

  const promptText = useMemo(
    () => (prepared ? batchPrompt(course, prepared.inputs, depth, wish, prepared.images.length) : ''),
    [course, prepared, depth, wish],
  )
  const reading = useMemo(
    () => (prepared && pasted.trim() ? readBatch(pasted, prepared.inputs.map(t => t.id), course.lang, prepared.images.length > 0) : null),
    [prepared, pasted, course.lang],
  )

  const copyPrompt = async () => {
    setError('')
    try { await navigator.clipboard.writeText(promptText); setCopied('prompt') }
    catch { setError('This browser did not allow copying. Save the file instead.') }
  }
  const downloadFiles = async () => {
    if (!prepared) return
    setError('')
    try {
      for (const [i, f] of batchFiles(course, prepared.inputs, depth, wish, prepared.images).entries()) {
        if (i) await new Promise(r => setTimeout(r, 400))
        save(f, f.name)
      }
      setCopied('files')
    } catch { setError('The files could not be created. Copy the prompt instead.') }
  }
  const canShare = useMemo(() => {
    try { return matchMedia('(pointer: coarse)').matches && !!navigator.canShare?.({ files: [new File(['x'], 'a.txt', { type: 'text/plain' })] }) }
    catch { return false }
  }, [])
  const share = async () => {
    if (!prepared) return
    setError('')
    try { await navigator.share({ files: batchFiles(course, prepared.inputs, depth, wish, prepared.images) }); setCopied('files') }
    catch (e) { if ((e as Error).name !== 'AbortError') setError('This device could not share the files. Save them instead.') }
  }

  const applyBatch = async () => {
    if (!reading || !prepared || !reading.topics.length) return
    setBusy(true)
    setError('')
    try {
      for (const out of reading.topics) {
        const topic = plan.topics.find(t => t.id === out.id)
        if (!topic) continue
        const id = `${course.id}/${out.id}`
        const old = await db.get('lesson', id)
        if (old) await db.setMeta(`earlier:${id}`, old)
        const next: LessonRec = {
          id,
          courseId: course.id,
          sections: out.sections,
          cards: out.cards,
          images: prepared.pageMap.get(out.id) ?? old?.images ?? [],
          extras: true,
          v: VERSIONS.lesson.v,
          depth,
          from: pagesKey(topic),
          model: PASTE_NAME,
          at: Date.now(),
          ...(out.missing.length ? { missing: out.missing } : {}),
        }
        await db.put('lesson', next)
      }
      syncSoon()
      onClose()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save the rewritten topics.')
    } finally {
      setBusy(false)
    }
  }

  if (step === 'paste' && prepared) {
    const matched = reading?.topics.length ?? 0
    return <Dialog title={`Rewrite ${prepared.inputs.length} ${prepared.inputs.length === 1 ? 'topic' : 'topics'} with your chatbot`} wide onClose={onClose}>
      <Stack className="paste">
        <p className="fine">This single prompt asks your chatbot to rewrite all {prepared.inputs.length} selected topics — and to spawn one subagent per topic if it supports subagents.{prepared.images.length > 0 ? ` Includes all ${prepared.images.length} unique slide pages in the PDF.` : ''} Each old topic text is backed up before saving.</p>
        {prepared.images.length > 80 && <Notice as="p" role="status">This PDF has {prepared.images.length} pages, which may be large for some chatbots. If uploading fails, try rewriting fewer topics at a time.</Notice>}
        <ol className="paste-steps">
          <li><h3>Send the task to your chatbot</h3>
            <Row>
              <Button variant="primary" onClick={() => void downloadFiles()}>{prepared.images.length ? 'Save 2 files' : 'Save as a file'}</Button>
              <Button onClick={() => void copyPrompt()}>{copied === 'prompt' ? 'Copied' : 'Copy prompt'}</Button>
              {canShare && <Button onClick={() => void share()}>Share</Button>}
            </Row>
            {copied === 'files' && <p className="fine" role="status">Attach {prepared.images.length ? 'both files' : 'the file'} in your chatbot and send.</p>}
          </li>
          <li><h3>Paste the combined JSON answer</h3>
            <label>Answer of the chatbot<textarea rows={5} value={pasted} spellCheck={false} placeholder="Paste the ```json block containing all rewritten topics" onChange={e => setPasted(e.target.value)} /></label>
          </li>
        </ol>
        {error && <p className="bad" role="alert">{error}</p>}
        {reading && reading.is === 'none' && <Notice error role="alert">Could not find any matching topics in this JSON yet. Make sure the response includes a <code>topics</code> array with each topic’s exact <code>id</code>.</Notice>}
        {reading && matched > 0 && <Notice role="status"><span>Found {matched} of {prepared.inputs.length} topics{reading.is === 'cut' ? ' (partial — you can save what is here now)' : ''}: {reading.topics.map(t => plan.topics.find(p => p.id === t.id)?.title ?? t.id).join(', ')}.</span></Notice>}
        <Row>
          <Button variant="primary" disabled={busy || !matched} onClick={() => void applyBatch()}>{busy ? 'Saving…' : matched ? `Save ${matched} ${matched === 1 ? 'topic' : 'topics'}` : 'Save topics'}</Button>
          <Button variant="text" onClick={() => setStep('pick')}>Back</Button>
        </Row>
      </Stack>
    </Dialog>
  }

  return <Dialog title="Rewrite multiple topics" wide onClose={onClose}>
    <Stack className="detail">
      <Row>
        <Button variant="text" type="button" onClick={() => setPicked(writtenIds)}>Select all</Button>
        <Button variant="text" type="button" onClick={() => setPicked([])}>Select none</Button>
        <Button variant="text" type="button" onClick={selectShort}>Short only</Button>
      </Row>
      <ul className="ai-parts">
        {written.map(t => <li key={t.id}><Check checked={picked.includes(t.id)} onChange={() => toggle(t.id)}><span>{t.title} {lessonMap && <DepthTag depth={lessonMap.get(`${course.id}/${t.id}`)?.depth} />}</span></Check></li>)}
      </ul>
      <PickDepth label="Length" value={depth} onChange={setDepth} />
      <label>What should they go into?<input value={wish} maxLength={400} onChange={e => setWish(e.target.value)} placeholder="Optional: full proofs, more examples, applications" /></label>
      <ModelSelect value={model} onChange={setModel} kind="writes" />
      {isPaste && <Check checked={sendPics} onChange={e => setSendPics(e.target.checked)}><span>Include all slide pages as a single PDF too (shared pages are included once). Without them, only the slide text is sent.</span></Check>}
      {error && <p className="bad" role="alert">{error}</p>}
      <Button variant="primary" disabled={busy || !chosen.length} onClick={() => void start()}>
        {busy ? 'Preparing prompt…' : isPaste ? `Prepare batch prompt for ${chosen.length} ${chosen.length === 1 ? 'topic' : 'topics'}` : `Rewrite ${chosen.length} ${chosen.length === 1 ? 'topic' : 'topics'}`}
      </Button>
      {!isOwn && chosen.length > 0 && <p className="fine">Uses about {est} AI requests. Each old text stays until its new one is ready.</p>}
    </Stack>
  </Dialog>
}
