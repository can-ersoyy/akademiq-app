import { expect, it } from 'vitest'
import { scratchOf } from '../src/lib/scratch'
import { padStyle } from '../src/lib/seat'

it('the scratchpad is beside texts and questions, not beside other paper or in an exam', () => {
  for (const r of ['/c/k', '/c/k/t/t1', '/c/k/learn/t1/2', '/c/k/quiz/q']) expect(scratchOf(r)).toBe('k')
  for (const r of ['/', '/daily', '/c', '/c/k/p/f/m', '/c/k/f/x', '/c/k/a/x', '/c/k/x/f', '/c/k/split/f']) expect(scratchOf(r)).toBe('')
})
it('its bubble is centred under aka', () => { expect(padStyle({ x: 1, y: 1 })).toEqual({ left: 'calc(20px + 1 * (100% - 86px))', top: 'calc(82px + 1 * (100dvh - 142px))' }) })
