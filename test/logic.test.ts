import { describe, expect, it } from 'vitest'
import { bestSheet, classify, keyOf, type Sheet } from '../src/lib/classify'
import { findBands, matchMarker, readPoints, slicesOf, splitProblems, type DocText, type TextLine } from '../src/lib/split'
import { mergeInk } from '../src/lib/merge'
import { PressWatch } from '../src/pen/press'
import { readJson } from '../worker/ai'
import { verifyBuild } from '../worker/app'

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
    expect(slicesOf(m, 1, b).map(s => s.page)).toEqual([1, 2]); expect(matchMarker('2', m, m)).toBe(1)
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

it('accepts an Android upload only from this repo', async () => {
  const pair = await crypto.subtle.generateKey({ name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' }, true, ['sign', 'verify']) as CryptoKeyPair
  const keys = [{ ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k' }]
  const b64 = (x: string | ArrayBuffer) => Buffer.from(x as any).toString('base64url')
  const good = { iss: 'https://token.actions.githubusercontent.com', aud: 'https://akademiq.app', repository: 'can-ersoyy/akademiq-app', ref: 'refs/heads/main', exp: Date.now() / 1000 + 300 }
  const sign = async (c: object) => { const m = b64(JSON.stringify({ alg: 'RS256', kid: 'k' })) + '.' + b64(JSON.stringify(c)); return m + '.' + b64(await crypto.subtle.sign('RSASSA-PKCS1-v1_5', pair.privateKey, new TextEncoder().encode(m))) }
  expect(await verifyBuild(await sign(good), keys)).toBe(true)
  for (const bad of [{ repository: 'evil/akademiq-app' }, { ref: 'refs/heads/x' }, { aud: 'x' }, { exp: 1 }, { iss: 'x' }]) expect(await verifyBuild(await sign({ ...good, ...bad }), keys)).toBe(false)
  const t = (await sign(good)).split('.'); t[1] = b64(JSON.stringify({ ...good, x: 1 })); expect(await verifyBuild(t.join('.'), keys)).toBe(false)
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
