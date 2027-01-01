import { describe, expect, it } from 'vitest'
import { ACTIONS, buildItems, fold, isShortcut, move, score, search, type Item, type Records } from '../src/lib/command'
import type { CourseRec, FileRec, PlanRec, StepsRec, TermRec } from '../src/lib/types'

const course = (id: string, title: string, more: Partial<CourseRec> = {}) => ({ id, title, lang: 'en', moodleKey: null, createdAt: 0, importedAt: 0, ...more }) as CourseRec
const plan = (courseId: string, ...topics: [string, string][]) => ({ id: courseId, courseId, topics: topics.map(([id, title]) => ({ id, title, summary: '', sources: [], problems: [] })), model: 'm', at: 1 }) as PlanRec
const file = (courseId: string, id: string, name: string, more: Partial<FileRec> = {}) => ({ id, courseId, name, path: name, folder: '', category: 'exercise', mime: 'application/pdf', markers: [], ...more }) as FileRec
const steps = (courseId: string, topicId: string, n: number, place?: StepsRec['place']) => ({ id: `${courseId}/${topicId}/${n}`, courseId, topicId, title: `Part ${n}`, place }) as StepsRec
const term = (id: string, courseId: string, name: string, place: string, more: Partial<TermRec> = {}) => ({ id, courseId, term: name, place, ...more }) as TermRec
const marker = (id: string, label: string, title: string) => ({ id, label, title, points: null, page: 1, y: 0 })

const data: Records = {
  courses: [course('c1', 'Analysis'), course('c2', 'Old Analysis', { archived: 5 }), course('gone', 'Deleted', { deleted: true })],
  plans: [plan('c1', ['t1', 'Gradient descent'], ['t2', 'Series']), plan('c2', ['t1', 'Series']), plan('gone', ['t9', 'Hidden'])],
  steps: [steps('c1', 't1', 0, { i: 2, missed: [], at: 10 }), steps('c1', 't1', 1, { i: 1, missed: [], at: 20 }), steps('c1', 't2', 0, { i: 9, missed: [], at: 99, done: 99 }), steps('c2', 't1', 0, { i: 1, missed: [], at: 500 })],
  files: [file('c1', 'f1', 'Uebung_01.pdf', { markers: [marker('a b', '1.1', 'Limits'), { ...marker('s', '', 'Scratch'), skip: true }] }), file('c1', 'f2', 'notes.pdf', { category: 'note' }), file('c1', 'f3', 'old.pdf', { replacedBy: 'f1' }), file('gone', 'f4', 'hidden.pdf')],
  terms: [term('a', 'c1', 'Supremum', 'c1/t1/idea#0'), term('b', 'c1', 'Bound', 'f1/a b/problem#1'), term('c', 'c1', 'Infimum', 'chat/x/0#0'), term('d', 'c1', 'supremum', 'c1/t2/idea#0'), term('e', 'c1', 'Easy', 'c1/t1/idea#0', { simpler: true })],
}
const items = buildItems(data)
const byTitle = (title: string, list: Item[] = items) => list.find(i => i.title === title)
const flat = (q: string) => search(items, q).flatMap(g => g.items)

describe('the index', () => {
  it('leaves out what is deleted, replaced or only a note', () => {
    const all = items.map(i => i.title).join('|')
    expect(all).not.toMatch(/Deleted|Hidden|hidden|notes|old$|Scratch|Easy/)
  })
  it('links with the routes of the app', () => {
    expect(byTitle('Analysis')!.to).toBe('/c/c1')
    expect(byTitle('Gradient descent')!.to).toBe('/c/c1/t/t1')
    expect(byTitle('Small bite: Gradient descent')!.to).toBe('/c/c1/learn/t1')
    expect(byTitle('1.1 Limits')!.to).toBe('/c/c1/p/f1/a%20b')
    expect(byTitle('Übung 01')!.to).toBe('/c/c1/f/f1')
    expect(['Supremum', 'Bound', 'Infimum'].map(t => byTitle(t)!.to)).toEqual(['/c/c1/t/t1', '/c/c1/p/f1/a%20b', '/c/c1'])
    expect(items.filter(i => i.section === 'term')).toHaveLength(3)
  })
  it('continues the latest unfinished lesson of a course that is not archived', () => {
    expect(items.filter(i => i.section === 'continue')).toMatchObject([{ title: 'Continue small bite: Part 1', to: '/c/c1/learn/t1/2', sub: 'Gradient descent · Analysis' }])
    expect(buildItems({ ...data, steps: [] }).some(i => i.section === 'continue')).toBe(false)
  })
  it('has all the actions', () => {
    expect(ACTIONS.map(a => a.to).filter(Boolean).sort()).toEqual(['/', '/analytics', '/inbox', '/new', '/new/book', '/new/link', '/new/topic', '/settings'])
  })
})

describe('ranking', () => {
  const item = (title: string, more: Partial<Item> = {}): Item => ({ id: title, section: 'file', title, icon: 'file', ...more })
  it('puts exact, beginning, word, inside and letters in order one after the other', () => {
    const s = ['Graph', 'Graph theory', 'The graph', 'Subgraph', 'Greedy raph'].map(t => score(item(t), 'graph'))
    expect(s).toEqual([...s].sort((a, b) => b - a))
    expect(new Set(s).size).toBe(5)
    expect(s[4]).toBeGreaterThan(0)
  })
  it('needs every word, and looks at subtitles and keywords', () => {
    expect(score(item('Series', { sub: 'Analysis' }), 'series analysis')).toBeGreaterThan(0)
    expect(score(item('Series', { sub: 'Analysis' }), 'series algebra')).toBe(0)
    expect(score(item('Settings', { keywords: 'preferences' }), 'prefer')).toBeGreaterThan(0)
  })
  it('does not care about capitals and accents, and takes signs literally', () => {
    expect(fold('Übung Maß')).toBe('ubung mass')
    expect(flat('ubung').map(i => i.title)).toContain('Übung 01')
    expect(() => search(items, '([.*+?\\')).not.toThrow()
    expect(search(items, 'zzzzqq')).toEqual([])
  })
  it('ranks an archived course after the others, but finds it', () => {
    expect(flat('analysis').filter(i => i.section === 'course').map(i => i.title)).toEqual(['Analysis', 'Old Analysis'])
  })
})

describe('grouping', () => {
  it('suggests continue, actions and current courses before anything is typed', () => {
    const groups = search(items, '   ')
    expect(groups.map(g => g.section)).toEqual(['continue', 'action', 'course'])
    expect(groups[1].items).toHaveLength(ACTIONS.length)
    expect(groups[2].items.map(i => i.title)).toEqual(['Analysis'])
    expect(search(buildItems({ courses: [], plans: [], steps: [], files: [], terms: [] }), '').map(g => g.section)).toEqual(['action'])
  })
  it('puts the section with the best match first, each section once and not too long', () => {
    expect(search(items, 'supremum')[0].section).toBe('term')
    expect(search(items, 'continue')[0].section).toBe('continue')
    const many = Array.from({ length: 20 }, (_, i) => item(i))
    function item(i: number): Item { return { id: String(i), section: 'file', title: 'Sheet ' + i, icon: 'file' } }
    expect(search(many, 'sheet')[0].items).toHaveLength(6)
    const sections = search(items, 's').map(g => g.section)
    expect(new Set(sections).size).toBe(sections.length)
  })
})

describe('keys', () => {
  const e = { key: 'k', metaKey: false, ctrlKey: true, altKey: false, shiftKey: false }
  it('takes Ctrl+K and Cmd+K only', () => {
    expect(isShortcut(e)).toBe(true)
    expect(isShortcut({ ...e, key: 'K', ctrlKey: false, metaKey: true })).toBe(true)
    for (const no of [{ ctrlKey: false }, { metaKey: true }, { altKey: true }, { shiftKey: true }, { repeat: true }, { isComposing: true }, { key: 'j' }]) expect(isShortcut({ ...e, ...no })).toBe(false)
  })
  it('goes around at both ends and survives an empty list', () => {
    expect([move(0, -1, 3), move(2, 1, 3), move(0, 1, 3), move(0, 1, 0), move(0, -1, 0)]).toEqual([2, 0, 1, 0, 0])
  })
})
