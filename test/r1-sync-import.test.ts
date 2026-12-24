// Release 1, `sync`: importing. Reading a PDF is replaced by fixed text; the content of a "PDF" is the name of that text.
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
;(globalThis as any).window ??= globalThis
// Newer versions of Node have locks too. An app that is "closed" in these tests would keep them, while a real browser frees them.
Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true })
const docs = vi.hoisted(() => new Map<string, any>())
const pages = vi.hoisted(() => ({ n: 0, open: 0, most: 0, asked: 0 }))
vi.mock('../src/lib/pdf', () => ({
  loadPdf: async (b: Blob) => ({ name: await b.text(), loadingTask: { destroy() {} } }),
  pdfOf: async () => ({ numPages: pages.n, getPage: async (i: number) => { pages.asked++; pages.most = Math.max(pages.most, ++pages.open); await new Promise(r => setTimeout(r, 1)); pages.open--; return { getViewport: () => ({ width: i, height: 10 }) } } }),
}))
vi.mock('../src/lib/pdftext', () => ({ readText: async (p: any) => { const d = docs.get(p.name); if (d instanceof Function) return d(); if (!d) throw new Error('not a PDF'); return d } }))
const ai = vi.hoisted(() => ({ on: false, answer: async (_: any): Promise<any> => ({ text: '' }) }))
vi.mock('../src/lib/backend', () => { class ApiError extends Error {} return { ApiError, backend: { signedIn: () => ai.on, ai: (ask: any) => ai.answer(ask) } } })
import { wholeFile } from '../src/lib/course'

beforeEach(() => { Object.assign(pages, { n: 0, open: 0, most: 0, asked: 0 }) })

describe('page sizes (H4)', () => {
  const file = (x: object = {}) => ({ id: 'f', courseId: 'c', sha: 's400', mime: 'application/pdf', markers: [], bands: [], ...x }) as any
  it('are read together, in order, not all at once, and only one time', async () => {
    pages.n = 400
    const p = await wholeFile(file())
    expect(p.length).toBe(400); expect(p.map(x => x.w)).toEqual(Array.from({ length: 400 }, (_, i) => i + 1)); expect(pages.most).toBeGreaterThan(10); expect(pages.most).toBeLessThan(33)
    await wholeFile(file()); expect(pages.asked).toBe(400)
    pages.n = 50; expect((await wholeFile(file({ sha: 'other', part: { from: 41, to: 99 } }))).map(x => x.pdf!.page)).toEqual([41, 42, 43, 44, 45, 46, 47, 48, 49, 50]); expect(pages.asked).toBe(410)
  })
})

import { BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js'
import * as db from '../src/lib/db'
import { continueImport, importFiles, importSent, matchAll, readSelection, sameMoodle } from '../src/lib/importer'
import { problemsOf, regionOf } from '../src/lib/course'
import { importing, separate, unsplit } from '../src/lib/separate'
import type { DocText, TextLine } from '../src/lib/split'
import { matchMarker } from '../src/lib/split'
import type { FileRec } from '../src/lib/types'

const doc = (rows: [number, string, string?][], count = 1): DocText => ({ pages: count, landscape: false, bodyFont: 'body', bodySize: 10, lines: rows.map(([top, text, font = 'body']): TextLine => ({ page: Math.floor(top) + 1, x: .1, top: top % 1, bottom: top % 1 + .015, text, font, size: 10 })) })
const pdf = (content: string, name = 'Blatt 1.pdf') => new File([content], name, { type: 'application/pdf' })
const add = async (content: string, id?: string) => importFiles([pdf(content)], (id && await db.get('course', id)) || null, () => {}, new Set(), 'Course')
const ink = (id: string, courseId: string, s: string) => ({ id, courseId, strokes: [{ id: s, t: 'pen' as const, c: '', w: 1, p: [0, 0, 1, 9, 9, 1] }], removed: [] })
const sheet = async (courseId: string) => (await db.list('file', courseId)).find(f => !f.replacedBy && !f.deleted)!
const old = async (courseId: string) => (await db.list('file', courseId)).filter(f => f.replacedBy)
const titles = (f: FileRec) => problemsOf(f).map(p => `${p.marker.id}: ${p.marker.label} ${p.marker.title}`)
const strokesAt = async (courseId: string, title: string) => { const p = problemsOf(await sheet(courseId)).find(p => p.marker.title.startsWith(title)); return p && (await db.get('ink', `w:${p.key}:0`))?.strokes[0].id }
let n = 0
beforeEach(() => {
  db.openAccount(`i${++n}`); docs.clear(); ai.on = false
  docs.set('v1', doc([[.2, 'Aufgabe 1: Bayes (2 Punkte)', 'b'], [.5, 'Aufgabe 2: Kernels (3 Punkte)', 'b']]))
  docs.set('v2', doc([[.1, 'Aufgabe 1: Warm-up (1 Punkte)', 'b'], [.3, 'Aufgabe 2: Bayes (2 Punkte)', 'b'], [.6, 'Aufgabe 3: Kernels (3 Punkte)', 'b']]))
  docs.set('plain', doc([[.2, 'Nur Text ohne Nummern']]))
})

describe('a new version of a sheet (B4)', () => {
  it('handwriting, status, checks and solutions follow their problem when another one is put in front', async () => {
    const { courseId } = await add('v1'), f = await sheet(courseId), key = `${f.id}/2`; expect(titles(f)).toEqual(['1: 1 Bayes', '2: 2 Kernels'])
    await db.put('ink', ink(`w:${key}:0`, courseId, 'kernel-work')); await db.put('progress', { id: key, courseId, status: 'done', pages: 1, at: 1 }); await db.put('aisolution', { id: key, courseId, text: 'about kernels', model: '', at: 1 })
    const before = JSON.stringify(await db.get('ink', `w:${key}:0`)), r = await add('v2', courseId), now = await sheet(courseId)
    expect(r).toMatchObject({ courseId, added: 0, changed: 1 }); expect(now.id).toBe(f.id)
    expect(titles(now).map(t => t.replace(/-[0-9a-f]{4}:/, '-new:'))).toEqual(['1-new: 1 Warm-up', '1: 2 Bayes', '2: 3 Kernels'])
    expect(await strokesAt(courseId, 'Kernels')).toBe('kernel-work'); expect(await strokesAt(courseId, 'Bayes')).toBeUndefined(); expect(JSON.stringify(await db.get('ink', `w:${key}:0`))).toBe(before)
    expect(await old(courseId)).toEqual([])
    // The solution of the new version is still found by the printed number.
    expect(now.markers.map(m => matchMarker(m, now.markers, docsMarkers()))).toEqual([0, 1, 2])
  })
  const docsMarkers = () => ['1', '2', '3'].map((id, i) => ({ id, label: id, title: '', points: null, page: 1, y: i / 4 }))
  it('a problem that was rewritten is not guessed: the old one stays with its own pages and its work', async () => {
    docs.set('r', doc([[.2, 'Aufgabe 1: Bayes (2 Punkte)', 'b'], [.5, 'Aufgabe 2: Neural networks (3 Punkte)', 'b'], [.55, 'Derive the gradient of the loss with respect to all weights of the layer.']]))
    const { courseId } = await add('v1'), f = await sheet(courseId); await db.put('ink', ink(`w:${f.id}/2:0`, courseId, 'kernel-work'))
    await add('r', courseId); const now = await sheet(courseId), [earlier] = await old(courseId)
    expect(titles(now).map(t => t.replace(/-[0-9a-f]{4}:/, '-new:'))).toEqual(['1: 1 Bayes', '2-new: 2 Neural networks', '2: 2 Kernels (earlier version)'])
    expect(await strokesAt(courseId, 'Neural')).toBeUndefined(); expect(await strokesAt(courseId, 'Kernels')).toBe('kernel-work')
    expect(earlier).toMatchObject({ sha: f.sha, forId: f.id, replacedBy: f.id, category: 'supplement' })
    // Its pages are those of the old PDF, and it takes nothing away from the last new problem.
    pages.n = 1; const [p] = await regionOf(now, 2), [q] = await regionOf(now, 1); expect([p.pdf!.sha, p.key, p.y0]).toEqual([f.sha, `p:${courseId}:${f.sha}:1`, f.markers[1].y]); expect([q.pdf!.sha, q.y1]).toEqual([now.sha, 1])
    expect(matchMarker(now.markers[2], now.markers, now.markers)).toBe(-1); expect(matchMarker(now.markers[1], now.markers, now.markers)).toBe(1)
    // The next version has it again: the work goes home. Then nothing is left over.
    await add('v2', courseId); expect(await strokesAt(courseId, 'Kernels')).toBe('kernel-work'); expect(problemsOf(await sheet(courseId)).length).toBe(3); expect((await sheet(courseId)).markers.some(m => m.was)).toBe(false)
  })
  it('an id is never given to another problem, also if this device knows no work on it', async () => {
    docs.set('r', doc([[.2, 'Aufgabe 1: Something else (2 Punkte)', 'b'], [.5, 'Aufgabe 2: Kernels (3 Punkte)', 'b']])); docs.set('r3', doc([[.2, 'Aufgabe 1: Third idea (2 Punkte)', 'b'], [.5, 'Aufgabe 2: Kernels (3 Punkte)', 'b']]))
    const { courseId } = await add('v1'); await add('r', courseId); const a = (await sheet(courseId)).markers.map(m => m.id); expect(a[0]).toMatch(/^1-[0-9a-f]{4}$/); expect(a[1]).toBe('2')
    await add('r3', courseId); const b = (await sheet(courseId)).markers.map(m => m.id); expect(b[0]).toMatch(/^1/); expect([...a, '1']).not.toContain(b[0])
  })
  it('small corrections and equal wording do not confuse it', async () => {
    const say = 'Berechnen Sie die Eigenwerte und Eigenvektoren der folgenden Matrix'
    docs.set('a', doc([[.1, 'Aufgabe 1 (2 Punkte)', 'b'], [.15, `${say} A = [1 2]`], [.3, 'Aufgabe 2 (2 Punkte)', 'b'], [.35, `${say} B = [5 7]`], [.6, 'Aufgabe 3 (2 Punkte)', 'b'], [.65, 'Zeigen Sie, dass jede symetrische Matrix reelle Eigenwerte besitzt']]))
    docs.set('b', doc([[.1, 'Aufgabe 1 (2 Punkte)', 'b'], [.15, `${say} B = [5 7]`], [.3, 'Aufgabe 2 (3 Punkte)', 'b'], [.35, 'Zeigen Sie, dass jede symmetrische Matrix reelle Eigenwerte besitzt'], [.6, 'Aufgabe 3 (2 Punkte)', 'b'], [.65, `${say} A = [1 2]`]]))
    docs.set('c', doc([[.1, 'Aufgabe 1 (2 Punkte)', 'b'], [.15, `${say} C = [9 9]`], [.3, 'Aufgabe 2 (2 Punkte)', 'b'], [.35, `${say} D = [8 8]`]]))
    const { courseId } = await add('a'), id = (await sheet(courseId)).id; await db.put('hint', { id: `${id}/1`, courseId, list: [{ id: 'h', at: 1, text: '', model: '' }] })
    await add('b', courseId); expect((await sheet(courseId)).markers.map(m => m.id)).toEqual(['2', '3', '1'])
    // Two that both could be it: neither gets the work.
    await add('c', courseId); const now = await sheet(courseId); expect(now.markers.map(m => m.id).filter(i => ['1', '2', '3'].includes(i))).toEqual(['1']); expect(now.markers[2]).toMatchObject({ id: '1', was: {} })
  })
  it('work on a whole sheet stays reachable when the new version has numbered problems', async () => {
    const { courseId } = await add('plain'), f = await sheet(courseId), key = problemsOf(f)[0].key; expect(key).toBe(`${f.id}/all`)
    await db.put('ink', ink(`w:${key}:0`, courseId, 'work')); await add('v1', courseId)
    expect(problemsOf(await sheet(courseId)).map(p => p.key)).toEqual([`${f.id}/1`, `${f.id}/2`, key]); expect((await old(courseId)).length).toBe(1)
  })
  it('the other way round: problems with work stay when the new version has no numbers, and it can still be separated', async () => {
    const { courseId } = await add('v1'), f = await sheet(courseId); await db.put('check', { id: 'k', courseId, problemId: `${f.id}/2`, at: 1, score: 3, good: [], wrong: [], summary: '', model: '', official: false })
    await add('plain', courseId); const now = await sheet(courseId)
    expect(problemsOf(now).map(p => p.key)).toEqual([`${f.id}/2`, `${f.id}/all`]); expect(unsplit(now)).toBe(true)
  })
  it('borders set by hand move with their text; new problems join, removed lines stay away', async () => {
    docs.set('h1', doc([[.1, 'Aufgabe 1: Bayes', 'b'], [.2, 'a) Compute the posterior'], [.3, 'b) Compute the evidence'], [.5, 'Aufgabe 2: Kernels', 'b'], [.7, 'Aufgabe 3: Trees', 'b']]))
    docs.set('h2', doc([[.05, 'Aufgabe 1: Warm-up', 'b'], [.2, 'Aufgabe 2: Bayes', 'b'], [.3, 'a) Compute the posterior'], [.4, 'b) Compute the evidence'], [.6, 'Aufgabe 3: Kernels', 'b'], [.8, 'Aufgabe 4: Trees', 'b']]))
    const { courseId } = await add('h1'), f = await sheet(courseId), mk = (id: string, label: string, title: string, y: number) => ({ id, label, title, points: null, page: 1, y })
    // The person split 1 into 1a and 1b and joined 2 with 3.
    await db.put('file', { ...f, splitByHand: true, markers: [mk('1a', '1a', 'Posterior', .195), mk('1b', '1b', 'Evidence', .295), mk('2', '2', 'Kernels', .492)] })
    await add('h2', courseId); const now = await sheet(courseId)
    expect(now.splitByHand).toBe(true); expect(now.markers.map(m => [m.id.replace(/-[0-9a-f]{4}$/, '-new'), m.label, m.title])).toEqual([['1-new', '1', 'Warm-up'], ['1a', '1a', 'Posterior'], ['1b', '1b', 'Evidence'], ['2', '3', 'Kernels']])
    expect(now.markers.find(m => m.id === '1b')!.y).toBeCloseTo(.395)
  })
  it('borders set by hand that cannot be found again stay as they were, next to the new version', async () => {
    const { courseId } = await add('v1'), f = await sheet(courseId)
    await db.put('file', { ...f, splitByHand: true, markers: [...f.markers, { id: '9', label: '9', title: 'Added by hand', points: null, page: 1, y: .8 }] })
    await add('v2', courseId); const now = await sheet(courseId)
    expect(now.splitByHand).toBe(true); expect(titles(now).slice(1)).toEqual(['1: 2 Bayes', '2: 3 Kernels', '9: 9 Added by hand (earlier version)']); expect(now.markers[3].was).toEqual({ sha: f.sha, slices: [{ page: 1, y0: .8, y1: 1 }] }); expect((await old(courseId))[0].markers.length).toBe(3)
  })
  it('without readable text only a title that is the same counts', async () => {
    const { courseId } = await add('v1'), f = await sheet(courseId); await db.put('ink', ink(`w:${f.id}/2:0`, courseId, 'w'))
    docs.delete('v1'); await add('v2', courseId); expect(await strokesAt(courseId, 'Kernels')).toBe('w')
    docs.delete('v2'); docs.set('x', doc([[.2, 'Aufgabe 3: Other', 'b'], [.4, 'Aufgabe 4: More', 'b']])); await add('x', courseId)
    expect(titles(await sheet(courseId)).at(-1)).toBe('2: 3 Kernels (earlier version)')
  })
  it('separating later never uses the id of an old problem', async () => {
    const { courseId } = await add('v1'), f = await sheet(courseId); await db.put('ink', ink(`w:${f.id}/1:0`, courseId, 'w')); await add('plain', courseId)
    docs.set(undefined as any, docs.get('v2')); expect(await separate(f.id, false)).toBe(3)
    const now = await sheet(courseId); expect(now.markers.slice(0, 3).map(m => m.id).every(i => /^([12]-[0-9a-f]{4}|3)$/.test(i))).toBe(true); expect(now.markers[3]).toMatchObject({ id: '1', was: { sha: f.sha } })
  })
})

const zipOf = async (files: Record<string, string>, name = 'Kurs__20261201_1200.zip') => { const w = new ZipWriter(new BlobWriter()); for (const [k, v] of Object.entries(files)) await w.add(k, new TextReader(v)); return new File([await w.close()], name, { type: 'application/zip' }) }
/** The index page of a Moodle zip. There is no DOM in these tests. */
const moodle = (link: string) => { (globalThis as any).DOMParser = class { parseFromString() { return { querySelector: () => ({ textContent: 'Lernende Systeme' }), querySelectorAll: () => [{ getAttribute: () => link }] } } } }
const TUM = 'https://www.moodle.tum.de/course/view.php?id=77'
/** The app is closed: this copy of the program never answers again, and a new one starts on the same data. */
async function restart(account: string) {
  vi.resetModules()
  const m = { db: await import('../src/lib/db'), importer: await import('../src/lib/importer') }; m.db.openAccount(account); return m
}
const reach = async (f: () => Promise<boolean> | boolean) => { for (let i = 0; i < 200; i++) { if (await f()) return; await new Promise(r => setTimeout(r, 5)) } throw new Error('never happened') }

describe('an import that is interrupted (H5)', () => {
  const files = { 'index.html': '<h1>', 'Übung/Blatt 1.pdf': 'v1', 'Übung/Blatt 2.pdf': 'v2', 'Übung/Lösung Blatt 1.pdf': 'v1 ', 'Vorlesung/Kapitel 1.pdf': 'lecture' }
  it('the course is there before the PDFs are read, and opening it goes on', async () => {
    moodle(TUM); docs.set('v1 ', docs.get('v1')); let reading = false
    docs.set('v2', () => { reading = true; return new Promise(() => {}) })
    const account = db.account(), zip = await zipOf(files); void importFiles([zip], null, () => {}); await reach(() => reading)
    docs.set('v2', doc([[.2, 'Aufgabe 1: Trees', 'b'], [.5, 'Aufgabe 2: Forests', 'b']]))
    const { db: d, importer } = await restart(account), [course] = await d.list('course')
    expect(course).toMatchObject({ title: 'Lernende Systeme', moodleKey: 'www.moodle.tum.de/77' }); expect((await d.list('file')).map(f => [f.name, f.category]).sort()).toEqual([['Blatt 1.pdf', 'exercise'], ['Blatt 2.pdf', 'exercise'], ['Kapitel 1.pdf', 'lecture'], ['Lösung Blatt 1.pdf', 'solution']].sort())
    const find = async (n: string) => (await d.list('file')).find(f => f.name === n)!; expect((await find('Lösung Blatt 1.pdf')).forId).toBe((await find('Blatt 1.pdf')).id)
    await importer.continueImport(course.id)
    expect((await find('Blatt 2.pdf')).markers.map(m => m.title)).toEqual(['Trees', 'Forests']); expect((await find('Blatt 1.pdf')).markers.length).toBe(2); expect(await d.meta(`import:${course.id}`)).toBe(null); expect((await d.list('file')).length).toBe(4)
    await importer.continueImport(course.id)
  })
  it('adding the same zip again finishes it without duplicates', async () => {
    moodle(TUM); docs.set('v1 ', docs.get('v1')); let reading = false; docs.set('v2', () => { reading = true; return new Promise(() => {}) })
    const account = db.account(), zip = await zipOf(files); void importFiles([zip], null, () => {}); await reach(() => reading); docs.set('v2', docs.get('v1'))
    const { db: d, importer } = await restart(account), r = await importer.importFiles([zip], null, () => {})
    expect(r).toMatchObject({ added: 0, same: 4, changed: 0 }); expect((await d.list('course')).length).toBe(1); expect((await d.list('file')).length).toBe(4); expect((await d.list('file')).find(f => f.name === 'Blatt 2.pdf')!.markers.length).toBe(2)
    expect((await importer.importFiles([zip], null, () => {})).same).toBe(4); expect(await d.dirtyCount()).toBe(5)
  })
  it('single files that are added again go on in the course that was begun', async () => {
    let reading = false; docs.set('b', () => { reading = true; return new Promise(() => {}) })
    const account = db.account(), files = () => [pdf('v1', 'Ex 1.pdf'), pdf('b', 'Ex 2.pdf')]; void importFiles(files(), null, () => {}); await reach(() => reading); docs.set('b', docs.get('v2'))
    const { db: d, importer } = await restart(account); await importer.importFiles(files(), null, () => {}, new Set(), 'My course')
    expect((await d.list('course')).map(c => c.title)).toEqual(['My course']); expect((await d.list('file')).map(f => f.markers.length)).toEqual(expect.arrayContaining([2, 3])); expect((await d.list('file')).length).toBe(2)
    // A finished one is a new course, as before.
    await importer.importFiles(files(), null, () => {}, new Set(), 'Second'); expect((await d.list('course')).length).toBe(2)
  })
  it('a sheet keeps its old version and its work until the new one was read', async () => {
    const { courseId } = await add('v1'), f = await sheet(courseId), account = db.account(); await db.put('ink', ink(`w:${f.id}/2:0`, courseId, 'kernel-work'))
    let reading = false; const v2 = docs.get('v2'); docs.set('v2', () => { reading = true; return new Promise(() => {}) }); void add('v2', courseId); await reach(() => reading); docs.set('v2', v2)
    expect(await sheet(courseId)).toEqual(f); expect(await importing(courseId)).toBe(true)
    const { db: d, importer } = await restart(account); await importer.continueImport(courseId)
    const now = (await d.list('file', courseId))[0]; expect(now.sha).not.toBe(f.sha); expect(now.markers.map(m => m.title)).toEqual(['Warm-up', 'Bayes', 'Kernels']); expect(now.markers[2].id).toBe('2')
  })
  it('the AI sorts afterwards, names a course without a name, and may fail', async () => {
    ai.on = true; docs.set('m', doc([[.2, 'Aufgabe 1: Eins', 'b'], [.4, 'Aufgabe 2: Zwei', 'b'], [.6, 'das ist die Übung und der Text für Sie']])); let asked = 0, seen = ''
    ai.answer = async a => { asked++; seen = (await db.list('course'))[0]?.title; return { text: `COURSE | Regelungstechnik\nF1 | exercise | - | Blatt eins`, a } }
    const r = await importFiles([pdf('m', 'scan0001.pdf')], null, () => {}), c = (await db.get('course', r.courseId))!, f = await sheet(r.courseId)
    expect([asked, seen, c.title, c.lang]).toEqual([1, 'New course', 'Regelungstechnik', 'de']); expect(f).toMatchObject({ category: 'exercise', name: 'Blatt eins.pdf', sortedByAi: true }); expect(f.markers.length).toBe(2); expect(r.byName).toBeUndefined()
    ai.answer = async () => { throw new Error('busy') }; expect((await importFiles([pdf('m', 'Klausur SS23.pdf')], null, () => {}, new Set(), 'X')).byName).toBe(1)
  })
  it('keeps what changes during the import, the archive and who writes the course', async () => {
    const { courseId } = await add('v1'), f = await sheet(courseId); await db.update('course', courseId, c => ({ ...c!, archived: 5, by: 'device', someday: 1 } as any))
    let edit: Promise<void> | null = null; docs.set('w', doc([[.2, 'Nichts']]))
    await importFiles([pdf('v2'), pdf('w', 'Noch.pdf')], (await db.get('course', courseId))!, l => { if (l === 'Blatt 1.pdf' && !edit) edit = db.update('file', f.id, x => ({ ...x!, category: 'exam', sortedByHand: true })) }); await edit
    expect(await db.get('file', f.id)).toMatchObject({ sortedByHand: true, category: 'exam' }); expect((await db.get('file', f.id))!.markers.length).toBe(3); expect(await db.get('course', courseId)).toMatchObject({ archived: 5, by: 'device', someday: 1 })
  })
  it('stops when another account is opened (B10)', async () => {
    docs.set('v2', () => { db.openAccount('somebody-else'); return docs.get('v1') }); await expect(importFiles([pdf('v2', 'A.pdf'), pdf('v1', 'B.pdf')], null, () => {})).rejects.toThrow('You signed in or out')
    expect([(await db.list('course')).length, (await db.list('file')).length, (await db.blobKeys()).size]).toEqual([0, 0, 0])
  })
  it('a file in the place of one that was moved does not overwrite it', async () => {
    moodle(TUM); await importFiles([await zipOf({ 'index.html': '', 'A/x.pdf': 'v1' })], null, () => {}); await importFiles([await zipOf({ 'index.html': '', 'B/x.pdf': 'v1' })], null, () => {})
    await importFiles([await zipOf({ 'index.html': '', 'A/x.pdf': 'v2', 'B/x.pdf': 'v1' })], null, () => {}); expect((await db.list('file')).map(f => f.path).sort()).toEqual(['A/x.pdf', 'B/x.pdf'])
  })
})

describe('videos (H7)', () => {
  it('are not stored: the course gets a note with a link to the page of the university', async () => {
    moodle(TUM); const zip = await zipOf({ 'index.html': '', 'Vorlesung/Aufzeichnung <1>.mp4': 'x'.repeat(5000), 'Vorlesung/Kapitel 1.pdf': 'v1' }), info = await readSelection([zip]); expect(info.size).toBeLessThan(100); expect(info.files.length).toBe(3)
    await importFiles([zip], null, () => {}); const v = (await db.list('file')).find(f => f.name.endsWith('.mp4'))!, html = await (await db.getBlob(v.sha))!.text()
    expect(v).toMatchObject({ mime: 'text/html', category: 'lecture' }); expect(v.size).toBeLessThan(500); expect(html).toContain(`<a href="${TUM}">`); expect(html).not.toContain('<1>'); expect((await db.blobKeys()).size).toBe(2)
    expect((await importFiles([zip], null, () => {})).same).toBe(2)
  })
  it('without a known page it is a plain note, and stored videos stay as they are', async () => {
    const r = await importFiles([pdf('v1'), new File(['x'.repeat(9000)], 'Film.MOV')], null, () => {}), v = (await db.list('file')).find(f => f.name === 'Film.MOV')!; expect(await (await db.getBlob(v.sha))!.text()).toMatch(/not stored in akademiq. Watch it on the page/); expect(r.added).toBe(2)
    moodle(TUM); const zip = await zipOf({ 'index.html': '', 'V/a.mp4': 'film' }), { courseId } = await importFiles([zip], null, () => {}), [f] = await db.list('file', courseId)
    const before = { ...f, sha: 'stored', mime: 'video/mp4', size: 4 }; await db.put('file', before); await db.putBlob('stored', new Blob(['film'])); expect(await importFiles([zip], null, () => {})).toMatchObject({ same: 1, changed: 0 }); expect(await db.get('file', f.id)).toEqual(before)
  })
})
describe('files that the Chrome extension got from Moodle', () => {
  const key = 'www.moodle.tum.de/77', sent = (files: Record<string, string | Blob>, moodleKey = key) => ({ title: 'Lernende Systeme', moodleKey, files: Object.entries(files).map(([path, c]) => ({ path, blob: new Blob([c]) })) })
  const orders = async () => Object.fromEntries((await db.list('file')).map(f => [f.path, f.order]))
  it('make a course with sorted files, split problems and matched solutions', async () => {
    docs.set('v1 ', docs.get('v1')); const r = await importSent(sent({ 'Übung/Blatt 1.pdf': 'v1', 'Übung/Lösung Blatt 1.pdf': 'v1 ', 'Vorlesung/Kapitel 1.pdf': 'l' }), null, () => {}), find = async (n: string) => (await db.list('file')).find(f => f.name === n)!
    expect(r).toMatchObject({ added: 3, same: 0 }); expect(await db.get('course', r.courseId)).toMatchObject({ title: 'Lernende Systeme', moodleKey: key }); expect((await find('Blatt 1.pdf')).markers.length).toBe(2); expect((await find('Lösung Blatt 1.pdf')).forId).toBe((await find('Blatt 1.pdf')).id); expect((await find('Kapitel 1.pdf')).mime).toBe('application/pdf')
  })
  it('go into the course of the zip: only some are sent, and the others keep their order and place', async () => {
    moodle(TUM); const { courseId } = await importFiles([await zipOf({ 'index.html': '', 'A/a.pdf': 'l1', 'Übung/Blatt 1.pdf': 'v1', 'B/b.pdf': 'l2', 'C/c.pdf': 'l3' })], null, () => {}), course = (await db.get('course', courseId))!, before = await orders()
    const f = (await db.list('file')).find(f => f.path === 'Übung/Blatt 1.pdf')!; await db.put('ink', ink(`w:${f.id}/2:0`, courseId, 'kernel-work'))
    const r = await importSent(sent({ 'C/c.pdf': 'l3', 'Übung/Blatt 1.pdf': 'v2', 'D/d.pdf': 'l4', 'Neu/b.pdf': 'l2' }), course, () => {})
    expect(r).toMatchObject({ courseId, added: 1, changed: 1, same: 2, moved: 0 }); expect(await orders()).toEqual({ ...before, 'D/d.pdf': Math.max(...Object.values(before)) + 1 })
    const now = (await db.get('file', f.id))!; expect(now.markers.map(m => m.title)).toEqual(['Warm-up', 'Bayes', 'Kernels']); expect(now.markers[2].id).toBe('2'); expect((await db.list('course')).length).toBe(1)
  })
  it('a zip becomes its files, a notebook gets its ending, a video a note, and bad paths stay inside', async () => {
    const zip = await zipOf({ 'x/one.pdf': 'l1', 'two.txt': 'l2' }); await importSent(sent({ 'A/Material.zip': zip, 'A/nb.json': '{"nbformat": 4}', 'A/film.mp4': 'x'.repeat(5000), '../../B/./c.pdf': 'l3' }), null, () => {})
    expect((await db.list('file')).map(f => [f.path, f.mime]).sort()).toEqual([['A/Material/two.txt', 'text/plain'], ['A/Material/x/one.pdf', 'application/pdf'], ['A/film.mp4', 'text/html'], ['A/nb.ipynb', 'application/x-ipynb+json'], ['B/c.pdf', 'application/pdf']])
  })
  it('a new course beside the one that exists is really new, and leaving files out works', async () => {
    const files = { 'A/a.pdf': 'l1', 'A/b.pdf': 'l2' }, one = await importSent(sent(files), null, () => {}), two = await importSent(sent(files), null, () => {}, new Set(['A/b.pdf']))
    expect(two.courseId).not.toBe(one.courseId); expect([(await db.list('file', one.courseId)).length, (await db.list('file', two.courseId)).length]).toEqual([2, 1]); await expect(importSent(sent({}), null, () => {})).rejects.toThrow('no files')
  })
  it('the zip and the address bar may name the same Moodle with and without www', () => { expect(sameMoodle(key, 'moodle.tum.de/77')).toBe(true); expect(sameMoodle(key, 'moodle.tum.de/78')).toBe(false); expect(sameMoodle(null, null)).toBe(false) })
})
it('sorting by hand still matches solutions', () => { const f = (id: string, name: string, category: FileRec['category']): FileRec => ({ id, courseId: 'c', path: name, name, folder: '', order: 0, sha: id, size: 0, mime: '', category, forId: null, markers: [], bands: [] }), l = [f('a', 'Blatt 1.pdf', 'exercise'), f('b', 'Lösung Blatt 1.pdf', 'solution')]; matchAll(l); expect(l[1].forId).toBe('a') })
