import { describe, expect, test } from 'vitest'
import { assignTo, inherit, placesOf } from '../src/lib/assign'
import { isRight, readQuiz } from '../src/lib/quiz'
import { merge } from '../src/lib/merge'
import { piecesOf } from '../worker/prompts'
import type { PlanRec } from '../src/lib/types'

const topic = (id: string, problems: string[]) => ({ id, title: id, summary: '', sources: [], problems })
const plan = { id: 'c', courseId: 'c', model: '', at: 0, topics: [topic('a', ['x/1', 'f/all', 'y/1']), topic('b', ['z/1']), topic('c', [])] } as PlanRec
describe('parts of a sheet and their topics', () => {
  test('new parts begin with the topics of the whole sheet, then follow the part before', () => {
    const p = inherit([{ id: '1' }, { id: 's', skip: true }, { id: '2' }, { id: '3' }], new Map([['2', ['b', 'c']]]), placesOf(plan, 'f'))
    expect([...p]).toEqual([['1', ['a']], ['2', ['b', 'c']], ['3', ['b', 'c']]])
    expect(inherit([{ id: '1' }, { id: '2' }], new Map(), new Map([['1', ['a']]]), new Set(['1', '2'])).get('2')).toEqual([])
  })
  test('one sheet for two topics, and nothing else moves', () => {
    const next = assignTo(plan, 'f', new Map([['1', ['a']], ['2', ['b', 'a']], ['3', ['b']]]), ['1', '2', '3'])
    expect(next.topics.map(t => t.problems)).toEqual([['x/1', 'f/1', 'f/2', 'y/1'], ['z/1', 'f/2', 'f/3'], []])
    expect(next.known).toContain('f'); expect(plan.topics[0].problems).toHaveLength(3)
  })
})

const text = `Sure!
=== QUESTION 1 ===
TYPE: ONE
What is $1+1$?
A) $1$
B) $2$
C) $3$
ANSWER: B
WHY: Count.
=== QUESTION 2 ===
**TYPE:** MANY
Which are even?
A) 2
B) 3
C) 4
**ANSWER:** A, C
**WHY:** Divide
by two.
=== QUESTION 3 ===
TYPE: TRUE
Every norm is convex.
ANSWER: true
WHY: Triangle inequality.
=== QUESTION 4 ===
TYPE: NUMBER
Half of $\\pi$?
ANSWER: pi/2
WHY: x
=== QUESTION 5 ===
TYPE: WORD
Name it.
ANSWER: gradient descent | Gradientenabstieg
WHY: x
=== QUESTION 6 ===
TYPE: ONE
No such letter
A) 1
B) 2
ANSWER: D
WHY: x
=== QUESTION 7 ===
TYPE: NUMBER
Cut
ANSWER: 1`
describe('quiz', () => {
  const back = (n: number) => Array.from({ length: n }, (_, i) => n - 1 - i), qs = readQuiz(text, true, back)
  test('is read, mixed, and left out where it cannot be graded', () => {
    expect(qs.map(q => q.type)).toEqual(['one', 'many', 'true', 'number', 'word'])
    expect(qs[0]).toEqual({ type: 'one', q: 'What is $1+1$?', options: ['$3$', '$2$', '$1$'], right: [1], why: 'Count.' })
    expect(qs[1].right).toEqual([0, 2]); expect(qs[1].options).toEqual(['4', '3', '2']); expect(qs[1].why).toBe('Divide\nby two.')
  })
  test('answers are graded', () => {
    expect([isRight(qs[0], [1]), isRight(qs[0], [0]), isRight(qs[0], undefined), isRight(qs[0], [])]).toEqual([true, false, null, null])
    expect([isRight(qs[1], [2, 0]), isRight(qs[1], [0])]).toEqual([true, false])
    expect([isRight(qs[3], '1.571'), isRight(qs[3], 'x = pi/2'), isRight(qs[3], '1,57'), isRight(qs[3], '2'), isRight(qs[3], 'abc')]).toEqual([true, true, true, false, false])
    expect([isRight(qs[4], 'Gradient-Descent'), isRight(qs[4], 'gradientenabstieg.'), isRight(qs[4], 'descent')]).toEqual([true, true, false])
  })
  test('results of two devices are joined', () => {
    const t = (id: string, at: number) => ({ id, at, seconds: 1, limit: 0, right: 1, of: 1, wrong: [] }), rec = (tries: object[]) => ({ id: 'q', tries })
    expect(merge('quiz', rec([t('a', 2)]), rec([t('b', 1), t('a', 2)])).data.tries.map((x: { id: string }) => x.id)).toEqual(['b', 'a'])
  })
  test('the AI is asked for it', () => expect(JSON.stringify(piecesOf({ mode: 'quiz', lang: 'de', title: 'T', labels: [], context: 'x' } as never, []))).toContain('=== QUESTION 1 ==='))
})
