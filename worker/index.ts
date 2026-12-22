import { account, userOf, type User } from './auth'
import { admin } from './admin'
import { app, download } from './app'
import { ai } from './ai'
import { files } from './files'
import { HttpError, json } from './http'
import { limitsOf, usageOf } from './limits'
import { records } from './records'

/** The Android app runs on its own local origin and signs in with a token, not a cookie. */
const ORIGINS = new Set(['https://akademiq.app', 'https://localhost', 'http://localhost:5173', 'http://localhost:4173'])

export default {
  async fetch(req, env, ctx): Promise<Response> {
    const url = new URL(req.url)
    if (url.pathname === '/download/akademiq.apk') return download(env)
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(req)
    const origin = req.headers.get('Origin')
    const cors: Record<string, string> = origin && ORIGINS.has(origin)
      ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Headers': 'authorization, content-type', 'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE', 'Access-Control-Max-Age': '86400', Vary: 'Origin' } : {}
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors })
    let res: Response
    try {
      res = await route(req, env, url.pathname.slice(5).split('/'), url, ctx)
    } catch (e) {
      if (e instanceof HttpError) res = json({ error: e.message }, e.status)
      else { console.error(JSON.stringify({ path: url.pathname, error: e instanceof Error ? e.message : String(e) })); res = json({ error: 'server' }, 500) }
    }
    const out = new Response(res.body, res)
    for (const [k, v] of Object.entries(cors)) out.headers.set(k, v)
    if (!out.headers.has('Cache-Control')) out.headers.set('Cache-Control', 'no-store')
    out.headers.set('X-Content-Type-Options', 'nosniff')
    return out
  },
} satisfies ExportedHandler<Env>

async function route(req: Request, env: Env, path: string[], url: URL, ctx: ExecutionContext): Promise<Response> {
  if (path[0] === 'app') return app(req, env)
  const open = await account(req, env, path[0])
  if (open) return open
  const user: User = await userOf(req, env)
  switch (path[0]) {
    case 'limits': { const [limit, used] = await Promise.all([limitsOf(env, user.id), usageOf(env, user.id)]); return json({ limit, used }) }
    case 'records': return records(req, env, user, url)
    case 'files': return files(req, env, user, path.slice(1))
    case 'ai': return ai(req, env, user, ctx)
    case 'admin': return admin(req, env, user, path.slice(1))
  }
  throw new HttpError(404, 'notfound')
}
