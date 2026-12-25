import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
import type { FileRec, ProgressRec, Topic } from '../src/lib/types'

vi.mock('../src/lib/pdf', () => ({ pdfOf: vi.fn(), loadPdf: vi.fn() }))
Object.assign(globalThis, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }), localStorage: { getItem: () => null, setItem() {}, removeItem() {} } })
const { countOf, daysTo, match, problemCells, resumeOf, statusOf, topicCells } = await import('../src/ui/folio/overview')
const { hasPart, openPart, PARTS } = await import('../src/lib/parts')
const { problemsOf } = await import('../src/lib/course')
type Book = Parameters<typeof countOf>[0]

const sheet = (id: string, n: number, more: Partial<FileRec> = {}): FileRec => ({ id, courseId: 'c', path: id, name: id, folder: '', order: 1, sha: id, size: 1, mime: 'application/pdf', category: 'exercise', forId: null, bands: [], markers: Array.from({ length: n }, (_, i) => ({ id: `${i + 1}`, label: `${i + 1}`, title: 'P', points: 4, page: 1, y: 0 })), ...more })
const topic = (id: string, problems: string[] = []): Topic => ({ id, title: 'Topic ' + id, summary: '', sources: [], problems })
const did = (id: string, status: ProgressRec['status'], at = 1): ProgressRec => ({ id, courseId: 'c', status, pages: 1, at })
const book = (id: string, more: Partial<Book> = {}): Book => ({ course: { id, title: id, lang: 'en', moodleKey: null, createdAt: 1, importedAt: 1 }, plan: { id, courseId: id, model: 'm', at: 1, topics: [topic('t1', ['a/1', 'a/2']), topic('t2', ['b/1']), topic('t3')] }, files: [sheet('a', 2), sheet('b', 1)], progress: [], lessons: new Set(['t3']), ...more })

describe('the registers of Folio', () => {
  it('a topic is done with all its problems, and started with the first', () => {
    const cells = topicCells(book('c', { progress: [did('a/1', 'done'), did('a/2', 'done'), did('b/1', 'started')] }))
    expect(cells.map(c => [c.label, c.state, c.note])).toEqual([['1', 'done', '2 of 2 problems done'], ['2', 'started', '0 of 1 problems done'], ['3', 'open', 'to read']])
    expect(cells[1].href).toBe('#/c/c/t/t2')
  })
  it('counts problems that AI wrote for a topic, and leaves out what a newer file replaced', () => {
    const files = [sheet('a', 2, { replacedBy: 'x' }), sheet('b', 1), sheet('q', 3, { mime: 'text/x-practice', topicId: 't3' })], b = book('c', { files, progress: [did('q/1', 'done')] })
    expect(countOf(b)).toEqual({ all: 4, done: 1 })
    expect(topicCells(b).map(c => c.note)).toEqual(['not written yet', '0 of 1 problems done', '1 of 3 problems done'])
  })
  it('says what every problem is, also without its colour', () => {
    const cells = problemCells(problemsOf(sheet('a', 3)), statusOf({ progress: [did('a/2', 'done')] }), p => p.marker.title, p => '#' + p.key)
    expect(cells.map(c => [c.label, c.state, c.note, c.href])).toEqual([['1', 'open', undefined, '#a/1'], ['2', 'done', 'done', '#a/2'], ['3', 'open', undefined, '#a/3']])
  })
})

describe('where to go on', () => {
  const where = (...books: Book[]) => { const r = resumeOf(books); return r && [r.book.course.id, r.why, r.problem?.key ?? null, r.topic?.id ?? null] }
  it('a problem that was begun comes first, in the course that was worked on last', () => {
    const old = book('old', { progress: [did('a/1', 'started', 5)] }), last = book('last', { progress: [did('a/1', 'done', 6), did('a/2', 'started', 9)] })
    expect(where(old, last)).toEqual(['last', 'going', 'a/2', 't1'])
  })
  it('after a problem that is done comes the next one, then the next topic', () => {
    expect(where(book('c', { progress: [did('a/1', 'done', 5)] }))).toEqual(['c', 'next', 'a/2', 't1'])
    expect(where(book('c', { progress: [did('a/1', 'done', 5), did('a/2', 'done', 6)] }))).toEqual(['c', 'next', null, 't2'])
  })
  it('a new course begins with its first topic, and an empty or archived one leads nowhere', () => {
    expect(where(book('c'))).toEqual(['c', 'new', null, 't1'])
    expect(where(book('c', { plan: undefined, files: [], lessons: new Set() }))).toBeNull()
    const b = book('c'); expect(where({ ...b, course: { ...b.course, archived: 5 } })).toBeNull(); expect(resumeOf([])).toBeNull()
  })
  it('a course that is only sheets goes through them', () => { expect(where(book('c', { plan: undefined, progress: [did('a/1', 'done', 5)] }))).toEqual(['c', 'next', 'a/2', null]) })
})

describe('the go-to box', () => {
  const t = (title: string, kind = 'Courses', sub?: string) => ({ key: title, title, kind, icon: 'book', sub, href: '/' })
  const list = [t('Linear Algebra'), t('Analysis'), t('Eigenvalues', 'Topics', 'Topic 4, Linear Algebra'), t('Real analysis', 'Topics'), t('Équations', 'Topics')]
  it('finds all words in any order, beginnings first, also without accents', () => {
    expect(match(list, 'analysis').map(x => x.title)).toEqual(['Analysis', 'Real analysis'])
    expect(match(list, 'algebra eigen').map(x => x.title)).toEqual(['Eigenvalues'])
    expect(match(list, 'equ').map(x => x.title)).toEqual(['Équations'])
    expect(match(list, 'nothing')).toEqual([])
  })
  it('shows no topics before anything is typed, because there can be hundreds', () => { expect(match(list, ' ').map(x => x.title)).toEqual(['Linear Algebra', 'Analysis']) })
})

describe('days and parts', () => {
  it('counts whole days, whatever the time is', () => {
    expect(daysTo('2027-01-17', new Date('2026-12-25T23:59'))).toBe(23); expect(daysTo('2027-01-17', new Date('2026-12-25T00:01'))).toBe(23)
    expect(daysTo('2026-12-25', new Date('2026-12-25T20:00'))).toBe(0); expect(daysTo('2026-12-24', new Date('2026-12-25T08:00'))).toBe(-1)
  })
  it('a course shows the parts that have something, and opens another one if the one of an address is empty', () => {
    const what = { files: [sheet('a', 2)], plan: undefined, reviewable: false }, has = (p: string) => hasPart(p, what)
    expect(PARTS.map(([p]) => p).filter(has)).toEqual(['exercises', 'forensics', 'notebooks', 'sort'])
    expect(openPart('', has)).toBe('exercises'); expect(openPart('notebooks', has)).toBe('notebooks')
    const full = { files: [sheet('a', 2), sheet('l', 0, { category: 'lecture' })], plan: book('c').plan, reviewable: true }
    expect(openPart('', p => hasPart(p, full))).toBe(''); expect(PARTS.map(([p]) => p).filter(p => hasPart(p, full))).toEqual(['', 'map', 'review', 'exercises', 'forensics', 'notebooks', 'files', 'sort'])
  })
})
