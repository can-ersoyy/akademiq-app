import 'fake-indexeddb/auto'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import * as db from '../src/lib/db'
import { backend } from '../src/lib/backend'
import { merge } from '../src/lib/merge'
import { makeAllSteps, makeSteps, makingAllOf, makingOf, openPart, partsOf, readSteps, savePlace, screensOf, stepsId, stopAllSteps } from '../src/lib/steps'
import { deleteTopic } from '../src/lib/topics'
import type { CourseRec, LessonRec, PlanRec, StepsRec, Topic } from '../src/lib/types'
import { piecesOf, type Ask } from '../worker/prompts'
import { shapeOf } from '../worker/shapes'

const long = (n: number) => 'This sentence explains a little more about the subject. '.repeat(n)
const course = { id: 'c', title: 'Maths', lang: 'en', createdAt: 0, importedAt: 0, moodleKey: null } as CourseRec, topic = { id: 't', title: 'Descent', summary: 'S', sources: [], problems: [] } as Topic
const lessonOf = (text: string) => ({ id: 'c/t', courseId: 'c', sections: [{ kind: 'explanation', text }], cards: [], images: [], model: 'm', at: 1 }) as LessonRec
const lesson = lessonOf(`### One\n\n${long(60)}\n\n### Two\n\n${long(60)}`)
const text = (answer: string) => `=== STEP 1 ===\nTITLE: The step\n${long(4)}\n\n\`\`\`example\nTITLE: E\n$1+1=2$\n\`\`\`\n=== QUESTION 1 ===\nTYPE: ONE\nWhat is $1+1$?\nA) $1$\nB) $2$\nC) $3$\nANSWER: ${answer}\nWHY: Count.\nHINT: Use fingers.\nIF A: You forgot one.\nIF B: Yes.\nIF C: One too many.\n=== QUESTION 2 ===\nTYPE: NUMBER\nHalf of 5?\nANSWER: 2.5\nWHY: $5/2$\nHINT: Divide.\nTAKEAWAY: Adding is easy.\n=== END ===`
const same = (n: number) => Array.from({ length: n }, (_, i) => i)

describe('parts of a topic', () => {
  it('follow the headings, and short ones are put together', () => {
    expect(partsOf(lesson, topic).map(p => p.title)).toEqual(['One', 'Two'])
    expect(partsOf(lessonOf(`### A\n\n${long(10)}\n\n### B\n\n${long(10)}\n\n### C\n\n${long(10)}`), topic).map(p => p.title)).toEqual(['Descent'])
    expect(partsOf(lessonOf(`### A\n\n${long(60)}\n\n\`\`\`python\n### no heading\n\`\`\`\n\n### B\n\n${long(60)}`), topic)).toHaveLength(2)
    expect(partsOf(lessonOf('Short.'), topic)).toEqual([])
  })
  it('a changed text is noticed', () => { expect(partsOf(lesson, topic)[0].sig).not.toBe(partsOf(lessonOf(lesson.sections[0].text.replace('little', 'lot')), topic)[0].sig) })
})
describe('reading what AI made', () => {
  it('keeps the words for every option with that option, however they are mixed', () => {
    const { steps, takeaway } = readSteps(text('B'), false, n => same(n).reverse())
    expect(takeaway).toBe('Adding is easy.'); expect(steps[0].title).toBe('The step'); expect(steps[0].text).toMatch(/```example\n[^`]*\n```$/)
    expect(steps[0].questions).toMatchObject([{ type: 'one', options: ['$3$', '$2$', '$1$'], right: [1], each: ['One too many.', 'Yes.', 'You forgot one.'], hint: 'Use fingers.', why: 'Count.' }, { type: 'number', answer: ['2.5'], hint: 'Divide.', why: '$5/2$' }])
  })
  it('the form of the schema is read the same way', () => {
    const a = { mode: 'steps', lang: 'en', title: 'T', labels: [] } as Ask, o = { steps: [{ title: 'The step', read: [{ kind: 'text', text: long(4) }], questions: [{ type: 'MANY', question: 'Which?', options: [{ text: 'x', right: true, said: 'Yes.' }, { text: 'y', right: false, said: 'No.' }], answer: [], hint: 'H', why: 'W' }, { type: 'TRUE', question: 'So?', options: [], answer: ['false'], hint: 'H2', why: 'W2' }] }], takeaway: 'Remember.' }
    // Only one is right, so it is no question with several answers.
    const written = shapeOf(a)!.write(o, true); expect(readSteps(written, false, same)).toMatchObject({ takeaway: 'Remember.', steps: [{ questions: [{ type: 'one', right: [0], each: ['Yes.', 'No.'], hint: 'H', why: 'W' }, { type: 'true', right: [1], hint: 'H2', why: 'W2' }] }] })
  })
  it('leaves out letters as options, repetitions, pieces without text and a broken end', () => {
    expect(readSteps(text('B').replace('A) $1$\nB) $2$\nC) $3$', 'A) A\nB) B\nC) C'), false).steps[0].questions.map(q => q.type)).toEqual(['number'])
    expect(readSteps(`${text('B').replace(/TAKEAWAY[\s\S]*/, '')}\n=== STEP 2 ===\nTITLE: X\nShort.\n=== STEP 3 ===\nTITLE: Y\n${long(4)}`, true).steps).toHaveLength(1)
  })
  it('the check asks for the same form', () => { const p = JSON.stringify(piecesOf({ mode: 'steps', stage: 'check', lang: 'de', title: 'T', labels: [] } as Ask, [])); expect(p).toContain('strict professor'); expect(p).toContain('IF A:'); expect(p).toContain('German') })
})
describe('making and learning', () => {
  let n = 0
  beforeEach(async () => { db.openAccount(`steps-${n++}`); await db.put('course', course); await db.put('plan', { id: 'c', courseId: 'c', topics: [topic], model: '', at: 0 } as PlanRec); await db.put('lesson', lesson) })
  afterEach(() => vi.restoreAllMocks())
  const id = stepsId('c', 't', 1), part = partsOf(lesson, topic)[1]
  it('the corrected version counts, and what was learned before is known', async () => {
    const ai = vi.spyOn(backend, 'ai').mockImplementation(async (a: any) => ({ text: text(a.stage === 'check' ? 'B' : 'A'), model: 'm', cut: false }))
    await makeSteps(course, topic, lesson, part, 'gemini:x')
    expect(ai.mock.calls.map(c => [(c[0] as any).stage, (c[0] as any).model])).toEqual([[undefined, 'gemini:x'], ['check', 'gemini:x']]); expect((ai.mock.calls[0][0] as any).context).toContain('- One'); expect((ai.mock.calls[1][0] as any).context).toContain('THE LESSON TO CHECK:')
    const r = (await db.get('steps', id))!, q = r.steps[0].questions[0]; expect(r).toMatchObject({ checked: true, sig: part.sig, topicId: 't' }); expect(q.options![q.right![0]]).toBe('$2$'); expect(makingOf(id)).toBeUndefined()
  })
  it('is not made again when it is there already', async () => {
    const ai = vi.spyOn(backend, 'ai').mockResolvedValue({ text: text('B'), model: 'm' })
    await openPart(course, topic, lesson, part); await openPart(course, topic, lesson, part); await Promise.all([makeSteps(course, topic, lesson, partsOf(lesson, topic)[0]), openPart(course, topic, lesson, partsOf(lesson, topic)[0])]); expect(ai).toHaveBeenCalledTimes(4)
  })
  it('if the check fails, the lesson stays and says so. If the first try fails, nothing is saved', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const ai = vi.spyOn(backend, 'ai').mockImplementation(async (a: any) => { if (a.stage) throw new Error('busy'); return { text: text('B'), model: 'm' } })
    await makeSteps(course, topic, lesson, part); expect((await db.get('steps', id))!.checked).toBe(false)
    ai.mockResolvedValue({ text: 'Sorry.', model: 'm' }); await makeSteps(course, topic, lesson, partsOf(lesson, topic)[0]); expect(await db.get('steps', stepsId('c', 't', 0))).toBeUndefined(); expect(makingOf(stepsId('c', 't', 0))).toMatchObject({ error: { message: 'no steps' } })
  })
  it('the place is remembered, missed questions come back, and a deleted topic takes its lessons along', async () => {
    vi.spyOn(backend, 'ai').mockResolvedValue({ text: text('B'), model: 'm' }); await makeSteps(course, topic, lesson, part)
    const r = (await db.get('steps', id))!; expect(screensOf(r, ['0.1'])).toEqual([{ s: 0, q: -1 }, { s: 0, q: 0 }, { s: 0, q: 1 }, { s: 0, q: 1, again: true }])
    await savePlace(id, r.at, { i: 2, missed: ['0.1'] }); expect((await db.get('steps', id))!.place).toMatchObject({ i: 2, missed: ['0.1'] })
    await savePlace(id, r.at - 5, { i: 0, missed: [] }); expect((await db.get('steps', id))!.place!.i).toBe(2)
    await deleteTopic('c', 't'); expect(await db.get('steps', id)).toBeUndefined()
  })
  it('of two devices, the later place counts, but only within the same lesson', () => {
    const r = (at: number, i: number, t: number) => ({ id, at, place: { i, missed: [], at: t } }) as unknown as StepsRec
    expect(merge('steps', r(1, 2, 5), r(1, 4, 9)).data.place.i).toBe(4); expect(merge('steps', r(1, 2, 9), r(1, 4, 5)).data.place.i).toBe(2); expect(merge('steps', r(2, 0, 1), r(1, 4, 9)).data).toMatchObject({ at: 2, place: { i: 0 } })
    expect(merge('steps', r(1, 2, 9), { ...r(1, 4, 5), gone: true }).data.gone).toBe(true)
  })
  it('makeAllSteps runs parts sequentially with the chosen model and can be stopped', async () => {
    const all = partsOf(lesson, topic), seen: string[] = []
    vi.spyOn(backend, 'ai').mockImplementation(async (a: any) => { seen.push(`${a.model}:${a.stage ?? 'write'}`); if (seen.length === 2) stopAllSteps('c', 't'); return { text: text('B'), model: 'm' } })
    await makeAllSteps(course, topic, lesson, all, 'gemini:x')
    expect(seen).toEqual(['gemini:x:write', 'gemini:x:check'])
    expect(await db.get('steps', stepsId('c', 't', 0))).toBeDefined()
    expect(await db.get('steps', stepsId('c', 't', 1))).toBeUndefined()
    expect(makingAllOf('c', 't')).toBeUndefined()
  })
})
