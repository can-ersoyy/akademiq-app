import { assign, misplaced } from '../src/lib/match'
import { BLOCK, cleanVisuals, formula, insertAfter } from '../src/lib/visuals'
import { describe, expect, it } from 'vitest'
import { bestSheet, classify, keyOf, type Sheet } from '../src/lib/classify'
import { findBands, matchMarker, readPoints, slicesOf, splitProblems, type DocText, type TextLine } from '../src/lib/split'
import { mergeInk } from '../src/lib/merge'
import { PressWatch } from '../src/pen/press'
import { readJson } from '../worker/ai'

const cat = (p: string) => classify(p, true).category
describe('sorting', () => {
  it('knows German and English names', () => {
    expect(cat('Übung/Übungsblatt 3.pdf')).toBe('exercise'); expect(cat('Übung/Übungsblatt 3 Lösung.pdf')).toBe('solution'); expect(cat('Klausuren/Klausur SS22.pdf')).toBe('exam')
    expect(cat('Week 1/Problem Set 2.pdf')).toBe('exercise'); expect(cat('Week 1/ps2_solutions.pdf')).toBe('solution'); expect(cat('Vorlesung/Kapitel 4.pdf')).toBe('lecture'); expect(cat('x/Lösungshinweise 2.pdf')).toBe('hint')
  })
  const sheets: Sheet[] = [1, 2, 11, 12].map(n => ({ id: `s${n}`, name: `Blatt_${String(n).padStart(2, '0')}.pdf`, folder: 'Übung', category: 'exercise' }))
  it('matches by number, not by similar digits', () => { for (const n of [1, 2, 11, 12]) expect(bestSheet({ name: `Lösung Blatt ${n}.pdf`, folder: 'Übung' }, sheets, 'solution')?.id).toBe(`s${n}`) })
  it('keeps semesters apart', () => { expect(keyOf('Klausur WS2425 Lösung.pdf').semester).toBe('ws24'); const ex: Sheet[] = [{ id: 'a', name: 'WS2324 Angabe.pdf', folder: 'P', category: 'exam' }, { id: 'b', name: 'SS24 Angabe.pdf', folder: 'P', category: 'exam' }]; expect(bestSheet({ name: 'SS24 Lösung.pdf', folder: 'P' }, ex, 'solution')?.id).toBe('b'); expect(bestSheet({ name: 'SS25 Lösung.pdf', folder: 'P' }, ex, 'solution')).toBeNull() })
})
const doc = (rows: [number, number, string, string?][], pages = 2): DocText => ({ pages, landscape: false, bodyFont: 'body', bodySize: 10, lines: rows.map(([page, top, text, font = 'body']): TextLine => ({ page, x: 0.1, top, bottom: top + 0.015, text, font, size: 10 })) })
describe('splitting', () => {
  it('reads points in every notation', () => { for (const [s, n] of [['Titel (9 Punkte)', 9], ['T (4.5 credits)', 4.5], ['[(1+4)=5 points] You', 5], ['T (2,5 P.)', 2.5], ['T [10 points]', 10]] as const) expect(readPoints(s).points).toBe(n); expect(readPoints('Let f(x) = 3').points).toBeNull() })
  it('ignores references and score tables', () => {
    const d = doc([[1, 0.05, 'Aufgabe 9 Gesamt', 'b'], [1, 0.2, 'Aufgabe 1: Eins (2 Punkte)', 'b'], [1, 0.3, 'Aufgabe 2 benutzt dies'], [1, 0.5, 'Aufgabe 2: Zwei (3 Punkte)', 'b'], [2, 0.3, 'Aufgabe 3: Drei', 'b']])
    const b = findBands(d), m = splitProblems(d, b)
    expect(m.map(x => [x.label, x.title, x.points])).toEqual([['1', 'Eins', 2], ['2', 'Zwei', 3], ['3', 'Drei', null]])
    expect(slicesOf(m, 1, b).map(s => s.page)).toEqual([1, 2]); expect(matchMarker(m[1], m, m)).toBe(1)
  })
  it('leaves a sheet without headings whole', () => { expect(splitProblems(doc([[1, 0.2, 'Nur Text']]), findBands(doc([[1, 0.2, 'Nur Text']])))).toEqual([]) })
})
describe('pen', () => {
  const feed = (w: PressWatch, ps: number[], dt = 8) => ps.map((p, i) => w.feed(p, i * dt, i)).indexOf(true)
  it('erases after a held hard press, not after a spike', () => { expect(feed(new PressWatch(0.8), [0.3, 0.4, 0.95, 0.4, 0.4, 0.5])).toBe(-1); expect(feed(new PressWatch(0.8), [0.3, 0.5, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9, 0.9])).toBeGreaterThan(5) })
  it('keeps what was written before the press', () => { const w = new PressWatch(0.8); const ps = [...Array(50).fill(0.4), ...Array(8).fill(0.95)]; const at = feed(w, ps); expect(w.keep(at * 8)).toBe(50) })
})
it('merges handwriting from two devices', () => {
  const s = (id: string) => ({ id, t: 'pen' as const, c: '', w: 1, p: [0, 0, 0] }), r = (ids: string[], removed: string[]) => ({ id: 'x', courseId: 'c', strokes: ids.map(s), removed })
  const m = mergeInk(r(['a', 'b', 'n1'], ['z']), r(['a', 'z', 'n2'], ['b']))
  expect(m.strokes.map(x => x.id).sort()).toEqual(['a', 'n1', 'n2']); expect(m.removed.sort()).toEqual(['b', 'z'])
})
it('reads AI answers with unescaped LaTeX', () => {
  expect(readJson('```json\n{"score": 4, "summary": "$\\frac{1}{2}$ and $\\theta$", "good": ["a\\nb", "$\\\\alpha$"]}\n```')).toEqual({ score: 4, summary: '$\\frac{1}{2}$ and $\\theta$', good: ['a\nb', '$\\alpha$'] })
})

import { coverage, readLesson, readPlan, readSorting, readTypeset } from '../src/lib/parse'
import { restAfter } from '../worker/ai'
describe('AI answers', () => {
  it('reads a topic plan and gives each problem to one topic', () => {
    const t = readPlan('Sure!\n**TOPIC** | Linear models | Fit a line\nPAGES | File 2 | 3-900\nPROBLEMS | P1, P2-P4, P99\nTOPIC | Trees | x\nPROBLEMS | P4, 5\nTOPIC | Empty | y', [{ id: 'a', pages: 9 }, { id: 'b', pages: 40 }], ['k1', 'k2', 'k3', 'k4', 'k5'])
    expect(t.map(x => [x.title, x.sources, x.problems])).toEqual([['Linear models', [{ fileId: 'b', from: 3, to: 40 }], ['k1', 'k2', 'k3', 'k4']], ['Trees', [], ['k5']]])
  })
  it('adds new material to existing topics', () => {
    const old = [{ id: 't1', title: 'A', summary: '', sources: [{ fileId: 'a', from: 1, to: 2 }], problems: ['x'] }]
    const t = readPlan('TOPIC | T1 | \nPROBLEMS | P1\nTOPIC | New one | y\nPAGES | 1 | 1-5', [{ id: 'b', pages: 5 }], ['k1'], old)
    expect(t.map(x => [x.id, x.title, x.problems, x.sources.length])).toEqual([['t1', 'A', ['x', 'k1'], 1], ['t2', 'New one', [], 1]]); expect(old[0].problems).toEqual(['x'])
  })
  it('reads how files were sorted', () => { const s = readSorting('COURSE | Lineare Algebra\nF1 | exam | - | Klausur SS23\n- **F2** | solution | f1 | Lösung: SS23\nF3 | nonsense | - | x'); expect(s.course).toBe('Lineare Algebra'); expect([...s.files]).toEqual([[1, { category: 'exam', to: null, title: 'Klausur SS23' }], [2, { category: 'solution', to: 'F1', title: 'Lösung SS23' }]]) })
  it('reads lessons and cards', () => { const l = readLesson('=== IDEA ===\nI\n=== EXPLANATION ===\n### A\ntext $a=b$\n=== CARDS ===\nQ: What?\nA: This,\nand that.\n\nQ: Why $x$?\nA: Because.\n=== END ===')!; expect(l.sections.map(s => s.kind)).toEqual(['idea', 'explanation']); expect(l.cards).toEqual([{ q: 'What?', a: 'This,\nand that.' }, { q: 'Why $x$?', a: 'Because.' }]); expect(readLesson('no markers')).toBeNull() })
  it('drops a problem that was cut off', () => { const s = '=== PROBLEM 1 ===\none\n=== SOLUTION 1 ===\nnone\n=== PROBLEM 2 ===\ntw'; expect([...readTypeset(s, true)]).toEqual([[1, { text: 'one', solution: '' }]]); expect(readTypeset(s, false).size).toBe(2) })
  it('notices missing text', () => { const pdf = 'Bestimmen Sie die Differentialgleichung zur Beschreibung des Motors. Eingangsgröße sei die Eingangsspannung, Ausgangs-\ngröße sei das Drehmoment'; expect(coverage(pdf, '**a)** Bestimmen Sie die Differentialgleichung zur Beschreibung des Motors. Eingangsgröße sei die Eingangsspannung, Ausgangsgröße sei das Drehmoment')).toBe(1); expect(coverage(pdf, 'Bestimmen Sie die Gleichung')).toBeLessThan(0.3) })
  it('knows how long a limit lasts', () => { const now = Date.UTC(2026, 11, 22, 12); expect(restAfter('"quotaId": "GenerateRequestsPerDayPerProjectPerModel-FreeTier"', now)).toBe(Date.UTC(2026, 11, 23, 8, 5)); expect(restAfter('"retryDelay": "37s"', now)).toBe(now + 39_000) })
})
import { byOrder, moved } from '../src/lib/order'
import { span, statsOf } from '../src/lib/stats'
import { merge } from '../src/lib/merge'
describe('courses and analytics', () => {
  const course = (id: string, importedAt: number, position?: number) => ({ id, title: id, lang: 'en' as const, moodleKey: null, createdAt: 0, importedAt, position })
  const file = (id: string, courseId: string, category: 'exercise' | 'exam', n: number) => ({ id, courseId, path: '', name: id, folder: '', order: 0, sha: '', size: 0, mime: '', category, forId: null, bands: [], markers: Array.from({ length: n }, (_, i) => ({ id: `${i}`, label: `${i}`, title: '', points: null, page: 1, y: 0 })) })
  it('keeps the chosen order and puts new courses first', () => {
    expect([course('a', 1, 1), course('b', 2, 0), course('new', 3)].sort(byOrder).map(c => c.id)).toEqual(['new', 'b', 'a'])
    expect([course('a', 1), course('b', 2)].sort(byOrder).map(c => c.id)).toEqual(['b', 'a']); expect(moved(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a'])
  })
  it('counts for all courses and for one', () => {
    const now = new Date(2026, 11, 22, 15), at = (d: number) => new Date(2026, 11, d, 10).getTime(), check = (id: string, problemId: string, courseId: string, t: number, score: number) => ({ id, problemId, courseId, at: t, score, good: [], wrong: [], summary: '', model: '', official: true })
    const all = { courses: [course('a', 1), course('b', 2)], files: [file('s', 'a', 'exercise', 3), file('e', 'b', 'exam', 2)], plans: [{ id: 'a', courseId: 'a', topics: [{ id: 't1', title: 'T', summary: '', sources: [], problems: ['s/0', 's/1', 'lost'] }], model: '', at: 0 }],
      progress: [{ id: 's/0', courseId: 'a', status: 'done' as const, pages: 1, at: at(20) }, { id: 'e/1', courseId: 'b', status: 'started' as const, pages: 1, at: at(18) }],
      checks: [check('1', 's/0', 'a', at(19), 1), check('2', 's/0', 'a', at(20), 4), check('3', 'e/1', 'b', at(18), 2)],
      times: [{ id: 'x', courseId: 'a', day: '2026-12-21', seconds: 3600 }, { id: 'y', courseId: 'b', day: '2026-12-10', seconds: 600 }] }
    const s = statsOf(all, null, now)
    expect([s.done, s.all, s.started, s.score, s.week, s.before, s.streak]).toEqual([1, 5, 1, 3, 3600, 600, 4]); expect(s.days.at(-2)).toEqual({ day: '2026-12-21', seconds: 3600 }); expect(s.again.map(x => x.problem.key)).toEqual(['e/1'])
    const a = statsOf(all, 'a', now); expect([a.done, a.all, a.score, a.total]).toEqual([1, 3, 4, 3600]); expect(a.topics).toMatchObject([{ done: 1, all: 2, score: 4 }])
    expect(span(4800)).toBe('1 h 20 min'); expect(merge('time', { seconds: 5 }, { seconds: 9 })).toEqual({ data: { seconds: 9 }, dirty: false })
  })
})
import { prompt } from '../worker/prompts'
it('hints: the prompt keeps the solution back, and two devices keep all hints', () => {
  const t = prompt({ mode: 'hint', lang: 'de', title: 'x', labels: [], hasSolution: true }); expect(t).toContain('not for the solution'); expect(t).toContain('German')
  const h = (id: string, at: number) => ({ id, at, text: id, model: '' })
  expect(merge('hint', { id: 'p', courseId: 'c', list: [h('a', 1), h('c', 3)] }, { id: 'p', courseId: 'c', list: [h('a', 1), h('b', 2)] }).data.list.map((x: any) => x.id)).toEqual(['a', 'b', 'c'])
})
import { clockText, guessMinutes, left, maxOf, totalOf } from '../src/lib/exam'
import { clean } from '../worker/ai'
it('exam mode: clock, length and points', () => {
  const mk = (id: string, points: number | null) => ({ id, label: id, title: '', points, page: 1, y: 0 }), file: any = { id: 'f', markers: [mk('1', 6), mk('2', 10), mk('3', null)], bands: [], intro: 'Bearbeitungszeit: 75 Minuten' }
  const a: any = { file, minutes: 60, used: 600_000, since: 1000, marks: { 1: { points: 3, late: { points: 5 } }, 2: { points: 4 } }, own: { 2: 9 } }
  expect(left(a, 61_000)).toBe(49 * 60_000); expect(left({ ...a, since: null }, 9e12)).toBe(50 * 60_000)
  expect([clockText(49 * 60_000), clockText(3_725_000), clockText(-65_000)]).toEqual(['49:00', '1:02:05', '+01:05']); expect(guessMinutes(file)).toBe(75); expect(guessMinutes({ ...file, intro: '' })).toBe(90)
  expect([...maxOf(a).values()]).toEqual([6, 10, 8]); expect(totalOf(a)).toEqual({ points: 12, late: 14, max: 24, open: 1, percent: 50 })
  expect(clean('{"score": 11.3}', 14).score).toBe(11.5); expect(clean('{"score": 11.3}').score).toBe(5)
  expect(prompt({ mode: 'check', lang: 'en', title: '', labels: [], exam: true, points: 14 })).toContain('score: 0 to 14')
})
import { chaptersFromText, exercisesOf, toChapters, topicsOf } from '../src/lib/book'
import { cite, readOutline, readPractice } from '../src/lib/parse'
import { arxivId, readAtom } from '../worker/sources'
describe('courses from topics, books and papers', () => {
  it('reads suggested topics, with pages for papers', () => {
    const r = readOutline('COURSE | Kalman\n**TOPIC** | Bayes | Know it. | Bayes theorem\nTOPIC | Method | Follow it\nPAGES | 1 | 3-99\nPAGES | 7 | 1-2', [{ pages: 12 }])
    expect(r.title).toBe('Kalman'); expect(r.topics).toEqual([{ title: 'Bayes', summary: 'Know it.', look: 'Bayes theorem', pages: [] }, { title: 'Method', summary: 'Follow it', look: undefined, pages: [{ file: 0, from: 3, to: 12 }] }])
  })
  it('reads practice problems and leaves out those without a solution or cut off', () => {
    const t = '=== PROBLEM 1 ===\nTITLE: Gain\nPOINTS: 6\n**a)** Compute $K$.\n=== SOLUTION 1 ===\n$K=1$\n=== PROBLEM 2 ===\nTITLE: No answer\ntext\n=== SOLUTION 2 ===\nnone\n=== PROBLEM 3 ===\nTITLE: X\ntext\n=== SOLUTION 3 ===\nhalf'
    expect(readPractice(t, false).length).toBe(2); expect(readPractice(t, true)).toEqual([{ title: 'Gain', points: 6, text: '**a)** Compute $K$.', solution: '$K=1$' }])
  })
  it('numbers only sources that are cited', () => {
    const c = cite([{ kind: 'idea', text: 'A [S3]. B [S1, S3]. C [S9].' }], ['a', 'b', 'c']); expect(c.sections[0].text).toBe('A [1]. B [2, 1]. C.'); expect(c.used).toEqual(['c', 'a'])
  })
  it('splits chapters into topics without losing pages', () => {
    const [c] = toChapters([{ title: '3 Models', page: 41, items: [{ title: '3.1 A', page: 41, items: [] }, { title: '3.2 B', page: 47, items: [] }, { title: '3.3 C', page: 58, items: [] }] }, { title: '4', page: 95, items: [] }], 200)
    expect([c.from, c.to]).toEqual([41, 94]); const t = topicsOf(c), seen = new Set(t.flatMap(x => Array.from({ length: x.pages[0].to - x.pages[0].from + 1 }, (_, i) => x.pages[0].from + i)))
    expect(seen.size).toBe(54); expect(Math.max(...t.map(x => x.pages[0].to - x.pages[0].from + 1))).toBeLessThanOrEqual(20); expect(topicsOf({ title: 'One', from: 1, to: 9, sections: [] })).toMatchObject([{ title: 'One', pages: [{ from: 1, to: 9 }] }])
  })
  const line = (page: number, top: number, text: string, size = 10, x = 0.1) => ({ page, x, top, bottom: top + 0.02, text, font: size > 10 ? 'B' : 'R', size }), doc = (lines: any[], pages: number) => ({ pages, lines, bodyFont: 'R', bodySize: 10, landscape: false })
  it('finds chapters and exercises in the text of a book', () => {
    const d = doc([line(2, 0.2, 'Chapter 1 Basics . . . . . 5', 10), line(5, 0.2, 'Chapter 1', 20), line(5, 0.25, 'Basics', 20), line(9, 0.2, 'Chapter 2: More', 20)], 12)
    expect(chaptersFromText(d)).toMatchObject([{ title: '1 Basics', from: 5, to: 8 }, { title: '2 More', from: 9, to: 12 }])
    const e = exercisesOf(doc([line(20, 0.1, '1 not an exercise'), line(22, 0.2, 'Exercises', 14), line(22, 0.3, '1. Show that this holds.'), line(22, 0.4, '2 apples', 10, 0.4), line(23, 0.3, '2. Compute the mean.'), line(23, 0.5, '3. Prove it.')], 60), 20, 24)
    expect(e.markers.filter(m => !m.skip).map(m => [m.label, m.page])).toEqual([['1', 22], ['2', 23], ['3', 23]]); expect(e.bands.length).toBe(24)
    const far = exercisesOf(doc([line(3, 0.3, 'Exercise 1.1 Do this', 12), line(8, 0.3, 'Exercise 1.2 Do that', 12)], 60), 1, 10); expect(far.markers.map(m => [m.label, m.page, !!m.skip])).toEqual([['1.1', 3, false], ['', 4, true], ['1.2', 8, false], ['', 9, true]])
  })
  it('accepts only arXiv numbers', () => {
    expect(['https://arxiv.org/abs/1706.03762v5', 'arXiv:1706.03762', 'arxiv.org/pdf/1706.03762.pdf', 'hep-th/9901001'].map(arxivId)).toEqual(['1706.03762v5', '1706.03762', '1706.03762', 'hep-th/9901001'])
    expect(['https://evil.org/abs/1706.03762', '../x', '1706.03762/../../a', ''].map(arxivId)).toEqual([null, null, null, null])
    expect(readAtom('<feed><title>q</title><entry><id>http://arxiv.org/abs/1.2v1</id><title>A &amp; B</title><summary> x\n y </summary></entry></feed>')).toEqual([{ id: '1.2v1', title: 'A & B', text: 'x y' }])
  })
  it('prompts fit where the course comes from', () => {
    const p = (o: object) => prompt({ mode: 'lesson', lang: 'en', title: 't', labels: [], ...o } as any)
    expect(p({ base: 'web' })).toContain('[S1]'); expect(p({ base: 'book', labels: ['page 1'] })).toContain('never copy whole sentences'); expect(p({ labels: ['page 1'] })).toContain('terms as the lecturer'); expect(prompt({ mode: 'hint', lang: 'en', title: '', labels: [], textual: true, hasSolution: true })).toContain('cannot see the model solution')
  })
})
import { readStarts } from '../src/lib/parse'
describe('separating problems', () => {
  const L = (page: number, top: number, text: string, o: any = {}) => ({ page, x: 0.17, top, bottom: top + 0.02, text, font: 'R', size: 12, lead: { font: 'R', x: 0.17 }, ...o }), D = (lines: any[], pages = 3) => ({ pages, lines, bodyFont: 'R', bodySize: 12, landscape: false }), B = (n = 3) => Array.from({ length: n }, () => ({ top: 0, bottom: 1 }))
  const go = (l: any[]) => splitProblems(D(l), B()).filter(m => !m.skip).map(m => [m.label, m.title, m.points, m.page])
  const bold = { lead: { font: 'B', x: 0.11 } }
  it('numbers in the margin with points behind them', () => {
    expect(go([L(1, .1, 'Energy [3 marks]', { size: 20 }), L(1, .2, '1. [Maximum mark: 1] 26M.1A.SL.TZ1.5', bold), L(1, .22, 'A car moves up a hill.'), L(1, .5, '2. [Maximum mark: 2] 25M.1', bold), L(1, .515, '−1'), L(1, .52, 'A ball falls from rest here.'), L(2, .3, '3. [Maximum mark: 0] 24N.2', bold), L(2, .32, '(a) Show that it holds.')])).toEqual([['1', 'A car moves up a hill.', 1, 1], ['2', 'A ball falls from rest here.', 2, 1], ['3', 'Show that it holds.', null, 2]])
  })
  it('titles in brackets on slides, repeated on the next slide', () => {
    const t = { size: 28 }; expect(go([L(1, .1, '(1) Language Models', t), L(1, .3, '(1.1) Give an expression.'), L(2, .1, '(1) Language Models', t), L(2, .3, '(1.2) What else?'), L(3, .1, '(2) Parsing', t)]).map(x => [x[0], x[1], x[3]])).toEqual([['1', 'Language Models', 1], ['2', 'Parsing', 3]])
  })
  it('leaves ordinary lists alone', () => { expect(go([L(1, .1, 'Please read the following rules before you begin the work.'), L(1, .2, '1. no phones are allowed'), L(1, .3, '2. write with a pen'), L(1, .4, '3. use your own paper')])).toEqual([]) })
  it('reads the answer of the AI, and practice sets where every number is 1', () => {
    expect(readStarts('P | 1 | Bayes | 6 | L12\nP | 2 | - | - | IMAGE 2 @ 340\nnonsense\nP | 3 | x | 1 |')).toEqual([{ label: '1', title: 'Bayes', points: 6, line: 12 }, { label: '2', title: '', points: null, image: 2, at: 340 }])
    const p = (n: number) => `=== PROBLEM 1 ===\nTITLE: T${n}\ntext ${n}\n=== SOLUTION 1 ===\nsolution ${n}\n`; expect(readPractice(p(1) + p(2) + p(3) + '=== END ===', false).map(x => [x.title, x.text, x.solution])).toEqual([1, 2, 3].map(n => [`T${n}`, `text ${n}`, `solution ${n}`]))
  })
})
import { locate, wholeWords } from '../src/lib/terms'
it('terms: whole words, and found again when the text moved', () => {
  const t = 'We use LeakyReLU here. LeakyReLU helps.'; expect(t.slice(...wholeWords(t, 9, 13))).toBe('LeakyReLU'); expect(t.slice(...wholeWords(t, 6, 17))).toBe('LeakyReLU'); expect(wholeWords(t, 2, 3)).toEqual([3, 3])
  expect(locate(t, { start: 23, quote: 'LeakyReLU' })).toBe(23); expect(locate('New. ' + t, { start: 23, quote: 'LeakyReLU' })).toBe(28); expect(locate('gone', { start: 0, quote: 'LeakyReLU' })).toBe(-1)
  expect(prompt({ mode: 'explain', lang: 'de', title: 'x', labels: [], problem: true })).toContain('Do not say how to solve it')
})

describe('texts stay with their problem', () => {
  const places = ['Prove or disprove whether the following functions are convex on their domain', 'Prove that the loss function of logistic regression is convex using known rules', 'Show that gradient descent converges for a differentiable objective with small steps']
  const b = (o: Record<number, string>) => new Map(Object.entries(o).map(([k, text]) => [Number(k), { text }]))
  it('sees that a text belongs to another problem', () => { expect(misplaced(places[0], places, 2)).toBe(true); expect(misplaced(places[2], places, 2)).toBe(false); expect(misplaced(places[0], ['', '', ''], 2)).toBe(false) })
  it('uses the codes and not the printed numbers', () => {
    expect(assign(b({ 701: places[1], 702: places[2] }), places.slice(1)).map(x => x?.text)).toEqual(places.slice(1))
    // The model used the printed numbers 2 and 3: the words decide.
    expect(assign(b({ 3: places[2], 2: places[1] }), places.slice(1)).map(x => x?.text)).toEqual(places.slice(1))
    expect(assign(b({ 2: 'unrelated words without anything common' }), places.slice(1))).toEqual([undefined, undefined])
  })
  it('matches solutions when two parts have the same numbers', () => {
    const m = (id: string, label: string) => ({ id, label, title: '', points: null, page: 1, y: 0 }), two = [m('1', '1'), m('2', '2'), m('1x', '1'), m('2x', '2')]
    expect(two.map(x => matchMarker(x, two, two))).toEqual([0, 1, 2, 3])
    expect(matchMarker(m('b1', 'B1'), [m('a1', 'A1'), m('b1', 'B1')], [m('a1', 'A1')])).toBe(-1)
    expect(matchMarker(m('ue1.2', 'Ü1.2'), [m('ue1.1', 'Ü1.1'), m('ue1.2', 'Ü1.2')], [m('ue1.1', 'Ü1.1'), m('1.2', '1.2')])).toBe(1)
  })
})

describe('visuals', () => {
  it('reads formulas and refuses anything else', () => {
    expect(formula('max(0.1*x, x)')!(-2)).toBeCloseTo(-0.2); expect(formula('-x^2 + 2x')!(3)).toBe(-3); expect(formula('exp(-x^2/2)/sqrt(2*pi)')!(0)).toBeCloseTo(0.3989); expect(formula('if(x<0, 0, x)')!(-1)).toBe(0); expect(formula('2(x+1)')!(1)).toBe(4)
    for (const bad of ['alert(1)', 'x.constructor', 'y+1', 'constructor(x)', '2 +', '']) expect(formula(bad)).toBeNull()
  })
  it('leaves out what cannot be drawn', () => { const t = 'a\n\n```plot\n{"x":[0,1],"curves":[{"f":"foo(x)"}]}\n```\n\nb'; expect(cleanVisuals(t)).toBe('a\n\nb') })
  it('adds without changing the text', () => {
    const s = [{ text: 'one\n\n$$\na\n\nb\n$$\n\ntwo' }, { text: 'three' }], r = insertAfter(s, '=== AFTER 2 ===\n```tip\n**T:** x\n```\n=== AFTER 4 ===\n```tip\ny\n```\n=== END ===')
    expect(r.added).toBe(2); expect(r.sections[0].text).toContain('$$\n\n```tip'); expect(cleanVisuals(r.sections[0].text)).toContain('two'); expect(r.sections[0].text.replace(BLOCK, '').replace(/\n+/g, '')).toBe(s[0].text.replace(/\n+/g, ''))
  })
})

import { block, FORMS, read, right, TASKS } from '../src/lib/drawing'
describe('drawing test', () => {
  const plot = (...f: string[]) => JSON.stringify({ title: 't', x: [-6, 6], xlabel: 'x', ylabel: 'y', curves: f.map(f => ({ name: 'c', f })) })
  const diagram = (labels: string[], ...edges: string[]) => JSON.stringify({ title: 't', nodes: labels.map((label, i) => ({ id: 'abcdefg'[i], label })), edges: edges.map(e => ({ from: e[0], to: e[1], label: '' })) })
  const ok = (i: number, a: string) => { const v = read(TASKS[i].kind, a); return !!v && right(TASKS[i], v) }
  it('knows a right plot from a wrong one', () => {
    expect(ok(0, plot('1/(1+exp(-x))'))).toBe(true); expect(ok(0, 'Here it is: ' + plot('1/(1+Math.exp(-x))') + ' Done.')).toBe(true); expect(ok(0, plot('1/(1+exp(x))'))).toBe(false); expect(ok(0, plot('tanh(x)', '1/(1+exp(-x))'))).toBe(false)
    expect(ok(2, plot('x^2', 'abs(x)'))).toBe(true); expect(ok(2, plot('x^2', 'x'))).toBe(false); expect(ok(4, plot('exp(-(x-1)^2/(2*2^2))/(2*sqrt(2*pi))').replace('[-6,6]', '[-5,7]'))).toBe(true); expect(ok(4, plot('exp(-x^2/2)/sqrt(2*pi)'))).toBe(false)
    expect(ok(6, plot('-ln(x)').replace('[-6,6]', '[0.01,1]'))).toBe(true); expect(read('plot', '{"title":"cut')).toBeNull()
  })
  it('knows a right diagram from a wrong one', () => {
    const ml = ['Machine learning', 'Supervised', 'Unsupervised', 'Classification', 'Regression']
    expect(ok(1, diagram(['Input layer', 'Hidden layer', 'Output layer'], 'ab', 'bc'))).toBe(true); expect(ok(1, diagram(['Input layer', 'Hidden layer', 'Output layer'], 'ab', 'cb'))).toBe(false)
    expect(ok(3, diagram(['Compute gradient', 'Update weights', 'Check convergence'], 'ab', 'bc', 'ca'))).toBe(true); expect(ok(3, diagram(['Compute gradient', 'Update weights', 'Check convergence'], 'ab', 'bc'))).toBe(false)
    expect(ok(5, diagram(['Data set', 'Training data', 'Validation data', 'Test data'], 'ab', 'ac', 'ad'))).toBe(true); expect(ok(5, diagram(['Training data', 'Validation data', 'Test data'], 'ab', 'bc'))).toBe(false)
    expect(ok(7, diagram(ml, 'ab', 'ac', 'bd', 'be'))).toBe(true); expect(ok(7, diagram(ml, 'ab', 'ac', 'bd', 'be', 'cd'))).toBe(false)
  })
  it('reads what small models write', () => {
    // Real answers from an iPhone: another name for x, and an answer that broke off.
    expect(ok(6, plot('-ln(p)').replace('[-6,6]', '[0.01,1.0]'))).toBe(true); expect(ok(2, '{"title":"Losses", "x":[-2, 2],"curves":[{"name":"Absolute Loss","f":"abs(error)"}, {"name":"Squared Loss","f":"error*error"}] ,  ')).toBe(true)
    expect(read('plot', plot('a*x+b'))).toBeNull(); expect(read('plot', plot('a+b'))).toBeNull(); expect(read('plot', plot('a*x'))).toBeNull()
    const b = block('plot', plot('-ln(p)').replace('[-6,6]', '[0.01,1]'))!; expect(b).toContain('-ln(x)'); expect(cleanVisuals(b)).toBe(b); expect(block('plot', 'nothing')).toBeNull()
    expect(prompt({ mode: 'draw', kind: 'diagram', lang: 'de', title: 'x', labels: [] })).toContain('exactly one ```diagram block')
  })
  it('has a form for each kind', () => { for (const t of TASKS) expect(FORMS[t.kind]).toBeTruthy() })
})

import { excerpt, readCards, readTopics, tidy } from '../src/lib/small'
describe('courses from a small model', () => {
  it('reads topics, also when the answer broke off or repeats itself', () => {
    const r = readTopics('{"title":"Kalman filters","topics":[{"title":"State space","summary":"What a state is.","article":"State-space representation"},{"title":"State space","summary":"","article":""},{"title":"Prediction","summary":"One step ahead.","article":"Kalman filter"},{"title":"Upd', 'x')
    expect(r.title).toBe('Kalman filters'); expect(r.topics.map(t => [t.title, t.look])).toEqual([['State space', 'State-space representation'], ['Prediction', 'Kalman filter']]); expect(() => readTopics('no', 'x')).toThrow('no topics')
  })
  it('tidies a text', () => {
    expect(tidy("Sure, here is the text:\n\n## Idea\n\nA filter estimates.\n\nA filter estimates.\n\nIt has two steps. The first is")).toBe('A filter estimates.\n\nIt has two steps.')
    expect(tidy('The rule is $x^2$.\n\n$$\na+b\n$$\n\n$$\nbroken')).toBe('The rule is $x^2$.\n\n$$\na+b\n$$'); expect(tidy('- **One:** a is b.\n- **Two:** c is d.')).toContain('**Two:**')
  })
  it('takes the fitting parts of an article', () => {
    const long = (s: string) => s + ' and so on'.repeat(12), a = [long('A Kalman filter is an algorithm'), '== History ==', long('Rudolf was born somewhere'), long('The prediction step uses the model')].join('\n'), x = excerpt(a, 'Prediction step', 400)
    expect(x).toContain('algorithm'); expect(x).toContain('prediction step'); expect(x).not.toContain('born')
  })
  it('reads questions', () => { expect(readCards('{"cards":[{"q":"What?","a":"That."},{"q":"What?","a":"Again."},{"q":"","a":"x"}]}')).toEqual([{ q: 'What?', a: 'That.' }]) })
})

import { batches, guard, mapText, mark as print, readNumbered, unguard, view } from '../src/lib/translate'
import { HEADINGS, LANGUAGES } from '../src/lib/languages'
describe('courses in other languages', () => {
  const text = '### Rule\n\nThe slope $\\alpha x$ is **small**, see [1].\n\n$$\nf(x)=x\n\n$$\n\n```plot\n{"title":"Two curves","x":[0,1],"curves":[{"name":"ReLU","f":"max(0,x)"}]}\n```\n\n```tip\n**Trick:** check the sign.\n```\n\n![a net](fig:1:0,0,9,9)'
  const pieces = (t: string) => { const l: string[] = []; mapText(t, s => { l.push(s); return s }); return l }
  it('takes a text apart and puts it together', () => {
    expect(pieces(text)).toEqual(['### Rule', 'The slope $\\alpha x$ is **small**, see [1].', 'Two curves', 'ReLU', '**Trick:** check the sign.']); expect(pieces(mapText(text, s => s))).toEqual(pieces(text))
    const up = mapText(text, s => s.toUpperCase()); expect(up).toContain('"f":"max(0,x)"'); expect(up).toContain('![a net](fig:1:0,0,9,9)'); expect(up).toContain('$$\nf(x)=x\n\n$$'); expect(cleanVisuals(up)).toContain('TWO CURVES')
  })
  it('never lets a formula change', () => {
    const s = 'If $x<0$ then $y=1$.', g = guard(s); expect(g.text).toBe('If <m1>$x<0$</m1> then <m2>$y=1$</m2>.')
    expect(unguard('Dann ist <m2>$y=1$</m2>, wenn <m1>$x < 0$</m1>.', g.parts, s)).toBe('Dann ist $y=1$, wenn $x < 0$.'); expect(unguard('Wenn <m1>$x>0$</m1>, dann <m2/>.', g.parts, s)).toBe('Wenn $x<0$, dann $y=1$.')
    for (const bad of ['Wenn <m1>$x<0$</m1>.', 'Wenn <m1/> <m1/> <m2/>', 'a <m1/> <m2/> <m3/>', 'a <m1/> <m2/> <m2>', '']) expect(unguard(bad, g.parts, s)).toBeNull()
    const t = guard('$f=1 \\text{ if } x>0$'); expect(unguard('<m1>$f=1 \\text{ falls } x>0$</m1>', t.parts, 'x')).toBe('$f=1 \\text{ falls } x>0$')
  })
  it('reads numbered answers', () => { expect([...readNumbered('=== 1 ===\nEins\n\n=== 2 ===\nZwei', true)]).toEqual([[1, 'Eins']]); expect([...readNumbered('=== 1 ===\nEins\n=== 2 ===\nZwei\n=== END ===', false)]).toEqual([[1, 'Eins'], [2, 'Zwei']]) })
  it('shows a translation only for the same original', () => {
    const l: any = { id: 'c/t1', sections: [{ kind: 'idea', text: 'One idea.' }], cards: [{ q: 'Why?', a: '$x$' }] }, r: any = { what: 'lesson/c/t1', lang: 'de', sig: print(['One idea.', 'Why?']), texts: ['Eine Idee.', null] }, v = view('de', new Map([[r.what, r]]))
    expect(v.lesson(l)).toMatchObject({ sections: [{ text: 'Eine Idee.' }], cards: [{ q: 'Why?', a: '$x$' }] }); const n = { ...l, sections: [{ kind: 'idea', text: 'A new idea.' }] }; expect(v.lesson(n)).toBe(n)
  })
  it('puts small texts into one request', () => { const p = (n: number) => ({ what: '', sig: '', texts: ['x'.repeat(n)] }); expect(batches([p(4000), p(4000), p(4000), p(20000), p(10)]).map(b => b.length)).toEqual([2, 1, 1, 1]) })
  it('has headings and prompts for every language', () => { expect(Object.keys(HEADINGS)).toEqual(Object.keys(LANGUAGES)); expect(prompt({ mode: 'translate', lang: 'tr', title: 'x', labels: [] })).toContain('into Turkish'); expect(prompt({ mode: 'hint', lang: 'tr', title: 'x', labels: [] })).toContain('Turkish'); expect(prompt({ mode: 'hint', lang: 'xx', title: 'x', labels: [] })).toContain('English') })
})

import { allowed, linked, noted, rank, readAnswer, spotOf, wordsOf } from '../src/lib/tutor'
describe('aka', () => {
  it('knows the place, and stays away from exams', () => {
    expect(spotOf('/c/c1/p/f1/2')).toEqual({ courseId: 'c1', spot: { kind: 'problem', fileId: 'f1', markerId: '2' } }); expect(spotOf('/c/c1/t/t3')!.spot).toEqual({ kind: 'topic', topicId: 't3' }); expect(spotOf('/c/c1/exams')!.spot.kind).toBe('course'); expect(spotOf('/')).toBeNull(); expect(spotOf('/c/c1/split/f')).toBeNull()
    const e = spotOf('/c/c1/a/a1/2')!.spot; for (const state of ['running', 'up', 'late']) expect(allowed(e, { state } as any)).toBe(false); expect(allowed(e)).toBe(false); expect(allowed(e, { state: 'done' } as any)).toBe(true)
  })
  it('takes the memory out of an answer', () => {
    const r = readAnswer('Because of $x$.\n\n=== MEMORY ===\nADD: Exam is on 12 February\nADD: **Likes** examples\nDROP: 2, 3'); expect(r).toEqual({ text: 'Because of $x$.', add: ['Exam is on 12 February', 'Likes examples'], drop: [2, 3] }); expect(readAnswer('Only text')).toEqual({ text: 'Only text', add: [], drop: [] })
  })
  it('links only to what exists', () => { expect(linked('See [Kernels](T2), [x](T9), [web](https://a.b).', new Map([['T2', '#/c/c/t/t2']]))).toBe('See [Kernels](#/c/c/t/t2), x, [web](https://a.b).') })
  it('finds what fits a question', () => { const l = [{ t: 'Convexity', x: 'minimum functions' }, { t: 'Kernels', x: 'feature maps and functions' }, { t: 'Trees', x: 'splits' }]; expect(rank(l, wordsOf('Why is a kernel function useful?'), i => ({ title: i.t, text: i.x })).map(i => i.t)).toEqual(['Kernels', 'Convexity']); expect(rank(l, wordsOf('what is this'), i => ({ title: i.t, text: i.x }))).toEqual([]) })
  it('remembers once, forgets for good, on every device', () => {
    let n = noted(undefined, 'c', [{ id: 'a', text: 'Exam in May' }, { id: 'b', text: 'Likes examples' }], [], 1); n = noted(n, 'c', [{ id: 'x', text: 'exam in may.' }], [2], 2); expect(n.notes.map(x => x.text)).toEqual(['Exam in May']); expect(n.removed).toEqual(['b'])
    const old = { id: 'c', courseId: 'c', removed: [], notes: [{ id: 'b', text: 'Likes examples', at: 1 }, { id: 'z', text: 'New', at: 3 }] }; expect(merge('notes', { ...n, mode: 'guided' }, old).data).toMatchObject({ mode: 'guided', notes: [{ id: 'a' }, { id: 'z' }] }); expect(merge('notes', { ...n, off: true }, old).data.notes).toEqual([])
    const m = (id: string, at: number) => ({ id, at, role: 'user', text: id }); expect(merge('chat', { id: 'k', at: 3, messages: [m('1', 1), m('3', 3)] }, { id: 'k', at: 2, messages: [m('1', 1), m('2', 2)] }).data.messages.map((x: any) => x.id)).toEqual(['1', '2', '3']); expect(merge('chat', { id: 'k', at: 3, messages: [m('1', 1)] }, { id: 'k', at: 2, messages: [], deleted: true }).data).toMatchObject({ deleted: true, messages: [] })
  })
  it('has a way of helping for each mode', () => { const p = (style: string, memory = true) => prompt({ mode: 'chat', lang: 'en', title: 'ML', labels: [], style, memory }); expect(p('guided')).toContain('GUIDED LEARNING IS ON'); expect(p('socratic')).toContain('SOCRATIC MODE IS ON'); expect(p('direct')).toContain('give it completely'); expect(p('nonsense')).toBe(p('direct')); expect(p('direct', false)).not.toContain('MEMORY ==='); expect(p('direct')).toContain('You are aka') })
})
