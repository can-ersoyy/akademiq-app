// Figures whose cut or size was changed by hand.
import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
vi.mock('../src/lib/sync', () => ({ syncSoon: () => {} }))
import { dragCrop, LEAST, saveCrop, WHOLE, withMargin, type Box } from '../src/lib/crops'
import * as db from '../src/lib/db'
import { merge } from '../src/lib/merge'

const box: Box = [200, 300, 600, 700]
describe('the frame', () => {
  it('moves only the sides that are held', () => {
    expect(dragCrop(box, 'n', 50, -40)).toEqual([160, 300, 600, 700]); expect(dragCrop(box, 'se', 50, 40)).toEqual([200, 300, 640, 750])
    expect(dragCrop(box, 'w', -50, 40)).toEqual([200, 250, 600, 700])
  })
  it('stays on the page and never closes', () => {
    expect(dragCrop(box, 'nw', -9999, -9999)).toEqual([0, 0, 600, 700]); expect(dragCrop(box, 'e', -9999, 0)).toEqual([200, 300, 600, 300 + LEAST])
    expect(dragCrop(box, 'move', 9999, -9999)).toEqual([0, 600, 400, 1000]); expect(dragCrop(WHOLE, 'move', 50, 50)).toEqual(WHOLE)
  })
  it('has a margin around what the AI chose', () => { expect(withMargin([5, 300, 995, 700])).toEqual([0, 288, 1000, 712]) })
})
describe('what is kept', () => {
  it('changes one figure, keeps its other change, and goes back', async () => {
    db.openAccount('local')
    await saveCrop('c', 'a', { w: 60 }); await saveCrop('c', 'a', { box }); await saveCrop('c', 'b', { w: 30 })
    expect((await db.get('crop', 'c'))!.figures).toMatchObject({ a: { w: 60, box }, b: { w: 30 } })
    await saveCrop('c', 'a', null)
    expect((await db.get('crop', 'c'))!.figures.a).toEqual({ at: expect.any(Number) })
  })
  it('joins two devices, each figure with its latest change', () => {
    const rec = (figures: object) => ({ id: 'c', courseId: 'c', figures })
    expect(merge('crop', rec({ a: { w: 50, at: 2 }, b: { at: 9 } }), rec({ a: { w: 80, at: 3 }, b: { w: 40, at: 5 }, d: { w: 70, at: 1 } }))).toEqual({ data: rec({ a: { w: 80, at: 3 }, b: { at: 9 }, d: { w: 70, at: 1 } }), dirty: true })
  })
})
