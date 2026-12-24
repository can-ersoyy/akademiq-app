// Links that were saved for later: what counts as the same link, how two devices are joined, and how the extension sends one.
import 'fake-indexeddb/auto'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
;(globalThis as any).window ??= globalThis
vi.mock('../src/lib/pdf', () => ({ loadPdf: async () => { throw new Error('no PDF here') } }))
vi.mock('../src/lib/sync', () => ({ syncSoon: () => {} }))
const db = await import('../src/lib/db'), { backend } = await import('../src/lib/backend')
const { addToCourse, isSaved, newCourseWith, noteLink, plainTitle, removeLinks, savedLinks, saveLink, saveLinks, sourceOf, titleOf } = await import('../src/lib/inbox')
const { readLink, splitLinks } = await import('../src/lib/links'), { merge } = await import('../src/lib/merge'), { takeLink } = await import('../src/lib/receive')
const { makeBackup, restoreBackup } = await import('../src/lib/backup')
type Rec = import('../src/lib/types').InboxRec

let n = 0
beforeEach(() => { vi.restoreAllMocks(); db.openAccount(`inbox-${++n}`) })
const VIDEO = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', PAPER = 'https://arxiv.org/abs/1706.03762'

describe('the inbox', () => {
  it('has the same source only once, however it is written', async () => {
    expect((await saveLink('https://youtu.be/dQw4w9WgXcQ?si=x', '(3) A song - YouTube', 10))?.fresh).toBe(true)
    expect((await saveLink('https://www.youtube.com/shorts/dQw4w9WgXcQ', 'Other', 20))?.fresh).toBe(false)
    await saveLink('https://arxiv.org/pdf/1706.03762v7.pdf', '1706.03762v7.pdf', 30); await saveLink(PAPER, '[1706.03762] Attention Is All You Need', 40)
    await saveLink('https://www.example.com/notes/?utm_source=x#part', 'Notes', 50); await saveLink('example.com/notes', '', 60)
    expect((await savedLinks()).map(r => [r.kind, r.title, r.url, r.at])).toEqual([['web', 'Notes', 'https://www.example.com/notes/', 50], ['arxiv', 'Attention Is All You Need', 'https://arxiv.org/abs/1706.03762v7', 30], ['youtube', 'A song', VIDEO, 10]])
    expect((await db.list('course')).length).toBe(0)
  })
  it('different pages stay apart, and what is no address is refused', async () => {
    const id = async (s: string) => (await sourceOf(s))?.id
    expect(await id('https://a.org/x?p=1')).not.toBe(await id('https://a.org/x?p=2')); expect(await id('https://a.org/#/x')).not.toBe(await id('https://a.org/#/y'))
    for (const s of ['javascript:alert(1)', 'file:///etc/passwd', 'hello', '']) expect(await saveLink(s)).toBeNull()
    expect((await id(`https://a.org/${'x'.repeat(3000)}`))!.length).toBeLessThan(400)
  })
  it('takes several at once, with commas inside an address', async () => {
    const r = await saveLinks('youtu.be/dQw4w9WgXcQ, arXiv: 1706.03762\nhttps://a.org/x,y;z nope youtu.be/dQw4w9WgXcQ')
    expect([r.saved.map(x => x.url), r.known.length, r.bad]).toEqual([[VIDEO, PAPER, 'https://a.org/x,y;z'], 1, ['nope']])
  })
  it('a deleted link is gone, and can be saved again', async () => {
    const id = (await saveLink(VIDEO, 'A song', 10))!.rec.id
    await removeLinks([id], 5); expect(await savedLinks()).toEqual([])
    expect((await saveLink(VIDEO, '', 7))?.fresh).toBe(true); expect((await savedLinks()).map(r => r.title)).toEqual(['A song'])
  })
  it('asks for a title that is missing, and stays without one if that fails', async () => {
    vi.spyOn(backend, 'signedIn').mockReturnValue(true); vi.spyOn(backend, 'arxivTitle').mockResolvedValue('Attention Is All You Need'); vi.spyOn(backend, 'video').mockRejectedValue(new Error('offline'))
    await saveLink(PAPER, '', 1); await saveLink(VIDEO, '', 2)
    await vi.waitFor(async () => expect((await savedLinks()).map(titleOf)).toEqual(['YouTube video', 'Attention Is All You Need']))
  })
  it('cleans titles of the browser', () => { expect(['1706.03762', 'YouTube', PAPER, 'https://a.org/x.pdf', '[1] An intro', 'C++ - YouTube'].map(plainTitle)).toEqual(['', '', '', '', 'An intro', 'C++']) })
  it('is in a backup, and comes back into another account', async () => {
    const r = (await saveLink(VIDEO, 'A song', 10))!.rec; await noteLink(r.id, ' for week 3 ')
    const b = JSON.parse(JSON.stringify(await makeBackup())); db.openAccount(`inbox-other-${n}`); expect(await savedLinks()).toEqual([])
    await restoreBackup(b); expect(await savedLinks()).toMatchObject([{ id: r.id, title: 'A song', note: 'for week 3' }])
  })
  it('that was filled without an account moves into it', async () => {
    db.openAccount('local'); await saveLink(VIDEO, 'A song'); db.openAccount(`inbox-moved-${n}`); expect(await db.localLinkCount()).toBe(1)
    await db.adoptLocal(); expect((await savedLinks()).map(r => r.title)).toEqual(['A song']); expect(await db.localLinkCount()).toBe(0)
  })
})

describe('links on two devices', () => {
  const rec = (x: Partial<Rec>): Rec => ({ id: 'youtube:x', url: VIDEO, title: '', kind: 'youtube', at: 10, ...x })
  const both = (a: Rec, b: Rec) => { const x = merge('inbox', a, b).data, y = merge('inbox', b, a).data; expect(x).toEqual(y); return x as Rec }
  it('a deletion wins over an older save, and a newer save over the deletion', () => {
    expect(isSaved(both(rec({}), rec({ removedAt: 20 })))).toBe(false); expect(isSaved(both(rec({ removedAt: 20 }), rec({ at: 30 })))).toBe(true)
  })
  it('keeps the title and the latest note, wherever they come from', () => {
    expect(both(rec({ title: 'A song', note: 'old', noteAt: 1 }), rec({ at: 30, note: 'new', noteAt: 2 }))).toMatchObject({ title: 'A song', note: 'new', at: 30 })
    expect(both(rec({ note: '', noteAt: 5 }), rec({ at: 30, note: 'old', noteAt: 2 })).note).toBe('')
  })
})

describe('from the inbox to a course', () => {
  it('the links survive the way through the address', () => {
    const list = [VIDEO, 'https://arxiv.org/abs/hep-th/9901001', 'https://a.org/x,y/z?q=1%2F2&b=ä'].map(url => ({ url }))
    const [, a, b, links] = newCourseWith(list).split('/'); expect([a, b]).toEqual(['new', 'link'])
    expect(splitLinks(decodeURIComponent(links))).toEqual({ links: [{ kind: 'youtube', id: 'dQw4w9WgXcQ' }, { kind: 'arxiv', id: 'hep-th/9901001' }], sites: ['https://a.org/x,y/z?q=1%2F2&b=%C3%A4'] })
    expect(addToCourse('c1', list).split('/').slice(0, 4)).toEqual(['', 'c', 'c1', 'link'])
  })
})

describe('a link from the extension', () => {
  it('is saved before the answer goes back', async () => {
    const r = await takeLink({ url: VIDEO, title: 'A song - YouTube' }, saveLink)
    expect(r).toMatchObject({ ok: true, saved: { fresh: true } }); expect((await savedLinks()).map(x => x.title)).toEqual(['A song'])
  })
  it('is refused if it is no web address, and says when the storage fails', async () => {
    for (const url of [undefined, 7, 'javascript:alert(1)', 'https://', `https://a.org/${'x'.repeat(5000)}`]) expect(await takeLink({ url, title: '' }, saveLink)).toEqual({ ok: false, error: 'wrong' })
    expect(await takeLink({ url: VIDEO }, async () => { throw new Error('full') })).toEqual({ ok: false, error: 'store' }); expect(await savedLinks()).toEqual([])
  })
  it('the popup and the app see the same in an address', () => {
    new Function(readFileSync(join(import.meta.dirname, '../extension/link.js'), 'utf8'))()
    const see = (globalThis as any).akademiqLink as (url: string, title?: string) => { type: string; url: string; title: string } | null
    for (const s of [VIDEO, VIDEO + '&t=30s', 'https://youtu.be/dQw4w9WgXcQ', 'https://www.youtube.com/shorts/dQw4w9WgXcQ', 'https://m.youtube.com/live/dQw4w9WgXcQ', PAPER, 'https://arxiv.org/pdf/1706.03762v7', 'https://arxiv.org/pdf/1706.03762.pdf', 'https://arxiv.org/abs/hep-th/9901001',
      'https://www.youtube.com/', 'https://www.youtube.com/playlist?list=PL1', 'https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ', 'https://arxiv.org/list/cs.LG/recent', 'https://example.com/1706.03762', 'chrome://extensions']) {
      const got = see(s, 'x'); expect(got && readLink(got.url), s).toEqual(readLink(s)); if (got) expect(got.type.toLowerCase()).toBe(readLink(s)!.kind)
    }
    expect(see(VIDEO, '(3) A song - YouTube')!.title).toBe('A song'); expect(see(PAPER, '[1706.03762] Attention')!.title).toBe('Attention'); expect(see('https://arxiv.org/pdf/1706.03762v7', '1706.03762v7.pdf')!.title).toBe('arXiv 1706.03762v7')
  })
})
