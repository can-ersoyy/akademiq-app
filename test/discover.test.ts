// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ApiError, backend } from '../src/lib/backend'
import { bestSheet } from '../src/lib/classify'
import { belongs, collect, discover, look } from '../src/lib/discover'
import { page } from '../worker/sources'

const AT = 'https://cvg.example.org/teaching/ss2026/3dcv', M = '/_media/teaching/ss2026/3dcv'
/** Built like the page of a real course: a table for the layout, no landmarks, and the name of the university as the first heading. */
const COURSE = `<title>Computer Vision Group - Summer Semester 2026 - 3D Computer Vision (IN2228)</title>
<a href="/teaching/ss2026/3dcv?do=login&sectok=">Login</a><h5><a href="/">Group</a></h5><h1><a href="http://www.tum.de">Technical University of Munich</a></h1>
<table><tr><td><ul><li><a href="/publications">Publications</a><li><a href="/teaching/ss2026">Summer Semester 2026</a><li><a href="/teaching/ss2026/3dcv">3D Computer Vision (IN2228)</a><li><a href="/teaching/ss2026/sma">Practical Course: Shape Analysis</a><li><a href="/teaching/archive">Archive</a><li><a href="/lectures">Lectures</a></ul></td>
<td><h1>3D Computer Vision (IN2228)</h1><a href="/_detail/teaching/x.png?id=x">x.png</a><h2>Overview</h2><p>${'The lecture is about images. '.repeat(30)}</p><h2>Contact</h2><a href="https://www.moodle.tum.de/course/view.php?id=1">Moodle</a>
<h2>Lectures</h2><a href="https://www.youtube.com/playlist?list=PL1">Playlist</a><table><tr><td><a href="${M}/3d_computer_vision_intro.pdf" title="intro.pdf (10.2 MB)">Introduction</a><td><a href="https://youtu.be/oALeFTm7-ZI">Old Lecture 01</a>
<tr><td><a href="${M}/lecture1.pdf" title="lecture1.pdf (776.3 KB)">Chapter 01: Mathematical Background</a><tr><td><a href="${M}/lecture1.pdf">Part 2</a></table>
<h2>Exercises</h2><a href="https://cvg.example.org/members/sida">A Person</a><h5>Theoretical Exercises</h5><table><tr><td><a href="${M}/ex01.pdf">Exercise 1: Groups</a><td><a href="${M}/ex01_solution.pdf">Solution 1</a><td><a href="${M}/ex_01.zip">Practical 1</a> <a href="${M}/ex_01_solutions.zip">Solved Practical 1</a>
<tr><td><a href="${M}/ex02.pdf">Exercise 2: Moving Scene</a><td><a href="${M}/ex02_solution.pdf">Solution 2</a><td><a href="${M}/ex02_solved.zip">Solved Practical 2</a> <a href="https://www.dropbox.com/scl/fi/abc/notes-session-ex3.pdf?rlkey=k&dl=0">Session Notes</a> <a href="https://x.github.io/viz.html">Viz</a></table>
<h2>Exam</h2><p>07.08.2026</p></td><td><h4>News</h4><a href="/_media/news/cvpr_2025_overview.pdf">twelve papers</a></td></tr></table><a href="/impressum">Impressum</a>`
const site = (pages: Record<string, string>) => {
  const asked: string[] = []
  vi.spyOn(backend, 'website').mockImplementation(async (url, render) => { asked.push(url + (render ? ' render' : '')); const html = pages[url + (render ? ' render' : '')]; if (html === undefined) throw new ApiError('nopage', 502); return { url, html } })
  return asked
}
const run = (url: string) => discover(url, 'en', () => {})
afterEach(() => vi.restoreAllMocks())

describe('one page', () => {
  it('finds the files of a real course page, and nothing of the site around it', () => {
    const l = look(COURSE, AT)
    expect(l.title).toBe('3D Computer Vision (IN2228)'); expect(l.videos).toEqual(['oALeFTm7-ZI']); expect(l.bare).toBe(false)
    expect(l.files.filter(f => f.on).map(f => [f.path, f.category])).toEqual([
      ['Lectures/3d_computer_vision_intro.pdf', 'lecture'], ['Lectures/lecture1.pdf', 'lecture'], ['Exercises/Theoretical Exercises/ex01.pdf', 'exercise'], ['Exercises/Theoretical Exercises/ex01_solution.pdf', 'solution'],
      ['Exercises/Theoretical Exercises/ex_01.zip', 'supplement'], ['Exercises/Theoretical Exercises/ex_01_solutions.zip', 'supplement'], ['Exercises/Theoretical Exercises/ex02.pdf', 'exercise'], ['Exercises/Theoretical Exercises/ex02_solution.pdf', 'solution'], ['Exercises/Theoretical Exercises/ex02_solved.zip', 'supplement'], ['Exercises/Theoretical Exercises/notes-session-ex3.pdf', 'lecture'],
    ])
    expect(l.files.filter(f => !f.on).map(f => f.path)).toEqual(['News/cvpr_2025_overview.pdf'])
    expect(l.files.map(f => f.size).slice(0, 3)).toEqual([Math.round(10.2 * 1024 ** 2), Math.round(776.3 * 1024), 0])
    expect(l.files.find(f => f.label === 'Session Notes')!.url).toBe('https://www.dropbox.com/scl/fi/abc/notes-session-ex3.pdf?rlkey=k&dl=1')
    expect(l.pages.filter(p => belongs(p, AT))).toEqual([])
  })
  it('names solutions so that they find their sheet', () => {
    const files = look(COURSE, AT).files.map(f => ({ id: f.label, name: f.path.split('/').pop()!, folder: f.path.split('/').slice(0, -1).join('/'), category: f.category })), sheets = files.filter(f => f.category === 'exercise')
    for (const n of [1, 2]) expect(bestSheet(files.find(f => f.id === `Solution ${n}`)!, sheets, 'solution')!.id).toMatch(`Exercise ${n}`)
  })
  it('knows files in the query of an address, on GitHub and in Google Drive', () => {
    const l = look('<h2>Folien</h2><a href="lib/exe/fetch.php?media=kurs:blatt1.pdf">Blatt 1</a><a href="https://github.com/a/b/blob/main/nb/one.ipynb">Notebook</a><a href="https://drive.google.com/file/d/1AbC/view">Script</a><a href="mailto:a@b.de">x</a><a href="javascript:alert(1)">y</a>', 'https://uni.example/kurs/')
    expect(l.files.map(f => [f.path, f.url])).toEqual([['Folien/blatt1.pdf', 'https://uni.example/kurs/lib/exe/fetch.php?media=kurs:blatt1.pdf'], ['Folien/one.ipynb', 'https://raw.githubusercontent.com/a/b/main/nb/one.ipynb'], ['Folien/Script', 'https://drive.google.com/uc?export=download&id=1AbC']])
  })
})

describe('a whole site', () => {
  it('needs one look and no AI where the page has everything', async () => {
    const asked = site({ [AT]: COURSE }), ai = vi.spyOn(backend, 'ai'), f = await run(AT)
    expect(asked).toEqual([AT]); expect(ai).not.toHaveBeenCalled(); expect(f).toMatchObject({ pages: 1, videos: 1, lost: 0, title: '3D Computer Vision (IN2228)' }); expect(f.files).toHaveLength(11)
  })
  it('follows the pages of the course, but not its neighbours, and keeps files of one name apart', async () => {
    const u = 'https://uni.example/~prof/ml'
    const asked = site({ [u]: `<title>ML</title><h1>ML</h1><p>${'text '.repeat(100)}</p><a href="/~prof/ml/week1.html">First week</a><a href="/~prof/exercises.html">Exercises</a><a href="/~prof/other">Another course</a><a href="/~prof/ml/gone.html">Gone</a>`, 'https://uni.example/~prof/ml/week1.html': '<a href="a/slides.pdf">A</a><a href="b/slides.pdf">B</a><a href="/~prof/ml">back</a><a href="/~prof/ml/deep.html">More</a>', 'https://uni.example/~prof/exercises.html': '<a href="s1.pdf">Sheet</a>', 'https://uni.example/~prof/ml/deep.html': '<a href="z.pdf">Z</a>' })
    const f = await run(u)
    expect(asked).not.toContain('https://uni.example/~prof/other'); expect(f.lost).toBe(1); expect(f.pages).toBe(5)
    expect(f.files.map(x => x.path)).toEqual(['First week/slides.pdf', 'First week/slides (2).pdf', 'Exercises/s1.pdf', 'More/z.pdf'])
  })
  it('asks the AI only if nothing is clear, and goes on without its answer', async () => {
    const u = 'https://uni.example/x/home', pages = { [u]: `<h1>Robotics</h1><p>${'text '.repeat(100)}</p><a href="/x/people">People</a><a href="/y/stuff">Everything for the class</a>`, 'https://uni.example/y/stuff': '<a href="one.pdf">One</a>' }
    const asked = site(pages), ai = vi.spyOn(backend, 'ai').mockResolvedValue({ text: 'L2\nL99' })
    expect((await run(u)).files.map(f => f.path)).toEqual(['Everything for the class/one.pdf']); expect(asked).toHaveLength(2); expect((ai.mock.calls[0][0] as any).context).toContain('L2: Everything for the class | - | https://uni.example/y/stuff')
    ai.mockRejectedValue(new ApiError('busy', 503)); expect((await run(u)).files).toEqual([])
  })
  it('opens an empty page in the browser of the server, once', async () => {
    const u = 'https://app.example/course', shown = '<h1>Course</h1><h2>Slides</h2><a href="/f/one.pdf">One</a>'
    let asked = site({ [u]: '<div id="root"></div>', [`${u} render`]: shown }); expect((await run(u)).files).toHaveLength(1); expect(asked).toEqual([u, `${u} render`])
    asked = site({ [u]: '<div id="root"></div>' }); expect((await run(u)).files).toEqual([])
  })
  it('says so if a sign-in is in the way, and can be stopped', async () => {
    site({ [AT]: '<form><input type="password"></form>' }); await expect(run(AT)).rejects.toThrow('closed')
    site({}); await expect(run(AT)).rejects.toThrow('nopage')
    site({ [AT]: COURSE }); const c = new AbortController(); c.abort(); await expect(discover(AT, 'en', () => {}, c.signal)).rejects.toMatchObject({ name: 'AbortError' })
  })
})

describe('getting the files', () => {
  it('keeps their order, checks PDFs, and names what is missing', async () => {
    const f = (path: string) => ({ url: `https://x.org/${path}`, path, label: path, category: 'lecture' as const, size: 0, on: true })
    vi.spyOn(backend, 'webfile').mockImplementation(async url => { if (url.endsWith('a.pdf')) await new Promise(r => setTimeout(r, 20)); if (url.endsWith('big.pdf')) throw new ApiError('size', 413); return new Blob([url.endsWith('fake.pdf') ? 'nothing' : '%PDF-1.7 x']) })
    const r = await collect(['a.pdf', 'fake.pdf', 'big.pdf', 'Script'].map(f), () => {})
    expect(r.files.map(x => x.path)).toEqual(['a.pdf', 'Script.pdf']); expect(r.missed.map(m => [m.name, m.why]).sort()).toEqual([['big.pdf', 'it is larger than 40 MB'], ['fake.pdf', 'it needs a sign-in or is not a file']])
  })
})

describe('the server', () => {
  afterEach(() => vi.unstubAllGlobals())
  const ask = (body: object, env = {}) => page(new Request('https://akademiq.app/api/page', { method: 'POST', body: JSON.stringify(body) }), env)
  const answer = (...list: [BodyInit | null, ResponseInit][]) => { const asked: string[] = []; vi.stubGlobal('fetch', async (u: string) => { asked.push(u); return new Response(...list[Math.min(asked.length, list.length) - 1]) }); return asked }
  it('passes zips on only as files, and no page in the place of a file', async () => {
    answer(['PK', { headers: { 'Content-Type': 'application/zip' } }]); expect(await (await ask({ url: 'https://x.org/a.zip', file: true })).text()).toBe('PK'); await expect(ask({ url: 'https://x.org/a.zip' })).rejects.toThrow('nopage')
    answer(['<html>', { headers: { 'Content-Type': 'text/html' } }]); await expect(ask({ url: 'https://x.org/a.pdf', file: true })).rejects.toThrow('nofile')
    answer(['x', { headers: { 'Content-Type': 'application/pdf', 'Content-Length': '30000000' } }]); expect((await ask({ url: 'https://x.org/a.pdf', file: true })).status).toBe(200); await expect(ask({ url: 'https://x.org/a.pdf' })).rejects.toThrow('size')
    answer([null, { status: 403 }]); await expect(ask({ url: 'https://x.org/' })).rejects.toThrow('closed')
  })
  it('says where a page is, and never goes inside a network', async () => {
    answer([null, { status: 302, headers: { Location: '/b/' } }], ['hi', { headers: { 'Content-Type': 'text/html' } }]); expect((await ask({ url: 'https://x.org/b' })).headers.get('X-Page-Url')).toBe('https://x.org/b/')
    const asked = answer([null, { status: 302, headers: { Location: 'http://127.0.0.1/' } }]); await expect(ask({ url: 'https://x.org/f.pdf', file: true })).rejects.toThrow('address'); expect(asked).toHaveLength(1)
    const quickAction = vi.fn(async () => Response.json({ result: '<p>shown', meta: { status: 200, finalUrl: 'https://x.org/c' } })), BROWSER = { quickAction } as any
    await expect(ask({ url: 'http://localhost/', render: true }, { BROWSER })).rejects.toThrow('address'); expect(quickAction).not.toHaveBeenCalled()
    const r = await ask({ url: 'https://x.org/', render: true }, { BROWSER }); expect([await r.text(), r.headers.get('X-Page-Url'), r.headers.get('Content-Type')]).toEqual(['<p>shown', 'https://x.org/c', 'application/octet-stream'])
    quickAction.mockResolvedValue(new Response('', { status: 429 })); await expect(ask({ url: 'https://x.org/', render: true }, { BROWSER })).rejects.toThrow('nobrowser'); await expect(ask({ url: 'https://x.org/', render: true })).rejects.toThrow('nobrowser')
  })
})
