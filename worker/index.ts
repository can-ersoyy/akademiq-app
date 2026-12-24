import { account, userOf, type User } from './auth'
import { admin } from './admin'
import { ai, models, ownModels } from './ai'
import { files } from './files'
import { HttpError, json, readText } from './http'
import { aiToday, limitsOf, providerUsage, usageOf } from './limits'
import { records } from './records'
import { share } from './share'
import { page, paper, sources, video } from './sources'

/** Android apps that are still installed run on their own local origin and sign in with a token, not a cookie. */
const ORIGINS = new Set(['https://akademiq.app', 'https://localhost', 'http://localhost:5173', 'http://localhost:4173'])

export default {
  async fetch(req, env, ctx): Promise<Response> {
    const url = new URL(req.url)
    // The Android app is no longer offered. The web app takes its place.
    if (url.pathname === '/download/akademiq.apk') return Response.redirect('https://akademiq.app/', 302)
    if (!url.pathname.startsWith('/api/')) {
      // Only pages fall back to the app. A missing file must be an error: a page in its place would be
      // stored as if it were the program, and the device then shows nothing.
      const page = req.method === 'GET' && !/\.[a-z0-9]{1,12}$/i.test(url.pathname) && !url.pathname.startsWith('/static/')
      return page ? env.ASSETS.fetch(new URL('/', url)) : new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } })
    }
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
  if (path[0] === 'oops' && req.method === 'POST') {
    const text = (await readText(req, 4000)).slice(0, 1000)
    await env.DB.batch([env.DB.prepare('INSERT INTO oops (at, text, agent) VALUES (?, ?, ?)').bind(Date.now(), text, (req.headers.get('User-Agent') ?? '').slice(0, 200)), env.DB.prepare('DELETE FROM oops WHERE id <= (SELECT max(id) FROM oops) - 200')])
    return json({})
  }
  const open = await account(req, env, path[0])
  if (open) return open
  // A shared course opens without an account: the key in the link is the only way in.
  if (path[0] === 'share' && path[1]) return share(req, env, path[1])
  const user: User = await userOf(req, env)
  switch (path[0]) {
    case 'limits': { const [limit, used, ai] = await Promise.all([limitsOf(env, user.id), usageOf(env, user.id), aiToday(env, user.id)]); return json({ limit, used, ai, providers: await providerUsage(env, Date.now()) }) }
    case 'records': return records(req, env, user, url)
    case 'files': return files(req, env, user, path.slice(1))
    case 'models': return models(env)
    case 'own': return ownModels(req)
    case 'ai': return ai(req, env, user, ctx)
    case 'sources': return sources(url)
    case 'page': return page(req)
    case 'video': return video(url)
    case 'arxiv': return paper(url, path[1])
    case 'admin': return admin(req, env, user, path.slice(1))
    case 'share': return share(req, env, '')
  }
  throw new HttpError(404, 'notfound')
}
