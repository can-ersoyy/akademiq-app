// The Chrome extension for Moodle: how its files arrive in the app.
import { describe, expect, it } from 'vitest'
import { receiver, type Arriving, type Message } from '../src/lib/receive'

const bytes = (s: string) => new TextEncoder().encode(s).buffer as ArrayBuffer
const piece = (path: string, all: string, at: number, end: number): Message => ({ kind: 'file', path, name: path.split('/').pop()!, type: 'application/pdf', size: all.length, at, part: 0, bytes: bytes(all.slice(at, end)) })
const start: Message = { kind: 'start', title: 'Analysis', moodleKey: 'moodle.tum.de/77', of: 2 }

describe('files from the extension', () => {
  it('are put together from their pieces, also empty ones', async () => {
    let a!: Arriving; const take = receiver(x => { a = x })
    expect(take({ kind: 'hello' })).toEqual({ ok: true }); expect(take(start).ok).toBe(true)
    for (const m of [piece('A/x.pdf', 'hello world', 0, 5), piece('A/x.pdf', 'hello world', 5, 11), piece('A/empty.txt', '', 0, 0)]) expect(take(m).ok).toBe(true)
    expect(take({ kind: 'done', missed: [{ name: 'film.mp4', why: 'video' }] }).ok).toBe(true)
    expect(a).toMatchObject({ state: 'done', missed: [{ name: 'film.mp4', why: 'video' }], sent: { title: 'Analysis', moodleKey: 'moodle.tum.de/77' } })
    expect(await Promise.all(a.sent.files.map(async f => [f.path, await f.blob.text()]))).toEqual([['A/x.pdf', 'hello world'], ['A/empty.txt', '']])
  })
  it('a missing piece, a wrong address and a file without a start are refused', () => {
    let a: Arriving | undefined; const take = receiver(x => { a = x })
    expect(take(piece('x', 'ab', 0, 2)).ok).toBe(false); expect(take({ ...start, moodleKey: 'javascript:1' } as Message).ok).toBe(false); expect(a).toBeUndefined()
    take(start); take(piece('x', 'abcdef', 0, 2)); expect(take(piece('x', 'abcdef', 4, 6)).ok).toBe(false); expect(a!.sent.files).toEqual([])
  })
  it('what arrived before a stop stays, and nothing new comes in while files are added', () => {
    let a!: Arriving, busy = false; const take = receiver(x => { a = x }, () => busy)
    take(start); take(piece('x', 'ab', 0, 2)); take({ kind: 'stop', note: 'Signed out', missed: [] }); expect([a.state, a.note, a.sent.files.length]).toEqual(['stopped', 'Signed out', 1])
    busy = true; expect(take(start)).toEqual({ ok: false, error: 'busy' }); expect(take({ kind: 'hello' }).ok).toBe(true); expect(a.sent.files.length).toBe(1)
  })
})
