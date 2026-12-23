import { HttpError, json, readText } from './http'

/*
 * Passwords never reach the server. The device stretches them (PBKDF2, 600,000 rounds) and sends the
 * 256-bit result; the server stores only a salted hash of that. Sessions and codes are stored hashed.
 */
export interface User { id: string; email: string; owner: boolean; session: string }

const DAY = 86_400_000
const hexOf = (b: ArrayBuffer | Uint8Array) => [...new Uint8Array(b instanceof Uint8Array ? b.slice().buffer : b)].map(x => x.toString(16).padStart(2, '0')).join('')
const sha = async (s: string) => hexOf(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)))
const random = (n: number) => hexOf(crypto.getRandomValues(new Uint8Array(n)))
const same = (a: string, b: string) => { const e = new TextEncoder(), x = e.encode(a), y = e.encode(b); return x.byteLength === y.byteLength && crypto.subtle.timingSafeEqual(x, y) }

/** A code people can write down: 25 characters without look-alikes. */
function code(): string {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
  let out = ''
  while (out.length < 25) for (const b of crypto.getRandomValues(new Uint8Array(32))) if (b < 248 && out.length < 25) out += abc[b % 31]
  return out.match(/.{5}/g)!.join('-')
}
const plain = (c: string) => c.toUpperCase().replace(/[^A-Z0-9]/g, '')

async function limit(env: Env, keys: string[], max: number) {
  const now = Date.now(), since = now - 15 * 60_000
  // Counted and noted in one statement, so that requests sent at the same moment cannot all pass. One key that is full refuses them all.
  const [, noted] = await env.DB.batch([
    env.DB.prepare('DELETE FROM attempts WHERE at < ?').bind(since),
    env.DB.prepare(`INSERT INTO attempts (key, at) SELECT k.value, ?2 FROM json_each(?1) k
      WHERE NOT EXISTS (SELECT 1 FROM json_each(?1) j WHERE (SELECT count(*) FROM attempts WHERE key = j.value AND at >= ?3) >= ?4)`).bind(JSON.stringify(keys), now, since, max),
  ])
  if (!noted.meta.changes) throw new HttpError(429, 'slow')
}

async function session(env: Env, id: string, email: string, owner: boolean, extra: object = {}) {
  const token = random(32)
  await env.DB.prepare('INSERT INTO sessions (token, user_id, used) VALUES (?, ?, ?)').bind(await sha(token), id, Date.now()).run()
  return json({ token, user: { id, email, owner }, ...extra })
}

export async function userOf(req: Request, env: Env): Promise<User> {
  const token = /^Bearer ([0-9a-f]{64})$/.exec(req.headers.get('Authorization') ?? '')?.[1]
  if (!token) throw new HttpError(401, 'signin')
  const hash = await sha(token), now = Date.now()
  const row = await env.DB.prepare('SELECT u.id, u.email, u.owner, u.blocked, s.used FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?').bind(hash).first<{ id: string; email: string; owner: number; blocked: number; used: number }>()
  if (!row || row.used < now - 180 * DAY) throw new HttpError(401, 'signin')
  if (row.blocked) throw new HttpError(403, 'blocked')
  if (row.used < now - DAY) await env.DB.prepare('UPDATE sessions SET used = ? WHERE token = ?').bind(now, hash).run()
  return { id: row.id, email: row.email, owner: !!row.owner, session: hash }
}

const text = (v: unknown, re: RegExp, error: string) => { if (typeof v !== 'string' || !re.test(v)) throw new HttpError(400, error); return v }
const emailOf = (v: unknown) => text(typeof v === 'string' ? v.trim().toLowerCase() : v, /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/, 'email')
const keyOf = (v: unknown) => text(v, /^[0-9a-f]{64}$/, 'request')

/** A small JSON object from the body. Anything else is a bad request, not a fault of the server. */
async function bodyOf(req: Request, max: number): Promise<Record<string, unknown>> {
  const text = await readText(req, max)
  let b: unknown
  try { b = JSON.parse(text || '{}') } catch { throw new HttpError(400, 'request') }
  if (!b || typeof b !== 'object') throw new HttpError(400, 'request')
  return b as Record<string, unknown>
}

/** Sign-in routes. Returns null if the path is not one of them. */
export async function account(req: Request, env: Env, path: string): Promise<Response | null> {
  if (!['signup', 'login', 'recover', 'password', 'logout', 'me', 'invites', 'account'].includes(path)) return null
  if (path === 'me') { const u = await userOf(req, env); return json({ user: { id: u.id, email: u.email, owner: u.owner } }) }
  if (path === 'account' && req.method === 'DELETE') return removeAccount(req, env)
  if (req.method !== 'POST') throw new HttpError(405, 'method')
  const b = await bodyOf(req, 4000)
  const ip = `ip ${req.headers.get('CF-Connecting-IP') ?? 'local'}`

  if (path === 'login') {
    const email = emailOf(b.email), key = keyOf(b.key)
    await limit(env, [ip, `login ${email}`], 12)
    const u = await env.DB.prepare('SELECT id, salt, verifier, owner FROM users WHERE email = ?').bind(email).first<{ id: string; salt: string; verifier: string; owner: number }>()
    const ok = same(await sha((u?.salt ?? 'none') + key), u?.verifier ?? '0'.repeat(64))
    if (!u || !ok) throw new HttpError(401, 'wrong')
    return session(env, u.id, email, !!u.owner)
  }
  if (path === 'signup') {
    const email = emailOf(b.email), key = keyOf(b.key), invite = await sha(plain(String(b.invite ?? '')))
    await limit(env, [ip], 12)
    const inv = await env.DB.prepare('SELECT owner FROM invites WHERE code = ? AND created > ?').bind(invite, Date.now() - 30 * DAY).first<{ owner: number }>()
    if (!inv) throw new HttpError(403, 'invite')
    if (await env.DB.prepare('SELECT 1 FROM users WHERE email = ?').bind(email).first()) throw new HttpError(409, 'taken')
    // Whoever deletes the invite owns it, so one link makes one account.
    if (!(await env.DB.prepare('DELETE FROM invites WHERE code = ?').bind(invite).run()).meta.changes) throw new HttpError(403, 'invite')
    const id = crypto.randomUUID(), salt = random(16), recovery = code()
    await env.DB.prepare('INSERT INTO users (id, email, salt, verifier, recovery, owner, created) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(id, email, salt, await sha(salt + key), await sha(salt + plain(recovery)), inv.owner, Date.now()).run()
    return session(env, id, email, !!inv.owner, { recovery })
  }
  if (path === 'recover') {
    const email = emailOf(b.email), key = keyOf(b.key)
    await limit(env, [ip, `recover ${email}`], 8)
    const u = await env.DB.prepare('SELECT id, salt, recovery, owner FROM users WHERE email = ?').bind(email).first<{ id: string; salt: string; recovery: string; owner: number }>()
    const ok = same(await sha((u?.salt ?? 'none') + plain(String(b.recovery ?? ''))), u?.recovery ?? '0'.repeat(64))
    if (!u || !ok) throw new HttpError(401, 'recovery')
    const salt = random(16), recovery = code()
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET salt = ?, verifier = ?, recovery = ? WHERE id = ?').bind(salt, await sha(salt + key), await sha(salt + plain(recovery)), u.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(u.id),
    ])
    return session(env, u.id, email, !!u.owner, { recovery })
  }
  const user = await userOf(req, env)
  if (path === 'logout') { await env.DB.prepare('DELETE FROM sessions WHERE token = ?').bind(user.session).run(); return json({}) }
  if (path === 'invites') {
    if (!user.owner) throw new HttpError(403, 'owner')
    const c = code()
    await env.DB.prepare('INSERT INTO invites (code, created) VALUES (?, ?)').bind(await sha(plain(c)), Date.now()).run()
    return json({ code: c })
  }
  if (path === 'password') {
    const old = keyOf(b.old), key = keyOf(b.key)
    await limit(env, [`login ${user.email}`], 12)
    const u = await env.DB.prepare('SELECT salt, verifier FROM users WHERE id = ?').bind(user.id).first<{ salt: string; verifier: string }>()
    if (!u || !same(await sha(u.salt + old), u.verifier)) throw new HttpError(401, 'wrong')
    const salt = random(16), recovery = code()
    await env.DB.batch([
      env.DB.prepare('UPDATE users SET salt = ?, verifier = ?, recovery = ? WHERE id = ?').bind(salt, await sha(salt + key), await sha(salt + plain(recovery)), user.id),
      env.DB.prepare('DELETE FROM sessions WHERE user_id = ? AND token <> ?').bind(user.id, user.session),
    ])
    return json({ recovery })
  }
  throw new HttpError(404, 'notfound')
}

async function removeAccount(req: Request, env: Env): Promise<Response> {
  const user = await userOf(req, env)
  const b = await bodyOf(req, 1000)
  await limit(env, [`login ${user.email}`], 12)
  const u = await env.DB.prepare('SELECT salt, verifier FROM users WHERE id = ?').bind(user.id).first<{ salt: string; verifier: string }>()
  if (!u || !same(await sha(u.salt + keyOf(b.key)), u.verifier)) throw new HttpError(401, 'wrong')
  if (env.FILES) for (;;) {
    const page = await env.FILES.list({ prefix: `${user.id}/`, limit: 1000 })
    if (page.objects.length) await env.FILES.delete(page.objects.map(o => o.key))
    if (!page.truncated) break
  }
  await env.DB.batch(['files', 'records', 'ai_usage', 'ai_log', 'sessions'].map(t => env.DB.prepare(`DELETE FROM ${t} WHERE user_id = ?`).bind(user.id)).concat(env.DB.prepare('DELETE FROM users WHERE id = ?').bind(user.id)))
  return json({})
}
