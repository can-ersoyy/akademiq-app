import type { CropRec } from './types'

/** Two devices changed figures: each figure keeps its latest change. */
export function joinCrops(a: CropRec['figures'], b: CropRec['figures']): CropRec['figures'] {
  const out = { ...a }
  for (const [k, c] of Object.entries(b)) if (!out[k] || c.at > out[k].at) out[k] = c
  return out
}
