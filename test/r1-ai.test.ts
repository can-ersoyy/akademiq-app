import 'fake-indexeddb/auto'
import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { getPlatformProxy } from 'wrangler'
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import worker from '../worker/index'
import { readJson } from '../worker/ai'
import { readBox } from '../src/lib/boxes'
import { enoughParts, partText, readParts, wordCount } from '../src/lib/depth'
import { cleanVisuals, onlyWords } from '../src/lib/visuals'
import { publicUrl } from '../worker/sources'
import { joinLesson, readPlan, readTypeset, sameNumbers } from '../src/lib/parse'

/*
 * Reliable AI: the real writer, backend, worker and a local database. Only Gemini, the drawing of PDF pages and the length
 * of pauses are faked. Pauses pass at once, and the clock moves on by the same time.
 */
vi.mock('../src/lib/pdf', () => ({ pdfOf: async () => ({ numPages: 2, getPage: async () => ({ getViewport: ({ scale }: any) => ({ width: 595 * scale, height: 842 * scale }), render: () => ({ promise: Promise.resolve() }) }) }) }))
const L = (page: number, top: number, text: string) => ({ page, top, bottom: top + 0.02, x: 0.1, size: 10, font: 'b', text })
const DOC = { pages: 2, landscape: false, bodyFont: 'b', bodySize: 10, lines: [L(1, .1, 'Problem 1 Gradient descent'), L(1, .15, 'Calculate the gradient descent update for the quadratic function with learning rate'), L(1, .5, 'Problem 2 Eigenvalues'), L(1, .55, 'Determine eigenvalues eigenvectors symmetric matrix using characteristic polynomial decomposition'), L(2, .1, 'Problem 3 Entropy'), L(2, .15, 'Compute entropy mutual information between discrete random variables given table')] }
vi.mock('../src/lib/pdftext', () => ({ readText: async () => DOC }))

const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const LIST = ['gemini:gemini-3.5-flash-lite', 'gemini:gemini-3.1-flash-lite', 'openrouter:openrouter/free']
const ST = globalThis.setTimeout, realNow = Date.now.bind(Date)
let px: any, env: any, up: (url: string, body: any) => Response | Promise<Response>, calls: string[] = [], asked: any[] = [], pauses: number[] = [], skew = 0, fast = false, stopAt = Infinity, OWNER = '', FRIEND = ''
let W: typeof import('../src/lib/writer'), D: typeof import('../src/lib/db'), B: typeof import('../src/lib/backend')
const waits: Promise<unknown>[] = []
const gem = (text: string, finishReason = 'STOP') => new Response(JSON.stringify({ candidates: [{ finishReason, content: { parts: text ? [{ text }] : [] } }], usageMetadata: {} }))
const bad = (s: number, m = 'x') => new Response(s === 524 ? '<html>error code: 524</html>' : JSON.stringify({ error: { message: m } }), { status: s })
const call = (path: string, token: string, init: any = {}) => worker.fetch!(new Request('http://localhost/api/' + path, { ...init, headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), ...init.headers } }) as any, env, { waitUntil: (p: any) => waits.push(p), passThroughOnException() {} } as any) as Promise<Response>
const post = async (path: string, body: unknown, token: string) => { const r = await call(path, token, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) }); return { status: r.status, head: r.headers.get('X-AI-Used'), body: await r.json() as any } }
const q = async (s: string, ...a: unknown[]) => (await env.DB.prepare(s).bind(...a).all()).results as any[]
const settings = (more: object = {}) => env.DB.prepare("INSERT OR REPLACE INTO settings VALUES ('ai', ?)").bind(JSON.stringify({ check: LIST, write: LIST, checksPerDay: 10, writesPerDay: 250, storageMb: 200, courses: 2, ...more })).run()
const user = async (id: string, owner = 0) => { const token = sha('tok' + id); await env.DB.prepare('INSERT INTO users (id,email,salt,verifier,recovery,owner,created) VALUES (?,?,?,?,?,?,1)').bind(id, id + '@x.de', 's', 'v', 'r', owner).run(); await env.DB.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(sha(token), id, Date.now()).run(); return token }
const ask = (o: object = {}, n = 1, v = 3) => [JSON.stringify({ ...(v ? { v } : {}), mode: 'check', lang: 'en', title: 't', labels: Array(n).fill("STUDENT'S WORK"), ...o }), ...Array(n).fill('AAAA')].join('\n')
const chat = { mode: 'chat', question: 'hi', labels: [] }, lesson = { mode: 'lesson', labels: [] }

beforeAll(async () => {
  px = await getPlatformProxy<any>({ persist: false, remoteBindings: false })
  env = { DB: px.env.DB, FILES: px.env.FILES, ASSETS: px.env.ASSETS, GEMINI_API_KEY: 'g', OPENROUTER_API_KEY: 'o' }
  for (const f of readdirSync('migrations').sort()) for (const s of readFileSync('migrations/' + f, 'utf8').replace(/--.*$/gm, '').split(';')) if (s.trim()) await env.DB.prepare(s).run()
  OWNER = await user('owner', 1); FRIEND = await user('friend')
  const mem = new Map([['akademiq-token', OWNER]]), g = globalThis as any
  g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) }
  g.document = { addEventListener() {}, createElement: () => ({ width: 0, height: 0, getContext: () => ({}), toDataURL: () => 'data:image/jpeg;base64,AAAA' }) }
  g.window = g; g.addEventListener ??= () => {}
  g.fetch = async (u: any, i: any) => {
    const url = String(u)
    if (url.startsWith('/api/')) { if (/ai$/.test(url)) { asked.push(JSON.parse(String(i.body).split('\n')[0])); if (asked.length >= stopAt) await W.stopWriting('c') } return call(url.slice(5), '', { ...i }) }
    calls.push(url.replace(/.*models\//, '').replace(/:generateContent$/, ''))
    return up(url, i.body ? JSON.parse(await new Response(i.body).text()) : '')
  }
  g.setTimeout = (f: any, ms = 0, ...a: any[]) => { if (fast && ms >= 1000 && ms < 1e8) { pauses.push(ms); skew += ms; return ST(f, 1, ...a) } return ST(f, ms, ...a) }
  Date.now = () => realNow() + skew
  D = await import('../src/lib/db'); W = await import('../src/lib/writer'); B = await import('../src/lib/backend')
}, 60000)
afterAll(() => px.dispose())
beforeEach(async () => { calls = []; asked = []; pauses = []; stopAt = Infinity; delete env.AI; env.GEMINI_API_KEY = 'g'; for (const t of ['ai_rest', 'ai_usage', 'ai_log']) await env.DB.exec('DELETE FROM ' + t); await settings() })

describe('server: what a failure means', () => {
  it('B4: refused only if every model refused', async () => {
    up = u => (/3\.5/.test(u) ? gem('', 'RECITATION') : bad(503))
    expect((await post('ai', ask({ mode: 'typeset' }), FRIEND)).body.error).toBe('busy')
    await env.DB.exec('DELETE FROM ai_rest'); up = u => (u.includes('openrouter') ? bad(404, 'No endpoints found that support image input') : gem('', 'RECITATION'))
    expect((await post('ai', ask({ mode: 'typeset' }), FRIEND)).body.error).toBe('refused')
  })
  it('B4: older apps, which stop at "busy", still hear "refused"', async () => {
    up = u => (/3\.5/.test(u) ? gem('', 'RECITATION') : bad(503))
    expect((await post('ai', ask({ mode: 'typeset' }, 1, 2), FRIEND)).body.error).toBe('refused')
  })
  it('B5: a wrong key or a model that is gone is no refusal, and the admin panel shows it', async () => {
    up = u => (/3\.5/.test(u) ? bad(404, 'models/x is not found') : bad(401, 'bad key'))
    for (const v of [3, 2]) { await env.DB.exec('DELETE FROM ai_rest'); const r = (await post('ai', ask(lesson, 0, v), FRIEND)).body; expect([r.error, r.why]).toEqual(['busy', 'setup']); expect(r.retryAt - Date.now()).toBeGreaterThan(3_000_000) }
    const n = calls.length, again = await post('ai', ask(chat, 0), FRIEND)
    expect([again.status, again.body.why, calls.length]).toEqual([503, 'setup', n])
    const panel = await (await call('admin', OWNER)).json() as any
    expect(panel.rest.map((r: any) => r.note).sort()).toEqual(['setup: 401: bad key', 'setup: 401: bad key', 'setup: 404: models/x is not found'].sort())
    up = () => gem('ready'); expect((await post('admin/test', { model: LIST[0] }, OWNER)).body.ok).toBe(true)
    expect((await post('ai', ask(chat, 0), FRIEND)).body.text).toBe('ready')
  })
  it('B5: a wrong Gemini key comes as 400', async () => { up = u => (u.includes('openrouter') ? bad(403, 'no') : bad(400, 'API key not valid. Please pass a valid API key.')); expect((await post('ai', ask(lesson, 0), FRIEND)).body.why).toBe('setup') })
  it('B3: every way to stop but STOP counts as cut, and another model gets a chance', async () => {
    for (const why of ['SAFETY', 'RECITATION', 'OTHER', 'MAX_TOKENS']) { up = u => (u.includes('openrouter') ? bad(500) : gem('=== IDEA ===\nhalf', why)); expect((await post('ai', ask(lesson, 0), FRIEND)).body).toMatchObject({ cut: true, why, text: '=== IDEA ===\nhalf' }) }
    up = u => (/3\.5/.test(u) ? gem('half', 'RECITATION') : gem('whole')); expect((await post('ai', ask(lesson, 0), FRIEND)).body).toMatchObject({ cut: false, text: 'whole' })
  })
})
describe('server: requests of the day', () => {
  const used = async () => (await q("SELECT used FROM ai_usage WHERE user_id = 'friend'"))[0]?.used ?? 0
  it('B6: ten failed checks cost nothing', async () => {
    up = () => bad(500)
    for (let i = 0; i < 11; i++) { const r = await post('ai', ask(), FRIEND); expect(r.body.error).toBe('busy'); expect(r.body.used).toBe('checks;0;10') }
    up = () => gem('I cannot read this'); await post('ai', ask(), FRIEND)
    expect(await used()).toBe(0)
    up = () => gem('{"score": 3, "summary": "ok"}'); expect((await post('ai', ask(), FRIEND)).body.score).toBe(3); expect(await used()).toBe(1)
  })
  it('B6: parallel requests neither pass the limit nor lose one', async () => {
    up = () => gem('{"score": 3}')
    const r = await Promise.all(Array.from({ length: 15 }, () => post('ai', ask(), FRIEND)))
    expect([r.filter(x => x.body.score === 3).length, r.filter(x => x.body.error === 'daily').length, await used()]).toEqual([10, 5, 10])
    await env.DB.exec('DELETE FROM ai_usage')
    up = (_, b) => (JSON.stringify(b).includes('Title: bad') ? bad(500) : gem('{"score": 3}'))
    const s = await Promise.all(Array.from({ length: 10 }, (_, i) => post('ai', ask({ title: i % 2 ? 'bad' : 'good' }), FRIEND)))
    expect([s.filter(x => x.body.score === 3).length, await used()]).toEqual([5, 5])
  })
  it('B6: older apps that write a course without end are still stopped by the count', async () => {
    up = () => bad(500); await post('ai', ask(lesson, 0, 2), FRIEND); expect((await q('SELECT writes FROM ai_usage'))[0].writes).toBe(1)
    await post('ai', ask({}, 1, 2), FRIEND); expect(await used()).toBe(0)
  })
})
describe('server: overloaded models', () => {
  it('B8: writing a course does not block the chat of others', async () => {
    up = () => bad(503); await post('ai', ask(lesson, 0), OWNER)
    up = () => gem('hello'); expect((await post('ai', ask(chat, 0), FRIEND)).body.text).toBe('hello')
    expect((await post('ai', ask(lesson, 0), OWNER)).status).toBe(503)
    up = () => bad(429, 'too many'); await env.DB.exec('DELETE FROM ai_rest'); await post('ai', ask(lesson, 0), OWNER)
    up = () => gem('hello'); expect((await post('ai', ask(chat, 0), FRIEND)).body.text).toBe('hello')
  })
  it('B8: a rest is short and grows, and a question is asked anyway', async () => {
    up = () => bad(503); await post('ai', ask(chat, 0), FRIEND)
    const [a] = await q('SELECT until, note FROM ai_rest WHERE model = ?', LIST[0]); expect(a.until - Date.now()).toBeLessThan(8000)
    const n = calls.length; await post('ai', ask(chat, 0), FRIEND); expect(calls.length).toBe(n + 3)
    const [b] = await q('SELECT until, note FROM ai_rest WHERE model = ?', LIST[0]); expect(b.note).toMatch(/^2x 503/); expect(b.until).toBeGreaterThan(a.until)
    up = () => gem('hello'); expect((await post('ai', ask(chat, 0), FRIEND)).body.text).toBe('hello'); expect(await q('SELECT * FROM ai_rest WHERE model = ?', LIST[0])).toEqual([])
  })
  it('a daily limit is the same for all', async () => { up = () => bad(429, 'GenerateRequestsPerDayPerProject'); await post('ai', ask(lesson, 0), OWNER); expect((await post('ai', ask(chat, 0), FRIEND)).status).toBe(503) })
})
describe('server: models for single tasks', () => {
  it('sends the same request as before without the new settings', async () => {
    let sent: any; up = (_, b) => { sent = b; return gem('x') }
    await post('ai', ask(lesson, 0), OWNER); expect(sent.generationConfig).toEqual({})
    up = (_, b) => { sent = b; return gem('{"score":1}') }; await post('ai', ask(), OWNER); expect(sent.generationConfig).toEqual({ responseMimeType: 'application/json' })
  })
  it('uses the list and the thinking level of the task, and does without if the model does not know the level', async () => {
    await settings({ routes: { chat: ['gemini:gemini-3.8-flash'] }, thinking: { chat: 'minimal', lesson: 'low' } })
    const sent: any[] = []; up = (u, b) => { sent.push(b.generationConfig); return /3\.8/.test(u) && b.generationConfig.thinkingConfig ? bad(400, 'Thinking level is not supported') : gem('ok') }
    expect((await post('ai', ask(chat, 0), FRIEND)).body.model).toBe('gemini-3.8-flash'); expect(sent).toEqual([{ thinkingConfig: { thinkingLevel: 'minimal' } }, {}])
    await post('ai', ask(chat, 0), FRIEND); expect(sent.length).toBe(3)
    expect((await post('ai', ask(lesson, 0), FRIEND)).body.model).toBe('gemini-3.5-flash-lite'); expect(sent[3]).toEqual({ thinkingConfig: { thinkingLevel: 'low' } })
  })
  it('an admin page from before does not delete them', async () => {
    const base = { check: LIST, write: LIST, checksPerDay: 1, writesPerDay: 1, storageMb: 1, courses: 1 }, routes = { chat: ['workersai:gemma-4-26b-a4b-it'] }
    expect((await post('admin/settings', { ...base, routes, thinking: { chat: 'low' } }, OWNER)).body.settings).toEqual({ ...base, routes, thinking: { chat: 'low' } })
    expect((await post('admin/settings', base, OWNER)).body.settings.routes).toEqual(routes)
    expect((await post('admin/settings', { ...base, routes: {}, thinking: {} }, OWNER)).body.settings).toEqual(base)
    for (const wrong of [{ routes: { chat: [] } }, { routes: { nonsense: LIST } }, { routes: { chat: ['evil:x'] } }, { thinking: { chat: 'huge' } }]) expect((await post('admin/settings', { ...base, ...wrong }, OWNER)).status).toBe(400)
  })
})
describe('server: Workers AI', () => {
  const G = 'workersai:gemma-4-26b-a4b-it'
  it('is skipped without its binding', async () => { await settings({ check: [G, LIST[0]] }); up = () => gem('hi'); expect((await post('ai', ask(chat, 0), FRIEND)).body.text).toBe('hi'); await settings({ check: [G] }); expect((await post('ai', ask(chat, 0), FRIEND)).body.error).toBe('nokey') })
  it('gets text and pictures, and its answer is read', async () => {
    const got: any[] = []; env.AI = { run: async (...a: any[]) => { got.push(a); return { choices: [{ finish_reason: 'stop', message: { content: '{"score": 2}' } }], usage: { prompt_tokens: 7, completion_tokens: 3 } } } }
    await settings({ check: [G] }); expect((await post('ai', ask(), FRIEND)).body).toMatchObject({ score: 2, model: 'gemma-4-26b-a4b-it' })
    expect(got[0][0]).toBe('@cf/google/gemma-4-26b-a4b-it'); expect(got[0][1].messages[0].content.at(-1)).toEqual({ type: 'image_url', image_url: { url: 'data:image/jpeg;base64,AAAA' } })
    expect((await q('SELECT tokens_in, tokens_out FROM ai_log'))[0]).toEqual({ tokens_in: 7, tokens_out: 3 })
  })
  it('its errors mean the same as those of the others', async () => {
    await settings({ check: [G] })
    const fail = async (m: string) => { await env.DB.exec('DELETE FROM ai_rest'); env.AI = { run: async () => { throw new Error(m) } }; const r = (await post('ai', ask(chat, 0), FRIEND)).body, [rest] = await q('SELECT * FROM ai_rest'); return [r.error, r.why ?? '', rest ? rest.until - Date.now() > 700_000 || rest.note.startsWith('setup') ? 'long' : 'short' : ''] }
    expect(await fail('AiError: 5007: No such model')).toEqual(['busy', 'setup', 'long']); expect(await fail('Binding AI needs to be run remotely')).toEqual(['busy', 'setup', 'long'])
    expect((await fail('3040: Capacity temporarily exceeded'))).toEqual(['busy', '', 'short']); expect(await fail('5006: Invalid input')).toEqual(['refused', '', ''])
    await fail('4006: you have used up your daily free allocation of 10,000 neurons'); const [r] = await q('SELECT until FROM ai_rest'); expect(new Date(r.until).toISOString().slice(11, 16)).toBe('00:05')
  })
  it('too many pictures go to the next model', async () => { env.AI = { run: async () => { throw new Error('never') } }; await settings({ check: [G, LIST[0]] }); up = () => gem('{"score": 1}'); const big = 'A'.repeat(3_100_000); expect((await post('ai', ask().replace(/AAAA$/, big), FRIEND)).body.model).toBe('gemini-3.5-flash-lite') })
})
describe('B7: LaTeX in JSON', () => {
  const R = String.raw, T: [string, string, string][] = [
    ['fraction', R`$\\frac{1}{2}$`, R`$\frac{1}{2}$`], ['line break and word', R`First line.\nThen b) is wrong.`, 'First line.\nThen b) is wrong.'], ['German line break', R`Erste Zeile.\nDann weiter`, 'Erste Zeile.\nDann weiter'],
    ['line breaks before i), next, not', R`a)\ni) x\nnext\nnot yet\nnew try`, 'a)\ni) x\nnext\nnot yet\nnew try'], ['matrix', R`$\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}$`, R`$\begin{pmatrix}1&2\\3&4\end{pmatrix}$`], ['umlaut', R`f\u00fcr $\\mu$`, R`für $\mu$`], ['quote', R`the \"mean\" 1\/2`, 'the "mean" 1/2'],
    ['one backslash: frac, theta', R`$\frac{1}{2}\theta\rho\beta$`, R`$\frac{1}{2}\theta\rho\beta$`], ['ne', R`$a \ne b$`, R`$a \ne b$`], ['nu', R`$\nu = 3$`, R`$\nu = 3$`], ['to', R`$x \to 0$`, R`$x \to 0$`], ['underline', R`$\underline{x}$`, R`$\underline{x}$`], ['uparrow', R`$\uparrow \upsilon \cup$`, R`$\uparrow \upsilon \cup$`],
    ['matrix with single ones', R`$\begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix}$`, R`$\begin{pmatrix} 1 & 2 \\ 3 & 4 \end{pmatrix}$`], ['mixed', R`So:\nThe term $\nabla f$ is wrong.\nUse $\nu$.`, 'So:\nThe term ' + R`$\nabla f$` + ' is wrong.\nUse ' + R`$\nu$.`], ['real line break', 'a\nb', 'a\nb'], ['apostrophe', R`the student\'s sign`, "the student's sign"],
  ]
  for (const [name, raw, want] of T) it(name, () => expect(readJson(`{"score": 4, "summary": "${raw}"}`).summary).toBe(want))
  it('never changes JSON that was right', () => {
    const bits = ['$', ' ', 'a', 'word', '\n', '\nThe ', '\n- ', '"', '\\frac{1}{2}', '\\nabla ', '\\theta', '\\nu ', '\\ne ', '\\\\', '\\,', '\\{', '\\underline{x}', 'ä', '/', '{', '}', '\t', '\\begin{pmatrix}', '\\end{pmatrix}', '&', '1']
    let seed = 7; const rnd = () => (seed = (seed * 48271) % 2147483647) / 2147483647
    for (let n = 0; n < 5000; n++) { const s = Array.from({ length: 12 }, () => bits[Math.floor(rnd() * bits.length)]).join(''); expect(readJson(JSON.stringify({ score: 1, s })).s).toBe(s) }
  })
  it('throws on a cut answer', () => expect(() => readJson('{"score": 4, "summary": "abc')).toThrow())
})

describe('reading answers', () => {
  const t = (n: number, more = {}) => ({ id: `t${n}`, title: `T${n}`, summary: '', look: 'x', sources: [], problems: [], ...more })
  it('L1: topics without files stay when files are added, and no name is used twice', () => {
    const r = readPlan('TOPIC | T2: Bode\nPAGES | File 1 | 1-1\nTOPIC | Root locus | new\nPAGES | File 1 | 1-1', [{ id: 'f', pages: 1 }], [], [t(1), t(2), t(3)], ['t4', 't6'])
    expect(r.map(x => [x.id, x.title, x.sources.length])).toEqual([['t1', 'T1', 0], ['t2', 'T2', 1], ['t3', 'T3', 0], ['t5', 'Root locus', 1]])
  })
  it('B3: puts a chapter together from pieces', () => {
    const a = joinLesson(null, '=== IDEA ===\ni\n=== EXPLANATION ===\nThe gradient is $$x', true)!
    expect(a).toEqual({ sections: [{ kind: 'idea', text: 'i' }, { kind: 'explanation', text: 'The gradient is' }], cards: [], missing: ['explanation', 'formulas', 'example', 'mistakes', 'cards'] })
    const b = joinLesson(a, '=== IDEA ===\nother\n=== EXPLANATION ===\nThe gradient is the slope.\n=== FORMULAS ===\nf', true)!
    expect([b.sections.map(s => s.text), b.missing]).toEqual([['i', 'The gradient is the slope.', 'f'], ['formulas', 'example', 'mistakes', 'cards']])
    const c = joinLesson(b, '=== FORMULAS ===\nf1\n=== EXAMPLE ===\ne\n=== CARDS ===\nQ: q\nA: a\n=== END ===', false)!
    expect([c.sections.map(s => s.text), c.cards.length, c.missing]).toEqual([['i', 'The gradient is the slope.', 'f1', 'e'], 1, []])
  })
  it('B9: notices a solution that was cut off', () => { const s = '=== PROBLEM 1 ===\none\n=== SOLUTION 1 ===\nThe first st'; expect(readTypeset(s, true).get(1)).toEqual({ text: 'one', solution: '', half: true }); expect(readTypeset(s, false).get(1)!.half).toBeUndefined() })
  it('B11: notices other numbers', () => {
    const pdf = 'Given 12.5 kg, 340 m, 0,25 s and 17 N (10 Punkte)'
    expect(sameNumbers(pdf, 'Given $12.5$ kg, $340$ m, $0{,}25$ s and $17$ N')).toBe(true); expect(sameNumbers(pdf, 'Given $13.5$ kg, $430$ m, $0{,}35$ s and $17$ N')).toBe(false)
  })
})

const LESSON = '=== IDEA ===\ni\n=== EXPLANATION ===\nnew text\n=== CARDS ===\nQ: a\nA: b\n=== END ==='
const topic = (n: number, more = {}) => ({ id: 't' + n, title: 'Topic ' + n, summary: 's', sources: [], problems: [], ...more })
const mk = (y: number, page: number, n: number, title: string) => ({ id: String(n), label: String(n), title, points: null, page, y })
const SHEET = { id: 'f', courseId: 'c', path: 'p', name: 'Sheet.pdf', folder: '', order: 1, sha: 'S', size: 1, mime: 'application/pdf', category: 'exercise', forId: null, bands: [{ top: .05, bottom: .95 }, { top: .05, bottom: .95 }], markers: [mk(.09, 1, 1, 'Gradient descent'), mk(.49, 1, 2, 'Eigenvalues'), mk(.09, 2, 3, 'Entropy')] }
let db = 0
async function setup(topics: any[], files: any[] = []) {
  await quiet(); D.openAccount('w' + ++db)
  await D.put('course', { id: 'c', title: 'Course', lang: 'en', depth: 'short', at: 1 } as any)
  if (files.length) await D.put('file', ...files)
  await D.put('plan', { id: 'c', courseId: 'c', topics, known: files.map(f => f.id), model: 'm', at: 1 } as any)
}
const quiet = async () => { for (let i = 0; i < 20000 && W.writerState().courseId; i++) await new Promise(r => ST(r, 5)); await new Promise(r => ST(r, 30)) }
const until = async (f: () => Promise<unknown> | unknown) => { for (let i = 0; i < 3000; i++) { if (await f()) return; await new Promise(r => ST(r, 5)) } throw new Error('never happened') }
const go = async (n = Infinity) => { stopAt = n; await W.startWriting('c'); for (let i = 0; i < 20000 && (await W.isOn('c') || W.writerState().courseId); i++) await new Promise(r => ST(r, 5)); await quiet() }
const ids = async (k: 'lesson' | 'typeset') => (await D.list(k, 'c')).map(l => l.id).sort()
const fails = () => D.meta<any>('fails:c')

describe('writing a course', () => {
  beforeAll(() => { fast = true })
  it('B1: a part that always fails does not stop the others, and ends', async () => {
    await setup([topic(1), topic(2), topic(3)]); up = (u, b) => (u.includes('openrouter') ? bad(503) : JSON.stringify(b).includes('Title: Topic 1') ? bad(524) : gem(LESSON))
    let waiting = 0; const off = W.onWriter(() => void W.progressOf('c').then(p => { waiting = Math.max(waiting, p.waiting) }))
    await go(60); off()
    expect(await ids('lesson')).toEqual(['c/t2', 'c/t3']); expect(asked.slice(0, 3).map(a => a.title)).toEqual(['Topic 1', 'Topic 2', 'Topic 3'])
    expect(asked.length).toBe(17); expect(await fails()).toEqual({ 'c/t1': 3 }); expect(waiting).toBe(1); expect((await q('SELECT note FROM ai_log WHERE ok = 0')).length).toBeGreaterThan(0)
  }, 60000)
  it('B1: if nothing works at all, there are few requests, and everything is written afterwards', async () => {
    await setup(Array.from({ length: 12 }, (_, i) => topic(i + 1))); const t0 = Date.now(), at: number[] = []
    up = () => { if (Date.now() - t0 > 6 * 3_600_000) return gem(LESSON); at.push(Date.now()); return bad(500) }
    await go(); expect(await ids('lesson')).toHaveLength(12); expect(at.length / 3).toBeLessThan(25); expect(await fails()).toEqual({}); expect(await D.meta('later:c')).toEqual({})
  }, 60000)
  it('B1: resting models are not asked again by every part', async () => {
    await setup(Array.from({ length: 8 }, (_, i) => topic(i + 1))); up = () => bad(429, 'GenerateRequestsPerDayPerProject'); await go(3); expect(asked.length).toBe(3); expect(calls.length).toBe(6); expect(Math.max(...pauses)).toBeGreaterThan(60_000); expect(await fails()).toEqual({})
  }, 30000)
  it('B1: a lost connection is not counted as a failure', async () => {
    await setup([topic(1), topic(2)]); const f = globalThis.fetch; let n = 0
    globalThis.fetch = (async (u: any, i: any) => { if (/ai$/.test(String(u)) && n++ < 6) throw new TypeError('Load failed'); return f(u, i) }) as any
    up = () => gem(LESSON); try { await go() } finally { globalThis.fetch = f }
    expect(await ids('lesson')).toEqual(['c/t1', 'c/t2']); expect(await fails()).toEqual({})
  }, 30000)
  it('B2: a cut answer that belongs elsewhere ends', async () => {
    await setup([], [SHEET]); up = () => gem('=== PROBLEM 12 ===\nsomething about sorting networks, pipelines, hazards, registers and caches\n=== SOLUTION 12 ===\nblah blah', 'MAX_TOKENS')
    await go(60); expect(asked.length).toBeLessThan(15); expect(Object.values(await fails())).toContain(3)
  }, 30000)
  it('B3: a chapter that broke off is continued with what is missing', async () => {
    await setup([topic(1)]); let n = 0
    up = (u, b) => { if (u.includes('openrouter')) return bad(503); const t = JSON.stringify(b); return ++n === 1 ? gem('=== IDEA ===\nfirst idea\n=== EXPLANATION ===\nThe gradient of the', 'MAX_TOKENS') : (expect(t).toContain('Write only these sections'), expect(t).toContain('EXPLANATION, FORMULAS'), expect(t).toContain('ALREADY WRITTEN:\\n=== IDEA ===\\nfirst idea'), gem('=== EXPLANATION ===\nThe gradient of the loss is small.\n=== CARDS ===\nQ: a\nA: b\n=== END ===')) }
    await go(10); const l = (await D.get('lesson', 'c/t1'))!
    expect(asked.map(a => a.only)).toEqual([undefined, ['EXPLANATION', 'FORMULAS', 'EXAMPLE', 'MISTAKES', 'CARDS']]); expect(l.sections.map(s => s.text)).toEqual(['first idea', 'The gradient of the loss is small.']); expect(l.missing).toBeUndefined()
  }, 30000)
  it('B3: a chapter that never gets finished stays readable, but does not count as done', async () => {
    await setup([topic(1)]); up = () => gem('=== IDEA ===\ni\n=== EXPLANATION ===\nThe gradient of the', 'SAFETY')
    await go(20); expect((await D.get('lesson', 'c/t1'))!.missing).toContain('explanation'); const p = await W.progressOf('c'); expect([p.topicsDone, p.failed]).toEqual([0, 1]); expect(asked.length).toBeLessThanOrEqual(6)
    up = () => gem(LESSON); await go(); expect((await D.get('lesson', 'c/t1'))!.missing).toBeUndefined(); expect((await W.progressOf('c')).topicsDone).toBe(1)
  }, 30000)
  it('B4: a busy hour does not give up a problem, and wrongly given-up ones get one chance, once', async () => {
    await setup([], [{ ...SHEET, markers: [SHEET.markers[0]] }]); let n = 0
    const TEXT = '=== PROBLEM 701 ===\nCalculate the gradient descent update for the quadratic function with learning rate\n=== END ==='
    up = u => (++n > 6 ? gem(TEXT) : /3\.5/.test(u) ? gem('', 'RECITATION') : bad(503)); await go(20); expect(await ids('typeset')).toEqual(['f/1'])
    await setup([], [{ ...SHEET, markers: [SHEET.markers[0]] }]); await D.setMeta('fails:c', { 'f#0': 3 }); await D.setMeta('write:c', false); await D.setMeta('texts:c', 1); up = () => gem('', 'RECITATION'); asked = []
    await W.repairTexts('c'); await until(() => asked.length > 0); await quiet(); const once = asked.length; expect(await fails()).toEqual({ 'f#0': 3 })
    await W.repairTexts('c'); await quiet(); expect(asked.length).toBe(once)
  }, 30000)
  it('B5: a wrong key does not count against the course', async () => {
    await setup([topic(1), topic(2)]); let n = 0; up = () => (n++ < 3 ? bad(401, 'bad key') : gem(LESSON)); await go(); expect(await fails()).toEqual({}); expect(await ids('lesson')).toEqual(['c/t1', 'c/t2']); expect(pauses.some(p => p > 3_000_000)).toBe(true)
  }, 30000)
  it('B9: a solution that broke off is asked for again', async () => {
    await setup([], [{ ...SHEET, markers: [SHEET.markers[0]] }, { ...SHEET, id: 'sol', sha: 'S2', category: 'solution', forId: 'f', name: 'sol.pdf', markers: [SHEET.markers[0]] }]); let n = 0
    const P = '=== PROBLEM 701 ===\nCalculate the gradient descent update for the quadratic function with learning rate\n=== SOLUTION 701 ===\n'
    up = () => (n++ ? gem(P + 'The update of the gradient descent for the quadratic function is small.\n=== END ===') : gem(P + 'The upd', 'MAX_TOKENS')); await go(10)
    expect(asked.length).toBe(2); expect(await D.get('typeset', 'f/1')).toMatchObject({ solution: 'The update of the gradient descent for the quadratic function is small.' }); expect((await D.get('typeset', 'f/1'))!.half).toBeUndefined()
  }, 30000)
  it('B1: a text that cannot be translated does not stop the others', async () => {
    const long = (w: string) => ({ courseId: 'c', sections: [{ kind: 'explanation' as const, text: `${w} words `.repeat(700) }], cards: [], images: [], extras: true, model: '', at: 1 })
    await setup([topic(1), topic(2), topic(3)]); for (const n of [1, 2, 3]) await D.put('lesson', { id: `c/t${n}`, ...long(`topic${n}`) })
    up = (_, b) => { const t = b.contents[0].parts.at(-1).text as string; return t.includes('topic1 words') ? bad(524) : gem([...t.matchAll(/^=== (\d+) ===\n(.*)$/gm)].map(m => `=== ${m[1]} ===\n${m[2]}`).join('\n') + '\n=== END ===') }
    await W.startTranslating('c', 'de', 'cloud'); await until(async () => !Object.keys((await D.meta<object>('translate:c'))!).length); await quiet()
    expect((await D.list('translation', 'c')).map(t => t.what)).toEqual(expect.arrayContaining(['lesson/c/t2', 'lesson/c/t3'])); expect(Object.values(await fails())).toContain(3); expect(asked.length).toBeLessThan(40)
  }, 60000)
  it('L1: a lecture that is added to a course from a topic takes nothing away', async () => {
    await setup([topic(1, { look: 'a' }), topic(2, { look: 'b' }), topic(3, { look: 'c' })]); up = () => gem(LESSON); await go()
    await D.put('lesson', { id: 'c/t4', courseId: 'c', sections: [{ kind: 'explanation', text: 'of a topic that is gone' }], cards: [], images: [], model: '', at: 1 })
    await D.put('file', { ...SHEET, id: 'new', category: 'lecture', markers: [] } as any); up = (_, b) => (JSON.stringify(b).includes('EXISTING TOPICS') ? gem('TOPIC | T2: Bode\nPAGES | File 1 | 1-1\nTOPIC | Root locus | new\nPAGES | File 1 | 2-2') : gem(LESSON)); await go()
    expect((await D.get('plan', 'c'))!.topics.map(t => t.id)).toEqual(['t1', 't2', 't3', 't5']); expect(await ids('lesson')).toEqual(['c/t1', 'c/t2', 'c/t3', 'c/t4', 'c/t5'])
  }, 30000)
  it('L1: an answer without topics does not hide the new files', async () => {
    await setup([topic(1)]); up = () => gem(LESSON); await go(); await D.put('file', { ...SHEET, id: 'new', category: 'lecture', markers: [] } as any); up = () => gem('Sorry, no.'); await go(9); expect((await W.progressOf('c')).added).toBe(1); expect((await W.progressOf('c')).failed).toBe(1)
  }, 30000)
})

describe('write this topic again', () => {
  const OLD = { id: 'c/t1', courseId: 'c', sections: [{ kind: 'explanation' as const, text: 'GOOD OLD TEXT' }], cards: [], images: [], extras: true, model: 'm', at: 5 }
  const text = async () => (await D.get('lesson', 'c/t1'))?.sections.map(s => s.text).join()
  const start = async () => { await setup([topic(1)]); await D.put('lesson', OLD) }
  it('keeps the old text until the new one is there', async () => {
    await start(); let seen: any; up = async () => { seen = [await text(), await W.topicState('c', 't1'), (await W.progressOf('c')).topicsDone]; return gem(LESSON) }
    await W.writeAgain('c', 't1'); await until(async () => (await text()) !== 'GOOD OLD TEXT'); await quiet()
    expect(seen).toEqual(['GOOD OLD TEXT', { again: 'wanted', on: true, now: true, cut: false, gaveUp: false, hidden: false }, 0]); expect(await text()).toBe('i,new text'); expect((await W.topicState('c', 't1')).again).toBe(''); expect(asked.length).toBe(1)
  }, 30000)
  it('keeps it if the AI fails, and says so', async () => {
    for (const [i, answer] of [() => gem('nonsense'), () => gem('=== IDEA ===\ni\n=== EXPLANATION ===\nhalf', 'SAFETY'), () => gem('', 'RECITATION'), () => bad(524)].entries()) {
      await start(); asked = []; up = u => (i === 2 && u.includes('openrouter') ? bad(404, 'No endpoints found that support image input') : answer()); await W.writeAgain('c', 't1'); await until(async () => (await W.topicState('c', 't1')).again === 'failed'); await quiet()
      expect(await text()).toBe('GOOD OLD TEXT'); expect(asked.length).toBeLessThanOrEqual(15); expect((await W.progressOf('c')).topicsDone).toBe(1)
      up = () => gem(LESSON); await go(); expect(await text()).toBe('GOOD OLD TEXT')
    }
  }, 60000)
  it('uses the model that was chosen, and the text before can come back', async () => {
    await start(); up = () => gem(LESSON); await W.writeAgain('c', 't1', { by: 'cloud', model: 'gemini:gemini-3.1-flash-lite' }); await until(async () => (await text()) !== 'GOOD OLD TEXT'); await quiet()
    expect(asked.map(a => a.model)).toEqual(['gemini:gemini-3.1-flash-lite'])
    await W.swapText('c', 't1'); expect(await text()).toBe('GOOD OLD TEXT'); await W.swapText('c', 't1'); expect(await text()).toBe('i,new text')
  }, 30000)
  it('says at once that a chosen model does not work, or is not allowed', async () => {
    for (const model of ['gemini:gemini-3.1-flash-lite', 'gemini:very-expensive']) { await start(); asked = []; up = () => bad(503, 'overloaded'); await W.writeAgain('c', 't1', { by: 'cloud', model }); await until(async () => (await W.topicState('c', 't1')).again === 'failed'); await quiet(); expect(await text()).toBe('GOOD OLD TEXT'); expect(asked.length).toBe(1) }
  }, 30000)
  it('a person who changes the mind keeps the text', async () => {
    await start(); up = async () => { await W.keepText('c', 't1'); return gem(LESSON) }; await W.writeAgain('c', 't1'); await until(() => asked.length); await quiet(); expect(await text()).toBe('GOOD OLD TEXT')
  }, 30000)
  it('offers the text that an earlier version hid, and only brings it back when asked', async () => {
    await start(); await D.remove('lesson', 'c/t1'); expect(await text()).toBeUndefined(); expect((await W.topicState('c', 't1')).hidden).toBe(true); expect(await text()).toBeUndefined()
    // Not even the second chance for parts that were given up writes over it.
    await D.setMeta('fails:c', { 'c/t1': 3 }); await D.setMeta('texts:c', 1); await W.repairTexts('c'); await quiet(); expect(asked.length).toBe(0)
    await W.bringBack('c', 't1'); expect(await text()).toBe('GOOD OLD TEXT'); expect(await D.get('lesson', 'c/t1')).toEqual(OLD); expect((await W.topicState('c', 't1')).hidden).toBe(false)
  })
})
it('an answer of an older server is understood', async () => {
  const f = globalThis.fetch; let r: any
  globalThis.fetch = (async () => r) as any
  try {
    r = new Response('  {"error":"busy","retryAt":5}'); await expect(B.backend.ai({}, [])).rejects.toMatchObject({ message: 'busy', status: 502, retryAt: 5 })
    r = new Response('{"error":"busy","retryAt":5}', { status: 503 }); await expect(B.backend.ai({}, [])).rejects.toMatchObject({ message: 'busy', status: 503 })
    r = new Response('{"text":"x","model":"m","cut":false}'); expect(await B.backend.ai({}, [])).toEqual({ text: 'x', model: 'm', cut: false })
  } finally { globalThis.fetch = f }
})

describe('long topics', () => {
  beforeAll(() => { fast = true })
  const LECTURE = { ...SHEET, id: 'l', name: 'Lecture.pdf', category: 'lecture', markers: [] }, long = { sources: [{ fileId: 'l', from: 1, to: 2 }] }
  const PLAN = 'PART | First idea | what it is | #1 | first\nPART | Second idea | why | #2 | second\nPART | Third idea | limits | - | third', WORDS = 'This explains it in detail [S1]. '.repeat(130)
  const REST = '=== IDEA ===\ni\n=== FORMULAS ===\nf\n=== EXAMPLE ===\ne\n=== MISTAKES ===\nm\n=== CARDS ===\nQ: a\nA: b\n=== END ==='
  const step = (a: any) => a.stage ?? (a.only ? 'rest' : 'short'), idle = async () => { await until(async () => !(await W.isOn('c'))); await quiet() }
  const reply = (b: any) => { const t = JSON.stringify(b); return t.includes('You plan one chapter') ? (t.includes('at least 6') ? PLAN + PLAN.replace(/ idea/g, ' case').replace(/^/, '\n') : PLAN) : t.includes('You write one part') ? `=== PART ===\n## 1. First idea\n${WORDS}\n\n# Deeper\n![x](fig:1:10,10,500,500)\n=== END ===` : REST }
  const start = async (more = {}) => { await setup([topic(1, long)], [LECTURE]); await D.update('course', 'c', c => { const { depth: _, ...r } = c!; return { ...r, ...more } }) }
  /** Wikipedia and the others: one article about whatever was asked. */
  const web = async (u: string) => (/arxiv/.test(u) ? new Response('<feed></feed>') : /list=search/.test(u) ? Response.json({ query: { search: /wikipedia/.test(u) ? [{ pageid: 7 }] : [] } }) : Response.json({ query: { pages: [{ title: 'Article', fullurl: 'https://en.wikipedia.org/wiki/Article', extract: 'The first idea is described in this long paragraph of an article, which says what it is and why. '.repeat(3) }] } }))
  const all = (f: (u: string, b: any) => any) => ((u: string, b: any) => (/wiki|arxiv/.test(u) ? web(u) : f(u, b))) as any
  it('is planned, written in parts and finished, with sources and the right figures', async () => {
    await start(); up = all((_, b) => gem(reply(b))); const seen: any[] = [], off = W.onWriter(() => void D.get('lesson', 'c/t1').then(l => l && seen.push(l.sections.length + ':' + !!l.missing)))
    await go(); off()
    expect(asked.map(step)).toEqual(['plan', 'part', 'part', 'part', 'rest']); expect(asked[0].depth).toBe('full')
    const l = (await D.get('lesson', 'c/t1'))!, text = l.sections.find(s => s.kind === 'explanation')!.text
    expect(l.sections.map(s => s.kind)).toEqual(['idea', 'explanation', 'formulas', 'example', 'mistakes']); expect(l).toMatchObject({ depth: 'full', cards: [{ q: 'a', a: 'b' }], web: [{ title: 'Article (Wikipedia)', url: 'https://en.wikipedia.org/wiki/Article' }] }); expect(l.missing).toBeUndefined()
    expect(text.match(/^###? .+$/gm)).toEqual(['### First idea', '### Second idea', '### Third idea']); expect(text).toContain('#### Deeper'); expect(text).toContain('in detail [1].')
    // The second part saw page 2 as its first picture. The third had no page, so its figure points nowhere.
    expect(text.match(/fig:\d+/g)).toEqual(['fig:1', 'fig:2', 'fig:0']); expect(l.images.map(i => i.page)).toEqual([1, 2])
    expect(seen).toContain('1:true'); expect(asked[2].context).toContain('WRITTEN SO FAR'); expect(asked[4].context).toContain('### Third idea'); expect(await D.meta('draft:c/t1')).toBeNull(); expect((await W.progressOf('c')).topicsDone).toBe(1)
  }, 30000)
  it('goes on after a pause without doing anything twice', async () => {
    await start({ web: false }); up = all((_, b) => gem(reply(b))); await go(2); expect((await W.topicState('c', 't1')).steps).toEqual([2, 5]); expect((await W.progressOf('c')).topicsDone).toBe(0)
    stopAt = Infinity; await W.resumeWriting('c'); await idle(); expect(asked.map(step)).toEqual(['plan', 'part', 'part', 'part', 'rest']); expect(asked.some(a => a.web)).toBe(false); expect((await D.get('lesson', 'c/t1'))!.missing).toBeUndefined()
  }, 30000)
  it('writes without the sources if the models refuse with them', async () => {
    await start(); up = all((u, b) => (JSON.stringify(b).includes('SOURCES:') ? (u.includes('openrouter') ? bad(404, 'No endpoints found that support image input') : gem('', 'RECITATION')) : gem(reply(b)))); await go(20)
    expect((await D.get('lesson', 'c/t1'))!.missing).toBeUndefined(); expect(await fails()).toEqual({})
  }, 30000)
  it('replaces a short text only when the long one is complete, and trying again keeps the length', async () => {
    await start(); await D.put('lesson', { id: 'c/t1', courseId: 'c', sections: [{ kind: 'explanation', text: 'SHORT' }], cards: [], images: [], from: 'l:1-2', model: 'm', at: 5 })
    let broken = true; const texts: string[] = []
    up = all(async (_, b) => { texts.push((await D.get('lesson', 'c/t1'))!.sections[0].text); return JSON.stringify(b).includes('You write one part') && broken ? gem('too little') : gem(reply(b)) })
    await W.writeAgain('c', 't1', { by: 'cloud', depth: 'deep', wish: 'more proofs' }); await until(async () => (await W.topicState('c', 't1')).again === 'failed'); await quiet(); broken = false
    await W.writeAgain('c', 't1'); await idle()
    expect(new Set(texts)).toEqual(new Set(['SHORT'])); expect(asked.every(a => a.depth === 'deep' && a.context.includes('more proofs'))).toBe(true); expect(asked.filter(a => a.stage === 'plan')).toHaveLength(1)
    expect(await D.get('lesson', 'c/t1')).toMatchObject({ depth: 'deep' }); await W.swapText('c', 't1'); expect((await D.get('lesson', 'c/t1'))!.sections[0].text).toBe('SHORT')
  }, 30000)
  it('a topic can have its own length, and many can be made longer at once', async () => {
    await setup([topic(1), topic(2)]); up = all((_, b) => (JSON.stringify(b).includes('You write one chapter') && !JSON.stringify(b).includes('ALREADY WRITTEN IN PART') ? gem(LESSON) : gem(reply(b))))
    await W.writeTopic('c', 't1', { depth: 'full', wish: '' }); await idle(); expect(asked.length).toBe(5); await go(); expect(asked.length).toBe(6)
    asked = []; await W.writeAllAgain('c', ['t1', 't2'], { by: 'cloud', depth: 'full' }); await idle(); expect(asked.length).toBe(10); expect((await D.list('lesson', 'c')).map(l => l.depth)).toEqual(['full', 'full'])
  }, 30000)
  it('a model that plans only one part still gives a long topic', async () => {
    await start({ web: false }); up = all((_, b) => (JSON.stringify(b).includes('You plan one chapter') ? gem('PART | Everything | all of it | #1-#2 | x') : gem(reply(b)))); await W.writeTopic('c', 't1', { depth: 'deep' }); await idle()
    expect(asked.map(step)).toEqual(['plan', 'plan', ...Array(6).fill('part'), 'rest']); expect(asked[1].context).toContain('at least 6 parts'); expect((await D.get('lesson', 'c/t1'))!.sections.find(x => x.kind === 'explanation')!.text.match(/^### /gm)).toHaveLength(6)
  }, 30000)
  it('a part that is too short is continued once, and a longer text never gets shorter', async () => {
    await start({ web: false }); const few = 'A short part with few words. '.repeat(20)
    up = all((_, b) => (JSON.stringify(b).includes('You write one part') ? gem(`=== PART ===\n${JSON.stringify(b).includes('It is too short') ? 'Now more of it. ' + few : few}\n=== END ===`) : gem(reply(b)))); await go()
    expect(asked.map(step)).toEqual(['plan', 'part', 'more', 'part', 'more', 'part', 'more', 'rest']); expect(asked[2].context).toContain('TEXT OF THIS PART SO FAR'); expect((await D.get('lesson', 'c/t1'))!.sections[1].text.match(/Now more of it/g)).toHaveLength(3)
    // Three parts of 550 words are fine alone, but not if the text before had 3000.
    await start({ web: false }); await D.put('lesson', { id: 'c/t1', courseId: 'c', sections: [{ kind: 'explanation', text: 'old words here '.repeat(1000) }], cards: [], images: [], from: 'l:1-2', model: 'm', at: 5 }); asked = []; up = all((_, b) => gem(reply(b)))
    await W.writeAgain('c', 't1', { by: 'cloud', depth: 'full' }); await idle(); expect(asked.filter(a => a.stage === 'more').length).toBeGreaterThan(0); expect(wordCount((await D.get('lesson', 'c/t1'))!.sections[1].text)).toBeGreaterThan(3000)
  }, 30000)
  it('plans are read in the forms that small models use, and filled up', () => {
    expect(readParts('PART 1: Terms | what | #1-#2 | a b\n2 | Proof | why | 3, 4 | c\n- **PART 3** | Limits | when it fails', 4).map(p => [p.title, p.pages, p.look])).toEqual([['Terms', [1, 2], 'a b'], ['Proof', [3, 4], 'c'], ['Limits', [], '']])
    const few = enoughParts(readParts('PART | All | x | #1-#8 | a', 8), 6, 8, ['Start', 'Loss', 'Rule', 'Steps', 'Rates', 'Noise', 'Tricks', 'End'], 'en', 'T'); expect(few).toHaveLength(6); expect(few.flatMap(p => p.pages)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]); expect(new Set(few.map(p => p.title)).size).toBe(6)
    expect(enoughParts([], 6, 0, [], 'de', 'T')).toHaveLength(6)
  })
  it('blocks keep their title and formulas when they are read, translated or used for practice', async () => {
    const { mapText } = await import('../src/lib/translate')
    const t = 'Before.\n\n```proof\nTITLE: Why it holds\nFirst step.\n\n$$\na=b\n$$\n\nLast step.\n```\n\nAfter.\n\n```plot\n{"x":1}\n```'
    expect(readBox('**TITLE:** A\nb')).toEqual({ title: 'A', text: 'b' }); expect(readBox('only text')).toEqual({ title: '', text: 'only text' })
    expect(mapText(t, x => x.toUpperCase())).toContain('```proof\nTITLE: WHY IT HOLDS\nFIRST STEP.\n\n$$\na=b\n$$\n\nLAST STEP.\n```'); expect(onlyWords(t)).toBe('Before.\n\n**Why it holds**\n\nFirst step.\n\n$$\na=b\n$$\n\nLast step.\n\nAfter.\n\n'); expect(cleanVisuals(t)).toContain('```proof')
  })
  it('no page of a lecture gets lost', () => {
    expect(readParts('PART | A | x | #1-#3 | a\n**PART** | B | y | #6-7, #99 | b\nSKIP | #4', 9).map(p => p.pages)).toEqual([[1, 2, 3, 5], [6, 7, 8, 9]]); expect(readParts('no', 3)).toEqual([])
    expect(partText('x', 'T')).toBeNull(); expect(partText(`=== PART ===\n${'word '.repeat(80)}\n\`\`\`py\n# note\n\`\`\`\n## Sub\n$$a`, 'T')).toMatch(/^### T\n\n[\s\S]*\n# note\n[\s\S]*#### Sub$/)
  })
  it('only public websites are passed on, also after a redirect', async () => {
    for (const u of ['http://127.0.0.1/', 'http://10.0.0.1/', 'http://[::1]/', 'http://localhost/', 'https://akademiq.app/api/admin', 'https://x.akademiq.app/', 'http://a.internal/', 'https://a.de:8080/', 'https://u:p@a.de/', 'file:///etc/passwd', 'ftp://a.de/', 'https://2130706433/', 'x']) expect(publicUrl(u)).toBeNull()
    const get = (url: string, token = FRIEND) => call('page', token, { method: 'POST', body: JSON.stringify({ url }) })
    up = u => (u.includes('/bad') ? new Response(null, { status: 302, headers: { Location: 'http://127.0.0.1/' } }) : u.includes('/go') ? new Response(null, { status: 302, headers: { Location: '/page' } }) : u.includes('/zip') ? new Response('x', { headers: { 'Content-Type': 'application/zip' } }) : new Response('<p>hi</p>', { headers: { 'Content-Type': 'text/html' } }))
    const r = await get('https://notes.example.org/go'); expect([r.status, r.headers.get('Content-Type'), r.headers.get('Content-Disposition'), await r.text()]).toEqual([200, 'application/octet-stream', 'attachment', '<p>hi</p>'])
    expect((await get('https://notes.example.org/bad')).status).toBe(400); expect((await get('https://notes.example.org/zip')).status).toBe(502); expect((await get('https://notes.example.org/', 'no')).status).toBe(401)
  })
})

describe('choosing what is written', () => {
  const TYPED = [1, 2, 3].map(i => `=== PROBLEM ${700 + i} ===\n${['Calculate the gradient descent update for the quadratic function with learning rate', 'Determine eigenvalues eigenvectors symmetric matrix using characteristic polynomial decomposition', 'Compute entropy mutual information between discrete random variables given table'][i - 1]}`).join('\n') + '\n=== END ==='
  const answer = (_: string, b: any) => gem(JSON.stringify(b).includes('Title: Sheet') || JSON.stringify(b).includes('Title: Exam') ? TYPED : LESSON)
  const idle = async () => { await until(async () => !(await W.isOn('c'))); await quiet() }
  const EXAM = { ...SHEET, id: 'e', name: 'Exam.pdf', category: 'exam' }
  beforeAll(() => { fast = true })
  beforeEach(() => { up = answer as any })
  it('only the exercises: no topic, no exam, and no plan is asked for', async () => {
    await quiet(); D.openAccount('w' + ++db); await D.put('course', { id: 'c', title: 'Course', lang: 'en', depth: 'short', at: 1 } as any); await D.put('file', SHEET as any, EXAM as any)
    await W.writeParts('c', { exercises: true }); await idle()
    expect(asked.map(a => [a.mode, a.title])).toEqual([['typeset', 'Sheet']]); expect(await ids('typeset')).toEqual(['f/1', 'f/2', 'f/3']); expect(await D.get('plan', 'c')).toBeUndefined(); expect(await W.scopeOf('c')).toBeNull()
  })
  it('only the learning content, or one topic', async () => {
    await setup([topic(1), topic(2), topic(3)], [SHEET]); await W.writeTopic('c', 't2'); await idle(); expect(await ids('lesson')).toEqual(['c/t2'])
    await W.writeParts('c', { topics: true }); await idle(); expect(await ids('lesson')).toEqual(['c/t1', 'c/t2', 'c/t3']); expect(await ids('typeset')).toEqual([])
    const p = await W.partsOf('c'); expect([p.list.topics.map(t => t.done), p.list.exercises[0].done, p.list.exercises[0].total, p.list.exercises[0].requests]).toEqual([[1, 1, 1], 0, 3, 1])
  })
  it('writing one topic again leaves the rest alone', async () => {
    await setup([topic(1), topic(2)]); await D.put('lesson', { id: 'c/t1', courseId: 'c', sections: [{ kind: 'idea', text: 'old' }], cards: [], images: [], model: '', at: 1 })
    await W.writeAgain('c', 't1'); await idle(); expect(await ids('lesson')).toEqual(['c/t1']); expect((await D.get('lesson', 'c/t1'))!.sections[0].text).toBe('i')
  })
  it('a choice survives a pause, and going on does not write more', async () => {
    await setup([topic(1), topic(2), topic(3), topic(4)]); stopAt = 1; await W.writeParts('c', { topics: ['t2', 't3'] }); await idle(); stopAt = Infinity
    // The request that was already on its way is saved.
    expect(await ids('lesson')).toEqual(['c/t2']); expect(await W.scopeOf('c')).toEqual({ topics: ['t2', 't3'] })
    await W.resumeWriting('c'); await idle(); expect(await ids('lesson')).toEqual(['c/t2', 'c/t3'])
  })
  it('what is asked for while it writes comes next', async () => {
    await setup([topic(1), topic(2), topic(3), topic(4)]); let once = false
    up = (async (u: string, b: any) => { if (!once) { once = true; await W.writeTopic('c', 't4') } return answer(u, b) }) as any
    await W.startWriting('c'); await idle(); expect(asked.map(a => a.title)).toEqual(['Topic 1', 'Topic 4', 'Topic 2', 'Topic 3'])
  })
  it('pause and continue end a long wait at once, also at a bad moment', async () => {
    await setup([topic(1)]); fast = false; let n = 0
    try {
      up = (() => { n++; return bad(500) }) as any
      await W.startWriting('c'); await until(() => W.writerState().until > 0)
      const told: number[] = [], off = W.onWriter(() => told.push(1)); await W.stopWriting('c'); expect(told.length).toBeGreaterThan(0); off(); await quiet(); expect(W.writerState().courseId).toBeNull()
      // Continue arrives while the failing request is still running: the wait that would follow is skipped.
      up = (async () => { if (n < 99) { n = 99; await W.stopWriting('c'); await W.resumeWriting('c'); return bad(500) } return gem(LESSON) }) as any
      await env.DB.exec('DELETE FROM ai_rest'); n = 0
      await W.startWriting('c'); await until(() => n === 99); await until(async () => W.writerState().until > 0 || (await ids('lesson')).length); await env.DB.exec('DELETE FROM ai_rest'); await W.resumeWriting('c'); await idle()
      expect(await ids('lesson')).toEqual(['c/t1'])
    } finally { fast = true }
  }, 30000)
})
describe('a connection that is dead', () => {
  const body = (f: (c: ReadableStreamDefaultController<Uint8Array>) => void) => new Response(new ReadableStream({ start: f })), enc = new TextEncoder()
  it('is given up after the signs of life stop', async () => {
    const l = B.watched(5), t = l.read(body(c => { for (let i = 0; i < 3; i++) ST(() => c.enqueue(enc.encode(' ')), i * 5) }))
    await expect(t).rejects.toThrow(TypeError); l.end()
  })
  it('a slow answer without signs of life is still waited for', async () => {
    const l = B.watched(2); expect(await l.read(body(c => { ST(() => { c.enqueue(enc.encode('{"ä":1}')); c.close() }, 120) }))).toBe('{"ä":1}'); l.end()
  })
})

describe('what the keys have left', () => {
  const key = () => new Response(JSON.stringify({ data: { free_model_daily_requests: { used: 7, limit: 50, remaining: 43 } } }))
  it('openrouter says exactly what is left, and gemini is counted here', async () => {
    up = (u: any) => (String(u).includes('/api/v1/key') ? key() : gem('hello'))
    await post('ai', ask(chat, 0), FRIEND)
    const panel = await (await call('admin', OWNER)).json() as any
    expect(panel.providers.openrouter).toEqual({ used: 7, limit: 50, remaining: 43 })
    const g = panel.providers.gemini.find((m: any) => m.model.startsWith('gemini:'))
    expect(g.used).toBeGreaterThan(0)
  })
  it('everyone hears what is left with their own limits', async () => {
    up = (u: any) => (String(u).includes('/api/v1/key') ? key() : gem('hello'))
    await post('ai', ask(chat, 0), FRIEND)
    const r = await (await call('limits', FRIEND)).json() as any
    expect(r.providers.openrouter).toEqual({ used: 7, limit: 50, remaining: 43 })
    expect(r.providers.gemini.some((g: any) => g.model.startsWith('gemini:') && g.used > 0)).toBe(true)
    await post('admin/settings', { check: LIST, write: LIST, checksPerDay: 10, writesPerDay: 250, storageMb: 200, courses: 2, gemini: { [LIST[0]]: 1400 } }, OWNER)
    const withCap = await (await call('limits', FRIEND)).json() as any
    expect(withCap.providers.gemini.find((g: any) => g.model === LIST[0])).toMatchObject({ cap: 1400 })
  })
  it('the cap that a daily refusal names is learned by itself, and it is exact', async () => {
    const day = '{"error":{"code":429,"message":"quota exceeded","details":[{"@type":"type.googleapis.com/google.rpc.QuotaFailure","violations":[{"quotaMetric":"generate_content_free_tier_requests","quotaId":"GenerateRequestsPerDayPerProjectPerModel","quotaValue":1400}]},{"@type":"type.googleapis.com/google.rpc.RetryInfo","retryDelay":"25s"}]}}'
    up = (u: any) => (String(u).includes('/api/v1/key') ? key() : bad(429, day))
    await post('ai', ask(chat, 0), FRIEND)
    const r = await (await call('limits', FRIEND)).json() as any
    const g = r.providers.gemini.filter((x: any) => x.model.startsWith('gemini:'))
    expect(g.length).toBeGreaterThan(0); expect(g.every((x: any) => x.cap === 1400 && x.exact)).toBe(true)
  })
  it('the caps of gemini are kept with the settings, and wrong ones are refused', async () => {
    up = () => key()
    await post('admin/settings', { check: LIST, write: LIST, checksPerDay: 10, writesPerDay: 250, storageMb: 200, courses: 2, gemini: { [LIST[0]]: 1400, 'nonsense': 3 } }, OWNER)
    expect((await (await call('admin', OWNER)).json() as any).settings.gemini).toBeUndefined()
    const r = await post('admin/settings', { check: LIST, write: LIST, checksPerDay: 10, writesPerDay: 250, storageMb: 200, courses: 2, gemini: { [LIST[0]]: 1400 } }, OWNER)
    expect(r.body.settings.gemini).toEqual({ [LIST[0]]: 1400 })
  })
})

it('courses cannot be shared, and links from before lead nowhere', async () => {
  expect((await call('share', FRIEND, { method: 'POST', body: '{"rows":[{"kind":"course"}]}' })).status).toBe(404)
  await env.FILES.put(`share/${'a'.repeat(32)}`, '{}')
  expect((await call(`share/${'a'.repeat(32)}`, '')).status).toBe(401); expect((await call(`share/${'a'.repeat(32)}`, FRIEND)).status).toBe(404)
})

describe('marks on the writing', () => {
  const LINED = "STUDENT'S WORK (check this), lines 1 to 4"
  it('survive only whole, on pages that were sent and lines that were stamped', async () => {
    up = () => gem(JSON.stringify({ score: 3, summary: 'ok', marks: [{ image: 1, line: 2, kind: 'wrong', note: 'Sign error: should be -2x' }, { image: 1, line: '4', kind: 'good', note: ' Nice   step ' }, { image: 2, line: 1, note: 'no page' }, { image: 0, line: 1, note: 'no image' }, { image: 1, line: 5, note: 'no line' }, { image: 1, line: 0, note: 'no line' }, { image: 1, line: 1.5, note: 'no line' }, { image: 1, box: '100,200,150,320', note: 'a guess' }, { image: 1, line: 1, note: '' }, { image: 1, line: 2, kind: 'wrong', note: 'Sign error: should be -2x' }] }))
    expect((await post('ai', ask({ labels: [LINED] }), FRIEND)).body.marks).toEqual([
      { image: 0, line: 2, note: 'Sign error: should be -2x', kind: 'wrong' },
      { image: 0, line: 4, note: 'Nice step', kind: 'good' },
    ])
  })
  it('a page without stamped numbers, as an older app sends it, gets none', async () => {
    up = () => gem('{"score": 3, "summary": "ok", "marks": [{"image": 1, "line": 1, "note": "x"}]}')
    expect((await post('ai', ask(), FRIEND)).body.marks).toEqual([])
  })
  it('a check without places carries none', async () => {
    up = () => gem('{"score": 4, "summary": "ok"}')
    expect((await post('ai', ask(), FRIEND)).body.marks).toEqual([])
  })
  it('the image number of the label counts, also where it could be the number of a page', async () => {
    const body = [JSON.stringify({ v: 3, mode: 'check', lang: 'en', title: 't', labels: ['PROBLEM STATEMENT', LINED, LINED] }), 'AAAA', 'AAAA', 'AAAA'].join('\n')
    up = () => gem(JSON.stringify({ score: 3, summary: 'ok', marks: [2, 3, 1].map(image => ({ image, line: 1, note: `n${image}` })) }))
    expect((await post('ai', body, FRIEND)).body.marks.map((m: any) => [m.note, m.image])).toEqual([['n2', 0], ['n3', 1], ['n1', 0]])
  })
})

describe('simpler wording', () => {
  const used = async () => (await q('SELECT used FROM ai_usage WHERE user_id = ?', 'friend'))[0]?.used ?? 0
  it('rewrites a passage, and it counts as a check, not as writing', async () => {
    up = () => gem('Easier words.')
    const r = (await post('ai', { mode: 'simplify', lang: 'en', title: 'Chapter 1', labels: [], context: 'PASSAGE: hard words' }, FRIEND)).body
    expect(r.text).toBe('Easier words.'); expect(await used()).toBe(1); expect(r.model).toBeTruthy()
  })
  it('writes a passage anew, and only with a passage and a wish that is not empty', async () => {
    up = () => gem('$\\frac{a}{b}$')
    const passage = { v: 3, mode: 'rework', fix: 'latex', lang: 'en', title: 'Chapter 1', labels: [], context: 'PASSAGE:\n$\\frac{a}{b$' }
    const r = (await post('ai', passage, FRIEND)).body
    expect(r.text).toBe('$\\frac{a}{b}$'); expect(await used()).toBe(1)
    expect((await post('ai', { ...passage, context: '' }, FRIEND)).body.error).toBe('request')
    expect((await post('ai', { ...passage, fix: 'own', question: ' ' }, FRIEND)).body.error).toBe('request')
    expect(await used()).toBe(1)
  })
  it('an unknown mode is still refused', async () => {
    expect((await post('ai', { mode: 'simpler', lang: 'en', title: 't', labels: [] }, FRIEND)).body.error).toBe('request')
  })
})
