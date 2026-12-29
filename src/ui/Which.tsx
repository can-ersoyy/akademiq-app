import { useEffect, useState, useSyncExternalStore } from 'react'
import { backend } from '../lib/backend'
import type { How } from '../lib/writer'
import { modelsOf, nameOfOwn } from '../lib/own'
import { PASTE } from '../lib/paste'
import { useOwn } from './OwnAi'
import { Left } from './Quota'
import { localState, MODELS, onLocal, type By } from '../lib/local'
import { Button, Dialog } from './kit'

/** Asks which AI should do this one task. Shown only while an AI is turned on for this device. */
export function Which({ device, kind = 'checks', onPick }: { /** What the one on the device cannot do here. */ device: string; kind?: 'checks' | 'writes'; /** `model`: one that the person chose. Missing: the server chooses. */ onPick: (by: By, model?: string) => void }) {
  const s = useSyncExternalStore(onLocal, localState), [choosing, setChoosing] = useState(false)
  return <div className="which" role="group" aria-label="Which AI should answer?">
    <Button type="button" onClick={() => onPick('cloud')}><b>Cloud</b><span>More reliable. <Left kind={kind} before="Requests: " /></span></Button>
    <Button type="button" onClick={() => onPick('device')}><b>This device{s.size ? ` (${MODELS[s.size].name})` : ''}</b><span>{device}</span></Button>
    <Button type="button" aria-haspopup="dialog" onClick={() => setChoosing(true)}><b>Choose a model</b><span>Pick the cloud model yourself, or use your own chatbot</span></Button>
    <a href="#/settings">Always use the same one</a>
    {choosing && <Dialog title="Choose a model" onClose={() => setChoosing(false)}><PickModel verb="Use this model" kind={kind} note="Only for this one task." onPick={how => { setChoosing(false); onPick(how.by, how.model) }} /></Dialog>}
  </div>
}
/** Names the model below an answer. */
export const modelName = (m: string) => (m.startsWith('device:') ? `${m.slice(7)}, on a device` : m)

type Offer = { id: string; until?: number }
let known: Offer[] = []
const plain = (id: string) => { if (id.startsWith('own:')) return nameOfOwn(id.slice(4)); const name = id.slice(id.indexOf(':') + 1); return name === 'openrouter/free' ? 'Any free model (OpenRouter)' : name.replace(/^.*\//, '') }
function useModels(cloud: boolean) {
  const [list, setList] = useState(known)
  useEffect(() => { if (cloud) backend.models().then(l => { known = l; setList(l) }, () => {}) }, [cloud])
  return list
}
function ModelNote({ pick, list, kind = 'checks', note }: { pick: string; list: Offer[]; kind?: 'checks' | 'writes'; note?: string }) {
  const rests = list.find(m => m.id === pick)?.until
  return <p className="fine">{rests ? `This model is busy or used up until about ${new Date(rests).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. ` : ''}{pick === 'device' ? 'Works offline, and makes mistakes more often. ' : pick === PASTE ? 'You copy the prompt into Gemini, ChatGPT or any other chatbot, and paste its answer back. A topic of any length is one round. It uses none of your requests here. ' : pick.startsWith('own:') ? 'Uses none of your requests here. ' : <Left kind={kind} before="Requests: " after=". " />}{note}</p>
}
export const howOfPick = (pick: string): How => (pick === 'device' ? { by: 'device' } : { by: 'cloud', ...(pick ? { model: pick } : {}) })
/** Controlled model picker shared across tasks and course writing dialogs. */
export function ModelSelect({ value, onChange, kind = 'writes', cloudOnly, label = 'AI model', note, showNote = true }: { value: string; onChange: (v: string) => void; kind?: 'checks' | 'writes'; cloudOnly?: boolean; label?: string; note?: string; showNote?: boolean }) {
  const s = useSyncExternalStore(onLocal, localState), cloud = backend.signedIn(), mine = useOwn(), use = mine.use[kind], owned = modelsOf(mine)
  const list = useModels(cloud)
  return <><label>{label}<select value={value} onChange={e => onChange(e.target.value)}>
    {cloud && <option value="">{use ? `As in the settings: ${nameOfOwn(use)}` : 'Automatic: the first free one that answers'}</option>}
    {cloud && list.map(m => <option key={m.id} value={m.id}>{plain(m.id)}{m.until ? ', busy now' : ''}</option>)}
    {owned.length > 0 && <optgroup label="Your own">{owned.map(m => <option key={m.id} value={`own:${m.id}`}>{nameOfOwn(m.id)}</option>)}</optgroup>}
    <option value={PASTE}>My own chatbot (copy and paste)</option>
    {s.size && !cloudOnly && <option value="device">This device: {MODELS[s.size].name}</option>}</select></label>
    {showNote && <ModelNote pick={value} list={list} kind={kind} note={note} />}</>
}
/** Lets the person choose the model for one task. The cloud list holds what the owner allows in the admin panel. */
export function PickModel({ verb, note, busy, kind = 'checks', device, cloudOnly, onPick }: { verb: string; /** The AI on this device cannot do it. */ cloudOnly?: boolean; /** Begins with the AI on this device. */ device?: boolean; note?: string; busy?: boolean; kind?: 'checks' | 'writes'; onPick: (how: How) => void }) {
  const s = useSyncExternalStore(onLocal, localState), cloud = backend.signedIn(), mine = useOwn(), owned = modelsOf(mine)
  const list = useModels(cloud), [pick, setPick] = useState(s.size && !cloudOnly && (device || !cloud) ? 'device' : cloud || !owned.length ? '' : `own:${owned[0].id}`)
  return <div className="pick-model"><ModelSelect value={pick} onChange={setPick} kind={kind} cloudOnly={cloudOnly} showNote={false} />
    <Button type="button" variant="primary" disabled={busy} onClick={() => onPick(howOfPick(pick))}>{busy ? 'Writing' : verb}</Button>
    <ModelNote pick={pick} list={list} kind={kind} note={note} /></div>
}
