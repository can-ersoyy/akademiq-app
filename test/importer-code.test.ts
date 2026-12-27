// Programming courses: code files are text, and PDFs that lost their ending are still PDFs.
import 'fake-indexeddb/auto'
import { describe, expect, it } from 'vitest'
import { BlobWriter, TextReader, ZipWriter } from '@zip.js/zip.js'
import * as db from '../src/lib/db'
import { detectMime, importFiles, importSent, mimeOf } from '../src/lib/importer'

;(globalThis as any).window ??= globalThis
Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true })

const OTHER = 'application/octet-stream'
const stored = async (courseId: string) => Object.fromEntries((await db.list('file', courseId)).map(f => [f.path.split('/').pop(), f.mime]))

describe('mimeOf', () => {
  it('knows code and configuration files as text', () => {
    for (const n of ['a.zig', 'Spec.tla', 'Spec.cfg', 'main.rs', 'app.ts', 'Main.hs', 'q.SQL', 'src/Makefile', 'Dockerfile', 'x.dockerfile']) expect(mimeOf(n), n).toBe('text/plain')
  })
  it('keeps the known kinds, and does not guess others', () => {
    expect(mimeOf('a.pdf')).toBe('application/pdf')
    expect(mimeOf('a.ipynb')).toBe('application/x-ipynb+json')
    for (const n of ['Lecture - VSR vs. raft', 'README', 'a.bin']) expect(mimeOf(n), n).toBe(OTHER)
  })
})

describe('detectMime', () => {
  it('finds a PDF by its first bytes', async () => {
    expect(await detectMime(new Blob(['%PDF-1.7\n']), OTHER)).toBe('application/pdf')
    expect(await detectMime(new Blob(['hello world']), OTHER)).toBe(OTHER)
    expect(await detectMime(new Blob(['%PDF']), OTHER)).toBe(OTHER)
  })
  it('leaves a known kind alone', async () => expect(await detectMime(new Blob(['%PDF-1.7']), 'text/plain')).toBe('text/plain'))
})

describe('importing', () => {
  const files = { 'Lecture - VSR vs. raft': '%PDF-1.7 x', 'notes': 'not a pdf', 'main.zig': 'pub fn main() void {}' }
  const want = { 'Lecture - VSR vs. raft': 'application/pdf', notes: OTHER, 'main.zig': 'text/plain' }
  it('from a zip', async () => {
    db.openAccount('code-zip')
    const w = new ZipWriter(new BlobWriter()); for (const [k, v] of Object.entries(files)) await w.add(k, new TextReader(v))
    const { courseId } = await importFiles([new File([await w.close()], 'c.zip')], null, () => {}, new Set(), 'C', false)
    expect(await stored(courseId)).toEqual(want)
  })
  it('single files', async () => {
    db.openAccount('code-single')
    const { courseId } = await importFiles(Object.entries(files).map(([n, v]) => new File([v], n)), null, () => {}, new Set(), 'C', false)
    expect(await stored(courseId)).toEqual(want)
  })
  it('sent from Moodle', async () => {
    db.openAccount('code-sent')
    const { courseId } = await importSent({ title: 'C', moodleKey: 'm.test/1', files: Object.entries(files).map(([path, v]) => ({ path, blob: new Blob([v]) })) }, null, () => {}, new Set(), false)
    expect(await stored(courseId)).toEqual(want)
  })
})
