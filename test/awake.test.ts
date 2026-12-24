import { beforeEach, expect, it, vi } from 'vitest'

const flush = async () => { for (let i = 0; i < 10; i++) await Promise.resolve() }
let on = 0, refuse = false, A: typeof import('../src/lib/awake'), fire: (e: string) => void, doc: any
beforeEach(async () => {
  vi.useFakeTimers(); vi.resetModules(); on = 0; refuse = false
  const heard: Record<string, () => void> = {}; fire = e => heard[e]()
  doc = { visibilityState: 'visible', addEventListener: (e: string, f: () => void) => { heard[e] = f } }; vi.stubGlobal('document', doc)
  vi.stubGlobal('navigator', { wakeLock: { request: async () => { if (refuse) throw new Error('low battery'); on++; const l: any = { released: false, f: () => {}, addEventListener: (_: string, f: () => void) => { l.f = f }, release: async () => { if (!l.released) { l.released = true; on--; l.f() } } }; last = l; return l } } })
  A = await import('../src/lib/awake')
})
let last: any
it('one lock for everything, until the last one ends', async () => {
  const a = A.stayAwake(), b = A.stayAwake(); await flush(); expect(on).toBe(1)
  a(); a(); vi.advanceTimersByTime(60_000); await flush(); expect(on).toBe(1)
  b(); const c = A.stayAwake(); vi.advanceTimersByTime(60_000); await flush(); expect(on).toBe(1)
  c(); vi.advanceTimersByTime(60_000); await flush(); expect(on).toBe(0)
})
it('asks again after the app was in the background, and after a refusal', async () => {
  refuse = true; const a = A.stayAwake(); await flush(); expect(on).toBe(0); refuse = false; fire('pointerdown'); await flush(); expect(on).toBe(1)
  doc.visibilityState = 'hidden'; await last.release(); fire('visibilitychange'); await flush(); expect(on).toBe(0)
  doc.visibilityState = 'visible'; fire('visibilitychange'); await flush(); expect(on).toBe(1); a()
})
it('a failure lets go too, and browsers without it still work', async () => {
  await expect(A.awakeFor(async () => { throw new Error('x') })).rejects.toThrow('x'); vi.advanceTimersByTime(60_000); await flush(); expect(on).toBe(0)
  vi.stubGlobal('navigator', {}); expect(await A.awakeFor(async () => 1)).toBe(1)
})
