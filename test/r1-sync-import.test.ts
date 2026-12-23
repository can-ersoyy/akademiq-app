// Release 1, `sync`: importing. Reading a PDF is replaced by fixed text; the content of a "PDF" is the name of that text.
import 'fake-indexeddb/auto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
;(globalThis as any).window ??= globalThis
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
