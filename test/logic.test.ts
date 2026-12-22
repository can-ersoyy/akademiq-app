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
