import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
import type { CheckRec, FileRec, LessonRec, PlanRec, ProgressRec, QuizRec, ReviewRec, Topic } from '../src/lib/types'

vi.mock('../src/lib/pdf', () => ({ pdfOf: vi.fn(), loadPdf: vi.fn() }))
const { edgesOf, firstView, held, laterThan, layoutOf, masteryOf, NODE, toNode, wholeView, withNeeds, zoomAt } = await import('../src/lib/knowledge')
type Work = Parameters<typeof masteryOf>[1]

const topic = (id: string, title = id, more: Partial<Topic> = {}): Topic => ({ id, title, summary: '', sources: [], problems: [], ...more })
const plan = (topics: Topic[]): PlanRec => ({ id: 'c', courseId: 'c', topics, model: 'm', at: 1 })
const say = (topics: Topic[]) => edgesOf(topics).map(e => `${e.from}>${e.to} ${e.why}`)
const many = (n: number, more: (i: number) => Partial<Topic> = () => ({})) => Array.from({ length: n }, (_, i) => topic(`t${i}`, `T${i}`, more(i)))

describe('the links of the map', () => {
  it('are empty without topics or with one', () => { expect(edgesOf([])).toEqual([]); expect(edgesOf([topic('a')])).toEqual([]) })
  it('follow the course when nothing else is known', () => expect(say(many(3))).toEqual(['t0>t1 order', 't1>t2 order']))
  it('are found in names, telling words and shared problems', () => {
    expect(say([topic('a', 'Limits'), topic('b', 'Matrices'), topic('c', 'Derivatives', { summary: 'You use limits to find slopes.' })])).toEqual(['a>b order', 'a>c link'])
    expect(say([topic('a', 'Integral'), topic('b', 'Series'), topic('c', 'Improper integrals')])).toEqual(['a>b order', 'a>c link'])
    expect(say([topic('a', 'Aa', { problems: ['f/1'] }), topic('b', 'Bb'), topic('c', 'Cc', { problems: ['f/1'] })])).toEqual(['a>b order', 'a>c link'])
  })
  it('do not come from empty words or the subject of the course', () => {
    expect(say([topic('a', 'Introduction to sets'), topic('b', 'Rings'), topic('c', 'Introduction to maps')])).toEqual(['a>b order', 'b>c order'])
    expect(say(['Red', 'Blue', 'Green', 'Grey', 'Pink'].map((w, i) => topic(`t${i}`, `${w} networks`))).every(e => e.endsWith('order'))).toBe(true)
  })
  it('leave out guesses that only shorten a longer way', () => expect(say([topic('a', 'Limits'), topic('b', 'Slopes', { summary: 'limits' }), topic('c', 'Curves', { summary: 'limits and slopes' })])).toEqual(['a>b link', 'b>c link']))
  it('chosen ones replace the guesses, also when none is wanted', () => {
    expect(say([topic('a'), topic('b'), topic('c', 'c', { needs: ['a'] }), topic('d', 'd', { needs: [] })])).toEqual(['a>c set', 'a>b order'])
  })
  it('never form a circle, and ignore topics that are gone', () => {
    expect(say([topic('a', 'a', { needs: ['b', 'a', 'gone'] }), topic('b', 'b', { needs: ['a'] })])).toEqual(['b>a set'])
    // A guess gives way to what was chosen.
    expect(say([topic('a', 'a', { needs: ['b'] }), topic('b')])).toEqual(['b>a set'])
    const messy = many(20, i => (i % 3 ? {} : { needs: [`t${(i * 7) % 20}`, `t${(i + 5) % 20}`] })), left = new Set(messy.map(t => t.id)), edges = edgesOf(messy)
    for (let before = -1; before !== left.size;) { before = left.size; for (const id of [...left]) if (!edges.some(e => e.to === id && left.has(e.from))) left.delete(id) }
    expect(left.size).toBe(0)
  })
  it('can be chosen and guessed again', () => {
    const p = plan([topic('a'), topic('b'), topic('c')]), q = withNeeds(p, 'c', ['a'])
    expect(q.topics[2].needs).toEqual(['a']); expect(q.topics[0]).toBe(p.topics[0]); expect('needs' in withNeeds(q, 'c', undefined).topics[2]).toBe(false)
    expect([...laterThan([topic('a'), topic('b', 'b', { needs: ['a'] }), topic('c', 'c', { needs: ['b'] })], 'a')].sort()).toEqual(['b', 'c'])
  })
})

const NOW = new Date('2026-12-24T10:00'), T = NOW.getTime()
const sheet = (id: string, n: number, more: Partial<FileRec> = {}) => ({ id, courseId: 'c', path: id, name: id, folder: '', order: 1, sha: id, size: 1, mime: 'application/pdf', category: 'exercise', forId: null, bands: [], markers: Array.from({ length: n }, (_, i) => ({ id: `${i + 1}`, label: `${i + 1}`, title: '', points: 4, page: 1, y: 0 })), ...more }) as FileRec
const did = (id: string, status: ProgressRec['status'] = 'done'): ProgressRec => ({ id, courseId: 'c', status, pages: 1, at: T })
const check = (problemId: string, score: number, at = T) => ({ id: problemId + at, courseId: 'c', problemId, score, at, good: [], wrong: [], summary: '', model: '', official: false }) as CheckRec
const lesson = (id: string, n: number) => ({ id: `c/${id}`, courseId: 'c', sections: [], images: [], cards: Array.from({ length: n }, () => ({ q: 'q', a: 'a' })), model: '', at: 1 }) as LessonRec
const card = (id: string, i: number, due: string, n = 2): ReviewRec => ({ id: `card:c/${id}:${i}`, courseId: 'c', due, days: 3, n, factor: 2, at: T })
const quiz = (right: number[], more: Partial<QuizRec> = {}) => ({ id: 'q', courseId: 'c', topicId: 'a', title: '', questions: [], tries: right.map((r, i) => ({ id: `${i}`, at: i, seconds: 1, limit: 0, right: r, of: 10, wrong: [] })), model: '', at: 1, ...more }) as QuizRec
const of = (work: Partial<Work>, problems = ['s/1', 's/2']) => masteryOf(plan([topic('a', 'a', { problems })]), { files: [sheet('s', 2)], progress: [], checks: [], attempts: [], lessons: [], reviews: [], quizzes: [], ...work }, NOW).get('a')!

describe('how well a topic is known', () => {
  it('not started, in progress, mastered', () => {
    expect(of({})).toEqual({ status: 'new', done: 0, all: 2, due: 0, score: null, quiz: null })
    expect(of({ progress: [did('s/1', 'open')] }).status).toBe('new')
    expect(of({ progress: [did('s/1', 'started')] }).status).toBe('going')
    expect(of({ progress: [did('s/1')] })).toMatchObject({ status: 'going', done: 1, all: 2 })
    expect(of({ progress: [did('s/1'), did('s/2')] }).status).toBe('mastered')
  })
  it('weak checks ask for a review until a newer one is better', () => {
    const progress = [did('s/1'), did('s/2')]
    expect(of({ progress, checks: [check('s/1', 2)] })).toMatchObject({ status: 'review', score: 2 })
    expect(of({ progress, checks: [check('s/1', 2, T - 9), check('s/1', 5)] })).toMatchObject({ status: 'mastered', score: 5 })
  })
  it('questions that are due ask for a review, later ones do not', () => {
    const lessons = [lesson('a', 2)]
    expect(of({ lessons, reviews: [card('a', 0, '2026-12-24')] })).toMatchObject({ status: 'review', due: 1 })
    expect(of({ lessons, reviews: [card('a', 0, '2026-12-25')] })).toMatchObject({ status: 'going', due: 0 })
    // A question that is no longer in the topic counts for nothing.
    expect(of({ lessons, reviews: [card('a', 7, '2026-12-01')] }).status).toBe('new')
  })
  it('without problems its questions or a quiz decide', () => {
    const lessons = [lesson('a', 2)], late = '2027-01-09'
    expect(of({ lessons, reviews: [card('a', 0, late), card('a', 1, late, 1)] }, [])).toMatchObject({ status: 'going', done: 1, all: 2 })
    expect(of({ lessons, reviews: [card('a', 0, late), card('a', 1, late)] }, []).status).toBe('mastered')
    expect(of({ quizzes: [quiz([3, 9])] }, [])).toMatchObject({ status: 'mastered', quiz: 0.9 })
    expect(of({ quizzes: [quiz([9, 3])] }, []).status).toBe('review')
    expect(of({ quizzes: [quiz([3], { deleted: true })] }, []).status).toBe('new')
    expect(of({ quizzes: [quiz([10])] }).status).toBe('going')
  })
  it('counts AI practice, but no problems of replaced or deleted sheets', () => {
    expect(of({ files: [sheet('p', 1, { mime: 'text/x-practice', topicId: 'a' })], progress: [did('p/1')] })).toMatchObject({ status: 'mastered', done: 1, all: 1 })
    expect(of({ files: [sheet('s', 2, { replacedBy: 'x' })], progress: [did('s/1')] })).toMatchObject({ status: 'new', all: 0 })
  })
  it('a topic that was looked at again has begun', () => expect(of({ daily: { id: 'c', courseId: 'c', day: '2026-12-20', problems: [], cards: [], topics: [], ticked: {}, skipped: [], revised: { a: T }, at: 1 } }).status).toBe('going'))
})

describe('the layout', () => {
  it('works without topics, with one, and with many that never overlap', () => {
    expect(layoutOf([], [], true)).toMatchObject({ w: 0, h: 0, edges: [] })
    const one = layoutOf([topic('a')], [], false); expect(one.nodes.get('a')).toEqual({ x: one.w / 2, y: one.h / 2 })
    const list = many(60, i => (i && i % 4 === 0 ? { needs: [`t${i / 2}`] } : i % 5 === 0 ? { needs: [] } : {}))
    for (const down of [true, false]) {
      const edges = edgesOf(list), l = layoutOf(list, edges, down), at = [...l.nodes.values()]
      expect(at).toHaveLength(60)
      at.forEach((a, i) => at.slice(i + 1).forEach(b => expect(Math.abs(a.x - b.x) >= NODE.w || Math.abs(a.y - b.y) >= NODE.h).toBe(true)))
      for (const e of l.edges) { const a = l.nodes.get(e.from)!, b = l.nodes.get(e.to)!; expect(down ? b.y > a.y : b.x > a.x).toBe(true); expect(e.points.length).toBeGreaterThan(1) }
    }
  })
})

describe('the view', () => {
  const box = { w: 400, h: 500 }, chain = many(30), map = layoutOf(chain, edgesOf(chain), true)
  it('shows a small map whole, and a long one around the topic that is next', () => {
    const one = layoutOf([topic('a')], [], true), v = firstView(one, box, 'a')
    expect(v.k).toBe(1); expect(v.x + one.w / 2).toBeCloseTo(200); expect(v.y + one.h / 2).toBeCloseTo(250)
    const w = firstView(map, box, 't15'), at = map.nodes.get('t15')!
    expect(w.k).toBeGreaterThan(0.6); expect(at.y * w.k + w.y).toBeCloseTo(250)
    expect(firstView(map, box, 't0').y).toBe(16)
    expect(wholeView(map, box).k).toBeLessThan(0.6)
  })
  it('zooms around a point, within limits', () => {
    const v = zoomAt({ x: 10, y: 20, k: 1 }, 2, 100, 100); expect([(100 - v.x) / v.k, (100 - v.y) / v.k]).toEqual([90, 80])
    expect(zoomAt(v, 99, 0, 0).k).toBe(2); expect(zoomAt(v, 0, 0, 0).k).toBe(0.15)
  })
  it('never loses the map, and moves a topic out from under the card', () => {
    expect(held({ x: 9999, y: -99999, k: 1 }, map, box)).toEqual({ k: 1, x: 320, y: 80 - map.h })
    const v = toNode({ x: 0, y: 0, k: 1 }, { x: 200, y: 450 }, box, 200); expect(450 + NODE.h / 2 + v.y).toBe(500 - 200 - 16); expect(v.x).toBe(0)
  })
})
