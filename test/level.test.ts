import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { backend } from '../src/lib/backend'
import { problemsOf } from '../src/lib/course'
import * as db from '../src/lib/db'
import { LEVEL_LIST, LEVELS, levelOf } from '../src/lib/level'
import { writePractice } from '../src/lib/practice'
import { makeQuiz } from '../src/lib/quiz'
import { reuseExam, writeExam } from '../src/lib/topicExam'
import type { CourseRec, FileRec, Level, PlanRec, Topic } from '../src/lib/types'
import { writeVariant } from '../src/lib/variant'
import { prompt, type Ask } from '../worker/prompts'

const course = { id: 'c', title: 'Maths', lang: 'en', createdAt: 0, importedAt: 0, moodleKey: null } as CourseRec
const topic: Topic = { id: 't', title: 'Slopes', summary: 'About slopes.', sources: [], problems: [] }
const problems = (word: string) => ({ text: `=== PROBLEM 1 ===\nTITLE: New\nPOINTS: 3\nCompute the ${word}.\n=== SOLUTION 1 ===\n$2$\n=== END ===`, model: 'm', cut: false })
let n = 0
beforeEach(async () => { db.openAccount(`level-${n++}`); await db.put('course', course); await db.put('plan', { id: 'c', courseId: 'c', topics: [topic], model: '', at: 0 } as PlanRec) })
afterEach(() => vi.restoreAllMocks())
const sets = async () => (await db.list('file', 'c')) as FileRec[]

describe('difficulty', () => {
  it('reaches the AI and stays with practice problems, quizzes and exams', async () => {
    const ai = vi.spyOn(backend, 'ai').mockResolvedValue(problems('slope'))
    await writePractice(course, topic, 'hard'); expect(ai.mock.calls[0][0]).toMatchObject({ level: 'hard', context: expect.stringContaining(LEVELS.hard.ask) })
    expect(levelOf((await sets())[0])).toBe('hard')
    const reused = await reuseExam(course, ['t'], 1); expect(levelOf((await db.get('file', reused.id))!)).toBe('hard')
    const exam = await writeExam(course, { ids: ['t'], count: 1, like: false, level: 'advanced' }, 'cloud'); expect(ai.mock.lastCall![0]).toMatchObject({ base: 'exam', level: 'advanced' }); expect(levelOf((await db.get('file', exam.id))!)).toBe('advanced')
    ai.mockResolvedValue({ text: '=== QUESTION 1 ===\nTYPE: TRUE\nIt is so.\nANSWER: true\nWHY: Yes.\n=== END ===', model: 'm', cut: false })
    expect((await makeQuiz(course, topic, 'truth', 'easy', 1, 'cloud')).level).toBe('easy'); expect(ai.mock.lastCall![0]).toMatchObject({ mode: 'quiz', level: 'easy' })
  })
  it('of a similar exercise is the chosen one, or that of the original', async () => {
    const ai = vi.spyOn(backend, 'ai').mockResolvedValue(problems('slope')); await writePractice(course, topic, 'easy')
    const p = problemsOf((await sets())[0])[0]
    ai.mockResolvedValue(problems('first')); const a = await writeVariant(course, p, null, 'numbers', 'cloud', undefined, 'advanced'); expect(a.marker.level).toBe('easy'); expect((ai.mock.lastCall![0] as Ask).level).toBeUndefined()
    ai.mockResolvedValue(problems('second')); const b = await writeVariant(course, p, null, 'setup', 'cloud', undefined, 'advanced'); expect(b.marker.level).toBe('advanced'); expect(ai.mock.lastCall![0]).toMatchObject({ level: 'advanced' })
    // Versions of different levels have none together.
    expect(levelOf(b.file)).toBeUndefined()
  })
  it('only shows where there was a choice', () => { expect(levelOf({ markers: [{ id: '1', label: '1', title: '', points: 1, page: 1, y: 0 }] })).toBeUndefined(); expect(levelOf({ markers: [] })).toBeUndefined() })
  it('only lets the advanced level leave the course', () => {
    for (const more of [{ mode: 'practice' }, { mode: 'practice', base: 'exam' }, { mode: 'practice', base: 'variant', twist: 'setup' }, { mode: 'quiz' }] as Partial<Ask>[]) for (const level of LEVEL_LIST) {
      const p = prompt({ lang: 'en', title: 'T', labels: [], ...more, level: level as Level } as Ask)
      expect(p.includes('Going beyond the course is wanted'), `${more.mode} ${more.base} ${level}`).toBe(level === 'advanced'); expect(p).not.toMatch(/undefined|\[object/)
      if (more.mode === 'practice' && !more.base) expect(p.includes('with what the chapter teaches')).toBe(level !== 'advanced')
    }
    expect(prompt({ mode: 'practice', base: 'variant', twist: 'setup', lang: 'en', title: 'T', labels: [] })).toContain('about the same amount of work')
  })
})
