// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { backend } from '../src/lib/backend'
import { openPage, readable, wordsOf } from '../src/lib/web'
import { readBrave, readDdg, websearch } from '../worker/sources'

const hit = (href: string, title: string, snippet?: string) => `<div class="result"><h2 class="result__title"><a rel="nofollow" class="result__a" href="${href}">${title}</a></h2>
  <a class="result__url" href="${href}"> shown </a>${snippet === undefined ? '' : `<a class="result__snippet" href="${href}">${snippet}</a>`}</div>`
const to = (url: string) => `//duckduckgo.com/l/?uddg=${encodeURIComponent(url)}&amp;rut=abc`
const DDG = [
  hit('https://duckduckgo.com/y.js?ad_domain=shop.example', 'An ad', 'Buy'), hit(to('https://duckduckgo.com/y.js?ad_domain=x'), 'Another ad', 'Buy'),
  hit(to('https://en.wikipedia.org/wiki/Gradient_descent?a=1&b=2'), 'Gradient descent - Wikipedia'),
  hit(to('https://www.mit.edu/L07.pdf'), '<span class="result__type">PDF</span> Lecture 7 &amp; 8', '<b>Gradient</b> <b>descent</b>, it&#x27;s &quot;steep&quot; if a &amp;lt; b'),
  hit(to('https://www.mit.edu/L07.pdf'), 'The same again', ''), hit(to('http://127.0.0.1/admin'), 'Inside', ''), hit(to('javascript:alert(1)'), 'Script', ''), hit('//duckduckgo.com/l/?uddg=%E0%A4%A', 'Broken', ''),
].join('\n')
const good = [
  { title: 'Gradient descent - Wikipedia', url: 'https://en.wikipedia.org/wiki/Gradient_descent?a=1&b=2', snippet: '', domain: 'en.wikipedia.org' },
  { title: 'Lecture 7 & 8', url: 'https://www.mit.edu/L07.pdf', snippet: 'Gradient descent, it\'s "steep" if a &lt; b', domain: 'mit.edu' },
]
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks() })

describe('what search engines answer', () => {
  it('reads DuckDuckGo without ads, doubles and addresses that are not public', () => { expect(readDdg(DDG)).toEqual(good); expect(readDdg('<html>Are you a person?</html>')).toEqual([]) })
  it('reads Brave', () => {
    expect(readBrave({ web: { results: [{ title: 'A &amp; B', url: 'https://www.example.com/a', description: 'The <strong>first</strong>.' }, { title: 'Port', url: 'https://example.com:8080/' }, { url: 'https://example.com/none' }, null] } })).toEqual([{ title: 'A & B', url: 'https://www.example.com/a', snippet: 'The first.', domain: 'example.com' }])
    for (const d of [null, {}, { web: {} }, { web: { results: 'x' } }]) expect(readBrave(d)).toEqual([])
  })
})

describe('the search on the server', () => {
  const ask = async (env: { BRAVE_API_KEY?: string }, answer: (url: string, init: RequestInit) => Response, q = 'gradient descent') => {
    const asked: string[] = []
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => { asked.push(new URL(url).hostname); return answer(url, init) })
    return { body: await (await websearch(new URL(`https://akademiq.app/api/websearch?q=${encodeURIComponent(q)}`), env)).json() as any, asked }
  }
  const down = () => new Response('', { status: 503 })
  it('needs no key', async () => expect(await ask({}, () => new Response(DDG))).toEqual({ asked: ['html.duckduckgo.com'], body: { query: 'gradient descent', provider: 'ddg', results: good } }))
  it('asks Brave with a key, and DuckDuckGo if Brave fails', async () => {
    let key: string | null = ''
    const r = await ask({ BRAVE_API_KEY: 'k' }, (_, i) => { key = new Headers(i.headers).get('X-Subscription-Token'); return Response.json({ web: { results: [{ title: 'A', url: 'https://a.org/', description: '' }] } }) })
    expect(key).toBe('k'); expect(r.asked).toEqual(['api.search.brave.com']); expect(r.body.provider).toBe('brave')
    const other = await ask({ BRAVE_API_KEY: 'k' }, u => (u.includes('brave') ? down() : new Response(DDG)))
    expect(other.asked).toEqual(['api.search.brave.com', 'html.duckduckgo.com']); expect(other.body.provider).toBe('ddg')
  })
  it('falls back to Wikipedia and arXiv if DuckDuckGo asks for a person', async () => {
    const r = await ask({}, u => (u.includes('duckduckgo') ? new Response('', { status: 202 }) : u.includes('list=search') ? Response.json({ query: { search: [{ pageid: 1 }] } }) : u.includes('wikipedia') ? Response.json({ query: { pages: [{ title: 'Slope', extract: 'It is\n\nsteep.', fullurl: 'https://en.wikipedia.org/wiki/Slope' }] } }) : down()))
    expect(r.body).toEqual({ query: 'gradient descent', provider: 'fallback', results: [{ title: 'Slope (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Slope', snippet: 'It is steep.', domain: 'en.wikipedia.org' }] })
  })
  it('says so if nothing can be reached or asked', async () => {
    await expect(ask({}, () => { throw new TypeError('down') })).rejects.toMatchObject({ status: 502, message: 'nosearch' })
    await expect(ask({}, down, '  ')).rejects.toMatchObject({ status: 400, message: 'request' })
  })
})

describe('the reader', () => {
  const long = 'A slope says how steep a line is. '.repeat(25), URL_ = 'https://example.com/a/page'
  const show = (inner: string, head = '') => { const r = readable(`<html><head><title> The\n slope </title>${head}</head><body><nav>Menu</nav><main>${inner}<p>${long}</p></main><footer>Imprint</footer></body></html>`, URL_), el = document.createElement('div'); el.innerHTML = r.html; return { ...r, el } }
  it('keeps the text and its order, without menus', () => {
    const { title, el } = show('<h2 class="x" id="y" style="color:red">Rise</h2><ul><li>one</li></ul><pre><code>x = 1\n  y</code></pre><table><tr><td colspan="2">cell</td></tr></table>')
    expect(title).toBe('The slope'); expect(el.textContent).not.toMatch(/Menu|Imprint/)
    expect(el.querySelector('h2')!.outerHTML).toBe('<h2>Rise</h2>'); expect(el.querySelector('pre')!.textContent).toBe('x = 1\n  y'); expect(el.querySelector('td')!.getAttribute('colspan')).toBe('2'); expect(el.querySelector('li')!.textContent).toBe('one')
  })
  it('lets nothing of the page run, load or look like the app', () => {
    const { html, el } = show('<script>alert(1)</script><img src=x onerror=alert(1)><iframe src="//evil.example"></iframe><svg onload=alert(1)></svg><p onclick="alert(1)" class="explain-card" style="position:fixed">text</p><form><input name=password></form><a href="javascript:alert(1)">bad</a><a href=" JaVa\tscript:alert(1)">worse</a><a href="data:text/html,x">data</a><math><mtext><style><img src=x onerror=alert(1)></style></mtext></math>')
    expect(el.querySelector('script,img,iframe,svg,form,input,style,a')).toBeNull(); expect(el.innerHTML).toContain('<p>text</p>')
    for (const e of el.querySelectorAll('*')) expect(e.getAttributeNames()).toEqual([])
    expect(html).toContain('bad')
  })
  it('gives links their full address and a tab of their own', () => {
    const links = (s: string, head = '') => [...show(s, head).el.querySelectorAll('a')].map(a => [a.getAttribute('href'), a.target, a.rel])
    const own = ['_blank', 'noopener noreferrer']
    expect(links('<a href="../b?x=1">b</a><a href="//c.org/d">d</a><a href="#part">part</a><a target="_top" href="https://e.org/">e</a><a href="/pic"><img src="x"></a>')).toEqual([['https://example.com/b?x=1', ...own], ['https://c.org/d', ...own], ['https://e.org/', ...own]])
    expect(links('<a href="b">b</a>', '<base href="https://f.org/g/">')[0][0]).toBe('https://f.org/g/b')
  })
  it('draws formulas, and none that the page made up in our name', () => {
    const { el } = show('<p>So <span class="mwe-math-element"><math alttext="{\\displaystyle x^{2}}"><mi>x</mi></math></span>.</p><script type="math/tex; mode=display">\\frac{a}{b}</script><p data-tex="\\text{no}">yes</p>')
    expect(el.querySelectorAll('.katex')).toHaveLength(2); expect(el.querySelectorAll('.katex-display')).toHaveLength(1); expect(el.textContent).toContain('yes')
    expect(show('<script type="math/tex">\\href{javascript:alert(1)}{x}</script>').el.querySelector('a')).toBeNull()
  })
  it('finds the LaTeX of Wikipedia', () => {
    const math = `<math class="mwe-math-element mwe-math-element-block" data-mw='{"name":"math","body":{"extsrc":"\\\\mathbf{x}^2"}}'><mi>x</mi><mn>2</mn></math>`
    const { el } = show(math); expect(el.querySelector<HTMLElement>('[data-tex]')!.dataset.tex).toBe('\\mathbf{x}^2'); expect(el.querySelector('.katex-display')).not.toBeNull()
    expect(wordsOf(`${math}<p>${long}</p>`).text).toContain('$\\mathbf{x}^2$'); expect(show('<math data-mw="{"><mi>y</mi></math>').el.textContent).toMatch(/^y/)
  })
  it('leaves the words for the AI as they were', () => expect(wordsOf(`<title>T</title><nav>Menu</nav><p>So <math alttext="x^2"><mi>x</mi></math> is</p><p>${long}</p>`).text).toMatch(/^So \$x\^2\$ is\nA slope/))
  it('opens plain text, and says if there is nothing to read', async () => {
    const page = vi.spyOn(backend, 'page')
    page.mockResolvedValue(new Blob([`a < b\n<script>alert(1)</script>\n${long}`]))
    const r = await openPage('https://example.com/notes%20one.txt'); expect(r.title).toBe('notes one.txt'); expect(r.html).toMatch(/^<pre>a &lt; b\n&lt;script&gt;/)
    page.mockResolvedValue(new Blob(['<html><body><div id="root"></div></body></html>']))
    await expect(openPage(URL_)).rejects.toThrow('empty')
  })
})
