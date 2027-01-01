import { dismissUpdate, VERSIONS, type Kind } from '../lib/versions'
import { Button, Notice } from './kit'

/** Offers a newer version of made content. "Keep current" is remembered for each of the `ids`. */
export function UpdateBanner({ kind, ids, action = 'Update', onUpdate }: { kind: Kind; ids: string[]; action?: string; onUpdate?: () => void }) {
  return <Notice as="p"><span>{VERSIONS[kind].note}</span>{onUpdate && <Button onClick={onUpdate}>{action}</Button>}<Button variant="text" onClick={() => ids.forEach(id => dismissUpdate(kind, id))}>Keep current</Button></Notice>
}
