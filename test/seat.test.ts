// The bubble and the window of aka can be put anywhere, and never leave the screen.
import { describe, expect, it } from 'vitest'
import { nudged, readSeat, seatAt, seatStyle } from '../src/lib/seat'
import { MARGIN, moveBox, readBox } from '../src/lib/resize'

const room = { width: 1024, height: 768 }
describe('the bubble', () => {
  it('stays where it is dropped, not only at a side', () => { const s = seatAt(400, 200, room); expect(14 + s.x * (1024 - 86)).toBeCloseTo(400); expect(14 + s.y * (768 - 142)).toBeCloseTo(200) })
  it('never leaves the screen', () => { expect(seatAt(-500, 9999, room)).toEqual({ x: 0, y: 1 }); expect(nudged({ x: 0.95, y: 0.02 }, 0.08, -0.08)).toEqual({ x: 1, y: 0 }); expect(seatAt(5, 5, { width: 10, height: 10 })).toEqual({ x: 0, y: 0 }) })
  it('is placed in shares of the window', () => { expect(seatStyle({ x: 0.5, y: 1 })).toEqual({ left: 'calc(14px + 0.5 * (100% - 86px))', top: 'calc(14px + 1 * (100dvh - 142px))' }) })
  it('reads what was kept, also by earlier versions', () => {
    expect(readSeat('{"x":0.3,"y":0.2}', 768)).toEqual({ x: 0.3, y: 0.2 }); expect(readSeat('{"x":7,"y":-1}', 768)).toEqual({ x: 1, y: 0 })
    expect(readSeat('{"right":true,"y":0.96}', 768)).toEqual({ x: 1, y: 1 }); const old = readSeat('{"right":false,"y":0.5}', 768)!; expect(old.x).toBe(0); expect(old.y).toBeCloseTo((768 / 2 - 29 - 14) / (768 - 142))
    for (const bad of [null, '', 'null', '{}', '{"y":0.5}', '{"right":true,"y":"1"}']) expect(readSeat(bad, 768)).toBeNull()
  })
})
describe('the window', () => {
  const from = { x: { start: 300, size: 400 }, y: { start: 100, size: 500 } }
  it('is moved as a whole', () => { expect(moveBox(from, -70, 45, room)).toEqual({ x: { start: 230, size: 400 }, y: { start: 145, size: 500 } }) })
  it('stops at the end of the screen', () => {
    expect(moveBox(from, 9999, 9999, room)).toEqual({ x: { start: 1024 - MARGIN - 400, size: 400 }, y: { start: 768 - MARGIN - 500, size: 500 } })
    expect(moveBox(from, -9999, -9999, room)).toEqual({ x: { start: MARGIN, size: 400 }, y: { start: MARGIN, size: 500 } })
  })
  it('remembers its place only together with its size', () => {
    const min = { width: 320, height: 420 }
    expect(readBox('{"width":400,"height":500,"x":30,"y":-4}', min)).toEqual({ width: 400, height: 500, x: 30, y: -4 })
    expect(readBox('{"width":400,"x":30,"y":40}', min)).toEqual({ width: 400 }); expect(readBox('{"width":400,"height":500,"x":"1","y":4}', min)).toEqual({ width: 400, height: 500 }); expect(readBox(null, min)).toEqual({})
  })
})
