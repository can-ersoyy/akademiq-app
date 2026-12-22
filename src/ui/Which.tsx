import { useSyncExternalStore } from 'react'
import { Left } from './Quota'
import { localState, MODELS, onLocal, type By } from '../lib/local'

/** Asks which AI should do this one task. Shown only while an AI is turned on for this device. */
export function Which({ device, onPick }: { /** What the one on the device cannot do here. */ device: string; onPick: (by: By) => void }) {
  const s = useSyncExternalStore(onLocal, localState)
  return <div className="which" role="group" aria-label="Which AI should answer?">
    <button onClick={() => onPick('cloud')}><b>Cloud</b><span>More reliable. <Left before="Requests: " /></span></button>
    <button onClick={() => onPick('device')}><b>This device{s.size ? ` (${MODELS[s.size].name})` : ''}</b><span>{device}</span></button>
    <a href="#/settings">Always use the same one</a>
  </div>
}
/** Names the model below an answer. */
export const modelName = (m: string) => (m.startsWith('device:') ? `${m.slice(7)}, on a device` : m)
