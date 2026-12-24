import 'fake-indexeddb/auto'
import { describe, expect, it, vi } from 'vitest'
;(globalThis as any).window ??= globalThis
import { readLink, readLinks } from '../src/lib/links'
import { piecesOf, readLength, readNotes, videoDoc, watchAt } from '../src/lib/video'
import { aboutVideo, goodClip, kindOf, run } from '../worker/ai'

describe('one field for all links', () => {
  it('knows what an address leads to', () => {
    for (const s of ['https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=30s', 'youtu.be/dQw4w9WgXcQ?si=x', 'https://m.youtube.com/live/dQw4w9WgXcQ', 'youtube.com/watch?list=PL1&v=dQw4w9WgXcQ']) expect(readLink(s)).toEqual({ kind: 'youtube', id: 'dQw4w9WgXcQ' })
    for (const s of ['arxiv.org/abs/1706.03762', 'https://arxiv.org/pdf/1706.03762.pdf', '1706.03762', 'arXiv:1706.03762']) expect(readLink(s)).toEqual({ kind: 'arxiv', id: '1706.03762' })
    for (const s of ['https://evil.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ', 'https://youtube.com/playlist?list=PL1', 'hello', 'https://example.com/1706.03762']) expect(readLink(s)).toBeNull()
  })
  it('takes several at once', () => expect(readLinks('youtu.be/dQw4w9WgXcQ, arXiv: 1706.03762\nyoutu.be/dQw4w9WgXcQ nope')).toEqual({ links: [{ kind: 'youtube', id: 'dQw4w9WgXcQ' }, { kind: 'arxiv', id: '1706.03762' }], bad: ['nope'] }))
})
describe('videos', () => {
  it('covers the whole length without gaps', () => {
    for (const s of [30, 900, 960, 1021, 5400]) { const p = piecesOf(s); expect(p[0].from).toBe(0); expect(p.at(-1)!.to).toBe(s); p.slice(1).forEach((x, i) => expect(x.from).toBe(p[i].to)); p.forEach(x => expect(goodClip({ id: 'dQw4w9WgXcQ', ...x })).toBe(true)) }
    expect(piecesOf(960)).toHaveLength(1)
  })
  it('reads a length', () => { expect(readLength('1:02:30')).toBe(3750); expect(readLength('45:10')).toBe(2710); expect(readLength('45')).toBe(2700); expect(readLength('long')).toBe(0) })
  it('reads notes, also with times that count from the piece', () => {
    const t = (a: string, b: string) => `=== ${a} | Eigenvalues ===\n$Av=\\lambda v$\n\n=== [${b}] | Example ===\nA case\n=== END ===`
    expect(readNotes(t('15:00', '18:20'), 900, 1800).map(p => p.at)).toEqual([900, 1100])
    expect(readNotes(t('0:00', '3:20'), 900, 1800).map(p => p.at)).toEqual([900, 1100])
    expect(readNotes(t('1:00:00', '1:03:20'), 3600, 4500)[1]).toEqual({ at: 3800, title: 'Example', text: 'A case' })
    expect(readNotes('I cannot watch this', 0, 900)).toEqual([])
  })
  it('is read like a lecture', () => {
    const d = videoDoc({ v: 1, id: 'dQw4w9WgXcQ', title: 'x', channel: '', seconds: 900, parts: [{ at: 0, title: 'One', text: 'a\n\nb' }, { at: 200, title: 'Two', text: 'c' }] })
    expect(d.pages).toBe(2); expect(d.lines.filter(l => l.size > d.bodySize * 1.12).map(l => l.text)).toEqual(['0:00 One', '3:20 Two'])
    expect(watchAt('dQw4w9WgXcQ', 200)).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=200s')
  })
})
describe('the server and Gemini', () => {
  const clip = { id: 'dQw4w9WgXcQ', from: 900, to: 1800 }, env = { GEMINI_API_KEY: 'k' } as any
  const good = JSON.stringify({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'ok' }] } }] })
  it('only lets checked clips through', () => { for (const c of [undefined, { ...clip, id: '"},{"x' }, { ...clip, to: 9000 }, { ...clip, from: 1.5 }, { ...clip, to: 900 }]) expect(goodClip(c)).toBe(false) })
  it('sends the clip, and a plainer request if the settings are not accepted', async () => {
    const sent: any[] = []
    vi.stubGlobal('fetch', vi.fn(async (_: string, i: any) => { sent.push(JSON.parse(await i.body.text())); return sent.length === 1 ? new Response('{"error":{"message":"fps not supported"}}', { status: 400 }) : new Response(good) }))
    expect((await run(env, 'gemini:m', [{ text: 'watch' }], false, 1000, undefined, false, clip)).text).toBe('ok')
    expect(sent[0].contents[0].parts[0]).toEqual({ fileData: { fileUri: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', mimeType: 'video/*' }, videoMetadata: { startOffset: '900s', endOffset: '1800s', fps: 0.25 } })
    expect(sent[0].generationConfig.mediaResolution).toBe('MEDIA_RESOLUTION_HIGH')
    expect(sent[1].contents[0].parts[0].videoMetadata).toEqual({ startOffset: '900s', endOffset: '1800s' }); expect(sent[1].generationConfig).toEqual({})
    vi.unstubAllGlobals()
  })
  it('a private video does not put the model to rest, a wrong key does', async () => {
    const ask = (status: number, message: string) => { vi.stubGlobal('fetch', async () => new Response(JSON.stringify({ error: { message } }), { status })); return run(env, 'gemini:m', [{ text: 'x' }], false, 1000, undefined, false, clip).then(() => '', e => e.kind) }
    expect(await ask(403, 'You do not have permission to access the file')).toBe('no')
    expect(await ask(403, 'API key not valid')).toBe('setup')
    expect(await ask(404, 'models/m is not found')).toBe('setup')
    expect(aboutVideo(new Error('x'))).toBeInstanceOf(Error); expect(kindOf(403, '')).toBe('setup')
    vi.unstubAllGlobals()
  })
})
