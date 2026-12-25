// Windows that are resized at their edges: what a drag does, and where it ends.
import { describe, expect, it } from 'vitest'
import { EDGES, fitSpan, MARGIN, readSize, resizeBox, resizeSpan } from '../src/lib/resize'

const from = { x: { start: 300, size: 400 }, y: { start: 200, size: 300 } }, min = { width: 260, height: 140 }, room = { width: 1000, height: 800 }
const drag = (edge: Parameters<typeof resizeBox>[1], dx: number, dy: number) => resizeBox(from, edge, dx, dy, min, room)

describe('dragging', () => {
  it('moves the end that is held and leaves the other one', () => {
    expect(drag('e', 50, 99)).toEqual({ x: { start: 300, size: 450 } })
    expect(drag('w', 50, 99)).toEqual({ x: { start: 350, size: 350 } })
    expect(drag('s', 99, -40)).toEqual({ y: { start: 200, size: 260 } })
    expect(drag('n', 99, -40)).toEqual({ y: { start: 160, size: 340 } })
  })
  it('moves both axes at a corner', () => {
    expect(drag('nw', -10, -20)).toEqual({ x: { start: 290, size: 410 }, y: { start: 180, size: 320 } })
    expect(drag('ne', 10, -20)).toEqual({ x: { start: 300, size: 410 }, y: { start: 180, size: 320 } })
    expect(drag('sw', -10, 20)).toEqual({ x: { start: 290, size: 410 }, y: { start: 200, size: 320 } })
    expect(drag('se', 10, 20)).toEqual({ x: { start: 300, size: 410 }, y: { start: 200, size: 320 } })
  })
  it('stops at the smallest size without pushing the window away', () => {
    expect(drag('se', -999, -999)).toEqual({ x: { start: 300, size: 260 }, y: { start: 200, size: 140 } })
    expect(drag('nw', 999, 999)).toEqual({ x: { start: 440, size: 260 }, y: { start: 360, size: 140 } })
  })
  it('never leaves the screen or gets too small, whatever is dragged', () => {
    for (const edge of EDGES) for (const dx of [-5000, 0, 5000]) for (const dy of [-5000, 0, 5000]) {
      const { x, y } = drag(edge, dx, dy)
      for (const [s, least, all] of [[x, min.width, room.width], [y, min.height, room.height]] as const) if (s) {
        expect(s.start).toBeGreaterThanOrEqual(MARGIN); expect(s.start + s.size).toBeLessThanOrEqual(all - MARGIN); expect(s.size).toBeGreaterThanOrEqual(least)
      }
    }
  })
  it('does not jump when the window starts below the smallest size', () => {
    const small = { start: 100, size: 90 }
    expect(resizeSpan(small, 1, 0, 140, 800)).toEqual(small)
    expect(resizeSpan(small, -1, 30, 140, 800)).toEqual(small)
    expect(resizeSpan(small, 1, 30, 140, 800)).toEqual({ start: 100, size: 120 })
  })
})

it('comes back onto a smaller screen', () => {
  expect(fitSpan({ start: 600, size: 300 }, 1000)).toEqual({ start: 600, size: 300 })
  expect(fitSpan({ start: 600, size: 300 }, 700)).toEqual({ start: 392, size: 300 })
  expect(fitSpan({ start: 600, size: 900 }, 700)).toEqual({ start: 8, size: 684 })
})

it('reads a kept size and ignores what is unusable', () => {
  expect(readSize('{"width":500.4,"height":600}', min)).toEqual({ width: 500, height: 600 })
  expect(readSize('{"width":10}', min)).toEqual({ width: 260 })
  expect(readSize('{"width":"500","height":-3}', min)).toEqual({})
  for (const bad of [null, '', 'x', 'null', '7', '{"width":1e999}']) expect(readSize(bad, min)).toEqual({})
})
