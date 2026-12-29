import { useMemo, useState, useSyncExternalStore } from 'react'
import { AGAIN, canSkipPictures, chatbotOn, clearHad, doIt, follows, forEyes, goOn, isLargeWholeLesson, joinPasted, onChatbot, onPasteJob, pasteJob, pastePrompt, pasteQueueCount, readPasted, savedHad, saveHad, setChatbot, taskName, ZIP_FILE, type Job } from '../lib/paste'
import { taskFiles, taskZip } from '../lib/pastezip'
import { picturesPdf } from '../lib/picpdf'
import { useWriter } from './Generate'
import { Content } from './Reader'
import { Button, Check, Dialog, Notice, Row, Stack } from './kit'
import './paste.css'

const BOTS = [['Gemini', 'https://gemini.google.com/app'], ['ChatGPT', 'https://chatgpt.com/'], ['Claude', 'https://claude.ai/new']]
/** Many chat boxes refuse a text that is longer, or turn it into a file themselves. */
const LONG = 30_000
function save(blob: Blob, name: string) { const a = document.createElement('a'), url = URL.createObjectURL(blob); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 60_000) }

/** Copies the task for a chatbot, and takes its answer back. Belongs once at the root of the app, because every task can end up here. */
export function PasteAsk() { const job = useSyncExternalStore(onPasteJob, pasteJob), total = useSyncExternalStore(onPasteJob, pasteQueueCount); return job ? <Window key={job.id} job={job} total={total} /> : null }

export const useChatbot = () => useSyncExternalStore(onChatbot, chatbotOn)
/** The switch for everything that is done with a selected passage. */
export function ChatbotSwitch({ children = 'Use my own chatbot' }: { children?: string }) { return <Check className="chatbot-switch" checked={useChatbot()} onChange={e => setChatbot(e.target.checked)}><span>{children}</span></Check> }

function Window({ job, total }: { job: Job; total: number }) {
  const { ask, images } = job, writer = useWriter(), [pics, setPics] = useState(images.length > 0), [copied, setCopied] = useState(''), [text, setText] = useState(''), [had, setHad] = useState(() => savedHad(ask)), [error, setError] = useState(''), [leaving, setLeaving] = useState(false), [next] = useState(() => follows(job))
  const count = pics ? images.length : 0, words = useMemo(() => pastePrompt(ask, count), [ask, count])
  const got = useMemo(() => (text.trim() ? readPasted(ask, count, joinPasted(ask, count, had, text)) : null), [ask, count, text, had])
  const ok = got && 'text' in got ? got : null
  const finish = (r: Extract<NonNullable<typeof got>, { text: string }>) => { clearHad(ask); job.done(r) }
  const stop = () => { clearHad(ask); job.stop() }
  /** A complete answer is used at once, and the window closes. What comes of it is shown where the task was started, like from every other AI. */
  const take = (t: string) => { setError(''); const r = readPasted(ask, count, joinPasted(ask, count, had, t)); if (r.is === 'whole') finish(r); else setText(t) }
  const copy = async (what: string, which: string) => { setError(''); try { await navigator.clipboard.writeText(what); setCopied(which) } catch { setError('This browser did not allow copying. Save it as a file instead, and attach that file in the chatbot.') } }
  const paste = async () => { setError(''); try { const t = await navigator.clipboard.readText(); if (t.trim()) take(t); else setError('There is nothing to paste yet. Copy the answer in the chatbot first.') } catch { setError('This browser did not allow reading what you copied. Tap into the field below and paste it there.') } }
  const rest = () => { const all = joinPasted(ask, count, had, text); void copy(goOn(all), 'rest'); saveHad(ask, all); setHad(all); setText('') }
  // Only what was pasted is worth a question. It takes the place of everything else, so that nobody has to look for it, and closing once more is an answer too.
  const close = () => { if ((text.trim() || had) && !leaving) setLeaving(true); else stop() }
  /** With pages, or with a text that is too long for many chat boxes, one file is easier. */
  const big = count > 0 || words.length > LONG
  // Together with a file, or before it: a second download can take the focus away, and then nothing is copied.
  const note = (as: 'files' | 'zip') => navigator.clipboard.writeText(doIt(as)).catch(() => {})
  const pack = async () => { setError(''); void note('zip'); try { save(await taskZip(ask, images.slice(0, count)), ZIP_FILE); setCopied('zip') } catch (e) { console.warn('akademiq zip', e); setError('The file could not be made. Copy the prompt instead.') } }
  const files = async () => { setError(''); void note('files'); try { for (const [i, f] of taskFiles(ask, images.slice(0, count)).entries()) { if (i) await new Promise(r => setTimeout(r, 400)); save(f, f.name) } setCopied('files') } catch (e) { console.warn('akademiq files', e); setError('The files could not be made. Copy the prompt instead.') } }
  const share = async () => { setError(''); try { await navigator.share({ files: taskFiles(ask, images.slice(0, count)) }); setCopied('files') } catch (e) { if ((e as Error).name !== 'AbortError') setError('This device could not share the files. Save them instead.') } }
  const canShare = useMemo(() => { try { return matchMedia('(pointer: coarse)').matches && !!navigator.canShare?.({ files: [new File(['x'], 'a.txt', { type: 'text/plain' }), new File(['x'], 'a.pdf', { type: 'application/pdf' })] }) } catch { return false } }, [])
  const asFiles = <><Button variant={big ? 'primary' : 'plain'} onClick={() => void files()}>{pics ? 'Save 2 files' : 'Save as a file'}</Button>{canShare && <Button onClick={() => void share()}>Share</Button>}</>, asText = <Button variant={big ? 'plain' : 'primary'} onClick={() => void copy(words, 'prompt')}>{copied === 'prompt' ? 'Copied' : 'Copy prompt'}</Button>
  if (leaving) return <Dialog title="Stop this task?" onClose={close}><Stack><p>What you pasted is not saved.</p><Row><Button variant="danger" onClick={stop}>Stop it</Button><Button onClick={() => setLeaving(false)}>Go on</Button></Row></Stack></Dialog>
  return <Dialog title="Use your own chatbot" wide onClose={close}>
    <Stack className="paste">
      <p><b>{ask.mode === 'lesson' && writer.label ? writer.label : taskName(ask)}</b>{total > 1 ? ` · Task 1 of ${total}` : ''}</p>
      {next && <Notice as="p" role="status">The last answer is saved. This is the next step.</Notice>}
      <ol className="paste-steps">
        <li><h3>Take the task to a chatbot</h3>
          {images.length > 0 && canSkipPictures(ask) && <Check checked={pics} disabled={!!had} onChange={e => { setPics(e.target.checked); setCopied('') }}><span>Send the pages as pictures too. Without them the chatbot only gets their text, and no figures.</span></Check>}
          {isLargeWholeLesson(ask, count) && <Notice as="p" role="status">This single-round topic includes {images.length} page pictures, which may hit chatbot upload or length limits. You can uncheck the box above to send only the text.</Notice>}
          <Row>{big ? asFiles : <>{asText}{asFiles}</>}</Row>
          {(copied === 'zip' || copied === 'files') && <p className="fine" role="status">{copied === 'files' && pics ? 'Attach both files in the chatbot and send them.' : 'Attach the file in the chatbot and send it.'} The message can stay empty. If the chatbot then does not start by itself, paste: a short message is already copied.</p>}
          <p className="fine">{big ? pics ? `The prompt as text, and ${images.length === 1 ? 'the page' : `all ${images.length} pages`} as PDF. ` : 'The prompt as a text file. ' : ''}Open {BOTS.map(([name, url], i) => <span key={name}>{i ? ', ' : ''}<a href={url} target="_blank" rel="noopener noreferrer">{name}</a></span>)}, or any other one. Start a new chat there.</p>
          {big && <details><summary>Other ways</summary><Stack><p className="fine">{pics ? 'Copy the prompt as your message and attach only the PDF, or take everything as one zip. ' : 'Send the prompt as your message, or take it as a zip. '}ChatGPT and Claude open a zip, Gemini often does not.</p><Row>{asText}{pics && <Button onClick={() => { try { save(picturesPdf(images), 'akademiq-pages.pdf') } catch { setError('The pages could not be put into a file.') } }}>Save only the PDF</Button>}<Button variant="text" onClick={() => void pack()}>Save as zip</Button></Row></Stack></details>}</li>
        <li><h3>Paste the answer here</h3>
          {had && <Notice as="p" role="status">The first part is kept. {copied === 'rest' ? 'The request for the rest is copied: send it in the same chat, then paste what comes back.' : 'Paste the rest here.'}</Notice>}
          <Row><Button onClick={() => void paste()}>Paste</Button></Row>
          <label>Answer of the chatbot<textarea rows={4} value={text} spellCheck={false} placeholder="Copy the code block of the answer, or the whole answer" onChange={e => take(e.target.value)} /></label>
          <p className="fine">This window closes as soon as the whole answer is here. If akademiq was closed meanwhile, start the same task again and paste the answer you already have.</p>
          {ask.mode === 'steps' && <p className="fine">Answers from your own chatbot are not double-checked automatically.</p>}</li>
      </ol>
      {error && <p className="bad" role="alert">{error}</p>}
      {got && !ok && <Notice error role="alert"><span>{got.is === 'other' ? 'This is the answer to another task, or parts of it are missing.' : had ? 'This does not fit to the first part.' : 'There is no answer in this that akademiq can read.'} You can ask the chatbot to give it again.</span><Row><Button onClick={() => void copy(AGAIN, 'again')}>{copied === 'again' ? 'Copied, send it in the same chat' : 'Copy the request'}</Button>{had && <Button variant="text" onClick={() => { clearHad(ask); setHad(''); setText('') }}>Start over</Button>}</Row></Notice>}
      {ok && <Notice role="alert"><span>The answer stops before its end. Ask for the rest, and it is put together here.</span><Row><Button onClick={rest}>Copy the request for the rest</Button></Row></Notice>}
      {ok && <><h3>What is there so far</h3>
        <div className="paste-preview" tabIndex={0} role="region" aria-label="Preview">{/^[A-Z]+ \|/m.test(ok.text) || ask.mode === 'check' ? <pre>{ok.text}</pre> : <Content text={forEyes(ok.text, ask.mode)} images={[]} />}</div>
        <Row><Button onClick={() => finish(ok)}>Use only this much</Button></Row></>}
    </Stack>
  </Dialog>
}
