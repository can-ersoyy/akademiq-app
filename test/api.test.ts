// Runs against `npm run server` with a fresh local database.
import { beforeAll, describe, expect, it } from 'vitest'
import { execFileSync } from 'node:child_process'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
const API = 'http://localhost:8787/api/'
const sha = (s: string) => createHash('sha256').update(s).digest('hex')
const sql = (q: string) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'akademiq', '--local', '--command', q], { stdio: 'pipe', env: { ...process.env, CI: '1' } })
const call = async (path: string, token = '', init: RequestInit = {}) => { const r = await fetch(API + path, { ...init, headers: { ...(token ? { Authorization: `Bearer ${token}` } : {}), ...init.headers } }); return { status: r.status, body: await r.clone().json().catch(() => null) as any, res: r } }
const post = (path: string, body: unknown, token = '') => call(path, token, { method: 'POST', body: typeof body === 'string' ? body : JSON.stringify(body) })
const key = () => randomBytes(32).toString('hex')
async function join(owner = 0) {
  const code = 'TEST' + randomUUID().replace(/-/g, '').toUpperCase(), k = key(), email = `u${randomUUID().slice(0, 8)}@example.com`
  sql(`INSERT INTO invites VALUES ('${sha(code)}', ${Date.now()}, ${owner}); DELETE FROM attempts;`)
  const r = await post('signup', { email, key: k, invite: code })
  return { email, k, code, token: r.body.token as string, recovery: r.body.recovery as string, status: r.status, id: r.body.user?.id as string }
}
describe('server', () => {
  let a: Awaited<ReturnType<typeof join>>, b: typeof a
  beforeAll(async () => { a = await join(1); b = await join() }, 60000)
  it('creates accounts only with an unused invite', async () => {
    expect(a.status).toBe(200)
    expect((await post('signup', { email: 'x@example.com', key: key(), invite: 'NOPE' })).status).toBe(403)
    expect((await post('signup', { email: 'x@example.com', key: key(), invite: a.code })).status).toBe(403)
  })
  it('lets only the owner invite', async () => { expect((await post('invites', {}, a.token)).status).toBe(200); expect((await post('invites', {}, b.token)).status).toBe(403) })
  it('refuses requests without a session', async () => { for (const p of ['records', 'me', `files/${'a'.repeat(64)}/0`]) expect((await call(p)).status).toBe(401); expect((await post('ai', '{}')).status).toBe(401) })
  it('checks passwords', async () => { expect((await post('login', { email: a.email, key: a.k })).status).toBe(200); expect((await post('login', { email: a.email, key: key() })).body.error).toBe('wrong'); expect((await post('login', { email: 'nobody@example.com', key: key() })).body.error).toBe('wrong') })
  it('saves, returns and refuses outdated records', async () => {
    const one = await post('records', [{ kind: 'course', id: 'c1', base: 0, data: { title: 'Ü "1"' } }, { kind: 'ink', id: 'w:1', base: 0, data: { strokes: [1] } }], a.token)
    expect(one.body.filter((r: any) => r.conflict)).toEqual([])
    const rev = one.body.find((r: any) => r.id === 'c1').rev
    const got = (await call('records?since=0', a.token)).body
    expect(got.map((r: any) => r.data)).toContainEqual({ title: 'Ü "1"' })
    const ok = await post('records', [{ kind: 'course', id: 'c1', base: rev, data: { title: '2' } }], a.token)
    expect(ok.body[0].rev).toBeGreaterThan(rev)
    const old = await post('records', [{ kind: 'course', id: 'c1', base: rev, data: { title: '3' } }, { kind: 'course', id: 'c2', base: 0, data: {} }], a.token)
    expect(old.body.find((r: any) => r.id === 'c1')).toMatchObject({ conflict: true, data: { title: '2' } })
    expect(old.body.find((r: any) => r.id === 'c2').conflict).toBeUndefined()
    const revs = (await call('records?since=0', a.token)).body.map((r: any) => r.rev)
    expect(new Set(revs).size).toBe(revs.length)
  })
  it('keeps accounts apart', async () => {
    expect((await call('records?since=0', b.token)).body).toEqual([])
    const h = sha('x'), data = randomBytes(300000)
    expect((await call(`files/${h}/0`, a.token, { method: 'PUT', body: data })).status).toBe(200)
    expect(Buffer.from(await (await call(`files/${h}/0`, a.token)).res.arrayBuffer()).equals(data)).toBe(true)
    expect((await call(`files/${h}/0`, b.token)).status).toBe(404)
    expect((await call(`files/${h}/0`, b.token, { method: 'DELETE' })).status).not.toBe(500)
    await call(`files/${h}`, b.token, { method: 'DELETE' })
    expect((await call(`files/${h}/0`, a.token)).status).toBe(200)
  })
  it('stops before the free storage is full', async () => {
    sql(`INSERT INTO files VALUES ('${a.id}', '${sha('big')}', 0, ${3 * 1024 ** 3 - 400000})`)
    expect((await call(`files/${sha('y')}/0`, a.token, { method: 'PUT', body: randomBytes(300000) })).body.error).toBe('full')
    sql(`DELETE FROM files WHERE sha = '${sha('big')}'`)
  }, 30000)
  it('resets a password with the recovery code, once, and ends old sessions', async () => {
    const k = key()
    const r = await post('recover', { email: b.email, recovery: b.recovery.toLowerCase(), key: k })
    expect(r.status).toBe(200)
    expect((await call('me', b.token)).status).toBe(401)
    expect((await post('recover', { email: b.email, recovery: b.recovery, key: k })).status).toBe(401)
    b.token = r.body.token
  })
  it('slows down guessing', async () => { let last = 0; for (let i = 0; i < 14; i++) last = (await post('login', { email: b.email, key: key() })).status; expect(last).toBe(429); sql('DELETE FROM attempts') }, 30000)
  it('says when the AI has no key', async () => { expect((await post('ai', JSON.stringify({ mode: 'check', lang: 'en', title: 't', points: null, problem: 1, solution: 0, work: 1 }) + '\nAAAA\nBBBB', a.token)).body.error).toBe('nokey') })
  it('opens the admin panel only for the owner', async () => {
    expect((await call('admin', b.token)).status).toBe(403)
    const d = (await call('admin', a.token)).body
    expect(d.users.find((u: any) => u.id === a.id).courses).toBeGreaterThan(0)
    expect(JSON.stringify(d)).not.toContain(a.k)
    expect((await post('admin/settings', { ...d.settings, checksPerDay: -1 }, a.token)).status).toBe(400)
    expect((await post('admin/settings', { ...d.settings, check: ['http://evil'] }, a.token)).status).toBe(400)
    expect((await post('admin/settings', d.settings, a.token)).status).toBe(200)
  })
  it('pauses an account', async () => {
    const c = await join()
    await post('admin/user', { id: c.id, blocked: 1, checks_limit: 5, writes_limit: null, storage_mb: null }, a.token)
    expect((await call('records?since=0', c.token)).body.error).toBe('blocked')
    expect((await post('admin/user', { id: a.id, blocked: 1 }, a.token)).status).toBe(400)
  }, 30000)
  it('deletes an account with everything in it', async () => {
    const c = await join()
    await post('records', [{ kind: 'course', id: 'c', base: 0, data: {} }], c.token)
    expect((await call('account', c.token, { method: 'DELETE', body: JSON.stringify({ key: c.k }) })).status).toBe(200)
    expect((await call('me', c.token)).status).toBe(401)
  }, 30000)
})
