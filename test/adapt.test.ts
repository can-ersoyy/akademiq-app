import 'fake-indexeddb/auto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import * as db from '../src/lib/db'
import { backend } from '../src/lib/backend'
import { adaptTopic, clearAdapt, collectSignals, hasSignals, signalsFrom, signalText, splitAnswer } from '../src/lib/adapt'
import { forEyes } from '../src/lib/paste'
import type { CheckRec, CourseRec, LessonRec, QuizRec, StepsRec, Topic } from '../src/lib/types'

const course = { id: 'c', title: 'Maths', lang: 'en', createdAt: 0, importedAt: 0, moodleKey: null } as CourseRec
const topic = { id: 't', title: 'Descent', summary: 'S', sources: [], problems: [] } as Topic
const check = (score: number, at: number, problemId = 'p', what = `w${at}`) => ({ id: `k${at}`, courseId: 'c', problemId, at, score, wrong: [{ what, fix: 'f' }] }) as CheckRec
const question = (q: string) => ({ type: 'true' as const, q, why: `why ${q}` })
const steps = (missed: string[]) => ({ id: 'c/t/0', courseId: 'c', topicId: 't', steps: [{ title: 'S', text: '', questions: [question('one')] }], checkpoints: [{ afterStep: 0, questions: [question('point')] }], place: { i: 0, missed, at: 1 } }) as unknown as StepsRec
const quiz = (...tries: [number, number][]) => ({ id: 'z1', courseId: 'c', topicId: 't', title: 'Quiz', questions: [question('a'), question('b')], tries: tries.map(([right, of], i) => ({ id: `${i}`, at: i, seconds: 1, limit: 0, right, of, wrong: [1] })) }) as QuizRec
const none = { checks: [], steps: [], quizzes: [], terms: [], hints: 0 }

describe('signals', () => {
  it('are none without anything that went wrong', () => {
    expect(hasSignals(signalsFrom(none))).toBe(false)
    expect(hasSignals(signalsFrom({ ...none, checks: [check(4, 1)], steps: [steps([])], quizzes: [quiz(), quiz([7, 10])] }))).toBe(false)
    expect(signalText(signalsFrom(none))).toBe('')
  })
  it('take mistakes from low checks, and only from the latest of a problem', () => {
    expect(signalsFrom({ ...none, checks: [check(3.5, 1)] }).mistakes).toEqual([{ what: 'w1', fix: 'f' }])
    expect(signalsFrom({ ...none, checks: [check(5, 2), check(1, 1), check(2, 3, 'q')] }).mistakes.map(m => m.what)).toEqual(['w3'])
  })
  it('find missed questions of steps and checkpoints', () => {
    expect(signalsFrom({ ...none, steps: [steps(['0.0', 'c0.0', '4.2', '0.0'])] }).missed.map(m => m.q)).toEqual(['one', 'point'])
  })
  it('take quizzes whose latest try was weak', () => {
    expect(signalsFrom({ ...none, quizzes: [quiz([2, 2], [1, 2])] }).quizzes).toEqual([{ title: 'Quiz', right: 1, of: 2, questions: [{ q: 'b', why: 'why b' }] }])
    expect(signalsFrom({ ...none, quizzes: [quiz([0, 2], [2, 2])] }).quizzes).toEqual([])
  })
  it('are written as short lists', () => {
    const s = signalsFrom({ ...none, checks: [check(0, 1)], terms: ['Gradient', 'gradient ', ''], hints: 2 })
    expect(s.terms).toHaveLength(1)
    expect(signalText(s)).toMatch(/MISTAKES IN CHECKED WORK:\n- w1 Correct: f\n\nHAD THESE EXPLAINED:\n- gradient\n\nHINTS ASKED FOR ON THE PROBLEMS: 2$/)
  })
  it('the answer of the self-check is kept apart', () => {
    const text = 'Notes\n\nQuestion?\n=== ANSWER ===\nSecret'
    expect(splitAnswer(text)).toEqual({ notes: 'Notes\n\nQuestion?', answer: 'Secret' })
    expect(forEyes(text, 'adapt')).not.toContain('Secret')
  })
})

describe('the notes', () => {
  afterEach(() => vi.restoreAllMocks())
  it('are kept beside the text and can be removed', async () => {
    db.openAccount('adapt')
    const lesson = { id: 'c/t', courseId: 'c', sections: [{ kind: 'explanation', text: 'Text.' }], cards: [{ q: 'q', a: 'a' }], images: [], model: 'm', at: 1 } as LessonRec
    await db.put('lesson', lesson)
    await db.put('term', { id: 'x', courseId: 'c', place: 'c/t/idea#0', term: 'Gradient', at: 1 } as never)
    await db.put('term', { id: 'y', courseId: 'c', place: 'c/other/idea#0', term: 'Elsewhere', at: 1 } as never)
    const signals = await collectSignals('c', topic)
    expect(signals.terms).toEqual(['Gradient'])
    const ai = vi.spyOn(backend, 'ai').mockResolvedValue({ text: 'Notes', model: 'm2' })
    await adaptTopic(course, topic, lesson, signals)
    expect(ai.mock.calls[0][0]).toMatchObject({ mode: 'adapt', context: expect.stringContaining('- Gradient') })
    const got = (await db.get('lesson', 'c/t'))!
    expect(got).toMatchObject({ ...lesson, adapt: { text: 'Notes', summary: '1 weak spot', model: 'm2' } })
    await clearAdapt('c/t')
    expect(await db.get('lesson', 'c/t')).toEqual(lesson)
  })
})
