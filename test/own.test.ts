import { createHash } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import { readdirSync, readFileSync } from 'node:fs'
import { getPlatformProxy } from 'wrangler'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'

/* Own keys and Ollama: the real worker and app code. Only the providers are stand-ins, and Ollama is a small server that answers like it. */
const mem = new Map<string, string>(), g = globalThis as any
g.localStorage = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k) }
const sha = (s: string) => createHash('sha256').update(s).digest('hex'), KEY = 'sk-secret-1234567890', TOKEN = sha('tok')
let px: any, env: any, worker: any, own: typeof import('../src/lib/own'), backend: typeof import('../src/lib/backend').backend, ollama: typeof import('../src/lib/ollama'), sent: { url: string; headers: Record<string, string>; body: any }[] = [], up: (url: string, body: any) => Response, heard: any[] = [], says: (b: any) => { status?: number; lines: object[] }, home: Server, port = 0
const real = globalThis.fetch, waits: Promise<unknown>[] = []
beforeAll(async () => {
  mem.set('akademiq-token', TOKEN); mem.set('akademiq-user', '{"id":"u"}')
  px = await getPlatformProxy<any>({ persist: false, remoteBindings: false }); env = { DB: px.env.DB, GEMINI_API_KEY: 'server-key' }
  for (const f of readdirSync('migrations').sort()) for (const s of readFileSync('migrations/' + f, 'utf8').replace(/--.*$/gm, '').split(';')) if (s.trim()) await env.DB.prepare(s).run()
  await env.DB.prepare("INSERT INTO users (id,email,salt,verifier,recovery,owner,created) VALUES ('u','u@x.de','s','v','r',0,1)").run(); await env.DB.prepare('INSERT INTO sessions VALUES (?,?,?)').bind(sha(TOKEN), 'u', Date.now()).run()
  worker = (await import('../worker/index')).default; own = await import('../src/lib/own'); backend = (await import('../src/lib/backend')).backend; ollama = await import('../src/lib/ollama')
  home = createServer((q, r) => { let t = ''; q.on('data', d => { t += d }).on('end', () => { const b = t ? JSON.parse(t) : null; if (q.url === '/api/tags') return r.end('{"models":[{"name":"gemma3:4b"},{"name":"llama3.2"},{"name":"embed"}]}'); if (q.url === '/api/show') return r.end(JSON.stringify({ capabilities: b.model === 'embed' ? ['embedding'] : b.model.startsWith('gemma') ? ['completion', 'vision'] : ['completion'] })); heard.push(b); const s = says(b); r.statusCode = s.status ?? 200; for (const l of s.lines) r.write(JSON.stringify(l) + '\n'); r.end() }) })
  await new Promise<void>(f => home.listen(0, '127.0.0.1', f)); port = (home.address() as any).port
  g.fetch = async (u: any, i: any = {}) => {
    const url = String(u)
    if (url.startsWith('/api/')) return worker.fetch(new Request('http://localhost' + url, i), env, { waitUntil: (p: any) => waits.push(p), passThroughOnException() {} })
    if (url.startsWith(`http://127.0.0.1:${port}`) || url.startsWith('http://127.0.0.1:1/')) return real(u, i)
    sent.push({ url, headers: i.headers ?? {}, body: i.body ? JSON.parse(await new Response(i.body).text()) : null }); return up(url, sent.at(-1)!.body)
  }
}, 60000)
afterAll(async () => { home.close(); g.fetch = real; await px.dispose() })
beforeEach(async () => { sent = []; heard = []; own.forgetOwn(); await env.DB.exec('DELETE FROM ai_usage'); await env.DB.exec('DELETE FROM ai_log'); await env.DB.exec('DELETE FROM ai_rest') })
const lesson = { mode: 'lesson', lang: 'en', title: 'Kernels', labels: ['page 1'], context: 'About kernels' }, check = { mode: 'check', lang: 'en', title: 'P', labels: ["STUDENT'S WORK"] }
const use = (id: string, more = {}) => own.setOwn(o => ({ ...o, keys: { [id.split(':')[0]]: { key: KEY, models: [{ id, name: 'M' }] } }, use: { writes: id, checks: id }, ...more }))
const chat = (text: string, why = 'stop') => Response.json({ choices: [{ finish_reason: why, message: { content: text } }] })

describe('own keys', () => {
  it('each provider gets its own form, with the picture and the key', async () => {
    const SAID = '=== PART ===\nhello'
    up = u => (u.includes('anthropic') ? Response.json({ model: 'c', stop_reason: 'end_turn', content: [{ type: 'thinking' }, { type: 'text', text: SAID }] }) : u.includes('google') ? Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: SAID }] } }] }) : chat(SAID))
    for (const [id, host, head] of [['openai:gpt-9', 'api.openai.com', 'Authorization'], ['openrouter:x/y:free', 'openrouter.ai', 'Authorization'], ['anthropic:claude-x', 'api.anthropic.com', 'x-api-key'], ['gemini:gemini-9', 'generativelanguage.googleapis.com', 'x-goog-api-key']]) {
      use(id); sent = []; expect((await backend.ai(lesson, ['QUJD'])).text).toBe(SAID)
      expect(sent).toHaveLength(1); expect(new URL(sent[0].url).host).toBe(host); expect(sent[0].headers[head]).toContain(KEY); expect(JSON.stringify(sent[0].body)).toContain('QUJD'); expect(JSON.stringify(sent[0].body)).not.toContain(KEY)
    }
  })
  it('is not counted, saved or logged, and the server key is never used', async () => {
    use('openai:gpt-9'); up = () => new Response(JSON.stringify({ error: { message: `Incorrect API key provided: ${KEY}` } }), { status: 401 })
    await expect(backend.ai(lesson, ['QUJD'])).rejects.toMatchObject({ message: 'ownkey' }); await Promise.all(waits)
    for (const t of ['ai_usage', 'ai_log', 'ai_rest', 'settings', 'oops', 'records']) expect(JSON.stringify((await env.DB.prepare('SELECT * FROM ' + t).all()).results)).toBe('[]')
    expect(JSON.stringify(sent)).not.toContain('server-key')
  })
  it('says what is wrong', async () => {
    use('openai:gpt-9')
    for (const [status, message, error] of [[429, 'insufficient_quota: check your plan and billing', 'owncredit'], [429, 'slow down', 'busy'], [404, 'no such model', 'model'], [500, 'x', 'busy'], [400, 'bad picture', 'refused']] as const) { up = () => new Response(JSON.stringify({ error: { message } }), { status }); await expect(backend.ai(lesson, ['QUJD'])).rejects.toMatchObject({ message: error }) }
  })
  it('only does what it was chosen for, one task can pick another, and videos stay with Gemini', async () => {
    use('openai:gpt-9'); expect(own.ownFor('chat')).toBe('openai:gpt-9'); expect(own.ownFor('watch')).toBeUndefined(); expect(own.ownFor('lesson', 'gemini:free')).toBeUndefined(); expect(own.ownFor('lesson', 'own:ollama:x')).toBe('ollama:x')
    own.setOwn(o => ({ ...o, use: { checks: 'openai:gpt-9' } })); up = () => Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'free' }] } }] }); expect((await backend.ai(lesson, ['QUJD'])).text).toBe('free'); expect(sent[0].headers['x-goog-api-key']).toBe('server-key')
    own.setOwn(o => ({ ...o, keys: {} })); expect(own.own().use).toEqual({}); own.forgetOwn(); expect(mem.has('akademiq-own:u')).toBe(false)
  })
  it('a check comes back like from the server, and the list of models tests the key', async () => {
    use('openai:gpt-9'); up = () => chat('Here: {"score": 7, "summary": "$\\frac{1}{2}$", "good": ["a"], "wrong": []}'); expect(await backend.ai(check, ['QUJD'])).toMatchObject({ score: 5, summary: '$\\frac{1}{2}$', good: ['a'] })
    up = () => Response.json({ data: [{ id: 'gpt-9' }, { id: 'gpt-10' }, { id: 'gpt-9-audio' }, { id: 'text-embedding-3' }] }); expect(await backend.ownModels('openai', KEY)).toEqual([{ id: 'openai:gpt-10', name: 'gpt-10' }, { id: 'openai:gpt-9', name: 'gpt-9' }])
    up = () => new Response('no', { status: 401 }); await expect(backend.ownModels('anthropic', KEY)).rejects.toMatchObject({ message: 'ownkey' }); await expect(backend.ownModels('evil', KEY)).rejects.toMatchObject({ message: 'ownkey' })
  })
})
describe('Ollama', () => {
  const connect = async () => { const url = `http://127.0.0.1:${port}`, models = await ollama.ollamaModels(url); own.setOwn(o => ({ ...o, ollama: { url, ctx: 8192, models }, use: { writes: 'ollama:gemma3:4b', checks: 'ollama:gemma3:4b' } })); return models }
  it('lists what can write, and what can see', async () => { expect(await connect()).toEqual([{ id: 'ollama:gemma3:4b', name: 'gemma3:4b', sees: true }, { id: 'ollama:llama3.2', name: 'llama3.2', sees: false }]) })
  it('is asked directly, with pictures, and its answer is put together', async () => {
    await connect(); says = () => ({ lines: [{ message: { content: '<think>hm</think>He' } }, { message: { content: 'llo' } }, { done: true, done_reason: 'stop' }] })
    expect(await backend.ai(lesson, ['QUJD'])).toEqual({ text: 'Hello', model: 'gemma3:4b (Ollama)', cut: false }); expect(sent).toEqual([]); expect(heard[0]).toMatchObject({ model: 'gemma3:4b', messages: [{ images: ['QUJD'] }] }); expect(heard[0].messages[0].content).toContain('About kernels')
    says = () => ({ lines: [{ message: { content: '{"score": 4, "summary": "ok"}' }, done: true, done_reason: 'stop' }] }); expect(await backend.ai(check, ['QUJD'])).toMatchObject({ score: 4 }); expect(heard[1].format).toBe('json')
    says = () => ({ lines: [{ message: { content: 'half' } }, { done: true, done_reason: 'length' }] }); expect(await backend.ai(lesson, [])).toMatchObject({ cut: true })
  })
  it('never cuts off the task itself when there is too much', () => {
    const f = ollama.fit({ ...lesson, context: 'word '.repeat(60_000), labels: Array(20).fill('page') } as any, Array(20).fill('x'), true, 8192); expect(f.text).toContain('You write one chapter'); expect(f.text).toContain('=== END ==='); expect(f.images.length).toBeLessThan(4); expect(f.ctx).toBeLessThanOrEqual(8192)
    expect(ollama.fit(lesson as any, ['x'], false, 8192).images).toEqual([]); expect(() => ollama.fit(check as any, ['x'], false, 8192)).toThrow('novision')
  })
  it('says when it is off or the model is gone', async () => {
    await connect(); says = () => ({ status: 404, lines: [{ error: 'not found' }] }); await expect(backend.ai(lesson, [])).rejects.toMatchObject({ message: 'model' })
    own.setOwn(o => ({ ...o, ollama: { ...o.ollama!, url: 'http://127.0.0.1:1' } })); await expect(backend.ai(lesson, [])).rejects.toMatchObject({ message: 'ollama' })
    expect(['localhost:11434', 'http://127.0.0.1:1/x', 'https://pc.tail1.ts.net', 'http://192.168.1.5:11434', 'https://evil.com', 'http://pc.ts.net'].map(ollama.ollamaUrl)).toEqual(['http://localhost:11434', 'http://127.0.0.1:1', 'https://pc.tail1.ts.net', null, null, null])
  })
})
