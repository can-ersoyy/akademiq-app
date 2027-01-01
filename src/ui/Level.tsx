import { LEVEL_LIST, LEVELS } from '../lib/level'
import type { Level } from '../lib/types'
import { Badge } from './kit'

/** Chooses how hard something is going to be. */
export function PickLevel({ value, onChange, disabled }: { value: Level; onChange: (l: Level) => void; disabled?: boolean }) {
  return <label>Difficulty<select value={value} disabled={disabled} onChange={e => onChange(e.target.value as Level)}>{LEVEL_LIST.map(l => <option key={l} value={l}>{LEVELS[l].name}</option>)}</select></label>
}

/** Says how hard something was meant to be. What has no level shows nothing. */
export function LevelTag({ level }: { level?: Level }) {
  if (!level || !LEVELS[level]) return null
  const n = LEVEL_LIST.indexOf(level) + 1
  return <Badge className={`level-tag ${level}`} title={LEVELS[level].about}><svg width="15" height="12" viewBox="0 0 15 12" aria-hidden>{[0, 1, 2, 3].map(i => <rect key={i} x={i * 4} y={9 - i * 3} width="2.8" height={3 + i * 3} rx="0.8" opacity={i < n ? 1 : 0.25} />)}</svg>{LEVELS[level].name}</Badge>
}
