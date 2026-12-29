import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as db from '../src/lib/db'
import { backend } from '../src/lib/backend'
import { PRACTICE, problemsOf } from '../src/lib/course'
import { merge } from '../src/lib/merge'
import type { CourseRec, FileRec, PlanRec, TypesetRec } from '../src/lib/types'
import { canVary, writeVariant } from '../src/lib/variant'
import { structured, type Ask } from '../worker/prompts'
import { shapeOf } from '../worker/shapes'

const course = { id: 'c', title: 'Maths', lang: 'en', createdAt: 0, importedAt: 0, moodleKey: null } as CourseRec
const sheet = { id: 'f', courseId: 'c', path: 'a', name: 'Exercise 3.pdf', folder: '', order: 1, sha: 'practice-f', size: 0, mime: PRACTICE, category: 'exercise', forId: null, bands: [], markers: [{ id: '1', label: '1', title: 'Gradient', points: 7, page: 1, y: 0 }] } as FileRec
const answer = (n: number) => ({ text: `=== PROBLEM 1 ===\nTITLE: New\nPOINTS: 3\nCompute $${n}+1$.\n=== SOLUTION 1 ===\n$${n + 1}$\n=== END ===`, model: 'm', cut: false })
let n = 0
beforeEach(async () => {
  db.openAccount(`variant-${n++}`)
  await db.put('course', course); await db.put('file', sheet); await db.put('plan', { id: 'c', courseId: 'c', topics: [{ id: 't', title: 'T', summary: '', sources: [], problems: ['f/1'] }], model: '', at: 0 } as PlanRec)
  await db.put('typeset', { id: 'f/1', courseId: 'c', sha: sheet.sha, solutionSha: 'ai', text: 'Compute $1+1$.', solution: '$2$', images: [], doubt: false, model: '', at: 0 } as TypesetRec)
})
afterEach(() => vi.restoreAllMocks())

describe('similar exercises', () => {
  it('keeps every version of an exercise in one file, with its topic, points and solution', async () => {
    let i = 4
    const ai = vi.spyOn(backend, 'ai').mockImplementation(async () => answer(i++)), p = problemsOf(sheet)[0]
    const a = await writeVariant(course, p, null, 'numbers', 'cloud', 'gemini:x'), b = await writeVariant(course, a, null, 'setup')
    expect(ai.mock.calls[0][0]).toMatchObject({ mode: 'practice', base: 'variant', twist: 'numbers', model: 'gemini:x', points: 7 }); expect((ai.mock.calls[0][0] as any).context).toContain('MODEL SOLUTION:\n$2$')
    // A version of a version belongs to the original, and knows what exists.
    expect((ai.mock.calls[1][0] as any).context).toContain('- Compute $4+1$.')
    expect(b.file.id).toBe(a.file.id); expect(b.file).toMatchObject({ variantOf: 'f/1', topicId: 't', name: 'Similar to Exercise 3, 1 Gradient' }); expect(b.file.markers.map(m => [m.label, m.points])).toEqual([['1', 7], ['2', 7]])
    expect(await db.get('typeset', b.key)).toMatchObject({ text: 'Compute $5+1$.', solution: '$6$', sha: b.file.sha })
    expect(await db.get('typeset', 'f/1')).toMatchObject({ text: 'Compute $1+1$.' })
  })
  it('saves nothing if the answer is a copy or no exercise', async () => {
    const ai = vi.spyOn(backend, 'ai').mockResolvedValue(answer(1)), p = problemsOf(sheet)[0]
    await expect(writeVariant(course, p, null, 'numbers')).rejects.toThrow('no variant')
    ai.mockResolvedValue({ text: 'Sorry.', model: 'm' }); await expect(writeVariant(course, p, null, 'numbers')).rejects.toThrow('no variant')
    expect(await db.list('file', 'c')).toHaveLength(1)
  })
  it('starts a new file after the old one was removed', async () => {
    let i = 4
    vi.spyOn(backend, 'ai').mockImplementation(async () => answer(i++))
    const p = problemsOf(sheet)[0], a = await writeVariant(course, p, null, 'numbers')
    await db.update('file', a.file.id, f => ({ ...f!, deleted: true }))
    expect((await writeVariant(course, p, null, 'numbers')).file.id).not.toBe(a.file.id)
  })
  it('loses no version when two devices made one each', () => {
    const m = (id: string) => ({ id, label: '9', title: id, points: 1, page: 1, y: 0 }), was = { ...sheet, variantOf: 'x', markers: [m('a')] }
    const r = merge('file', { ...was, markers: [m('a'), m('mine')] }, { ...was, markers: [m('a'), m('theirs')] }, was)
    expect(r.data.markers.map((x: any) => [x.id, x.label])).toEqual([['a', '1'], ['theirs', '2'], ['mine', '3']]); expect(r.dirty).toBe(true)
  })
  it('is not offered for a whole sheet with separate problems', () => { expect(problemsOf({ ...sheet, whole: true }).map(canVary)).toEqual([true, false]); expect(canVary(problemsOf({ ...sheet, markers: [] })[0])).toBe(true) })
  it('asks for other things if only the numbers change', () => {
    const words = (twist: Ask['twist']) => { const a: Ask = { mode: 'practice', base: 'variant', twist, lang: 'en', title: 'T', labels: [] }; return structured(a, shapeOf(a)!) }
    expect(words('numbers')).toContain('Keep the situation'); expect(words('setup')).toContain('Change the setup slightly')
  })
})
