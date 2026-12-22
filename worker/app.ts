import { HttpError, json } from './http'

/*
 * The Android app, offered for download on the website. Only this repo's build on GitHub may replace
 * it: the build proves who it is with a signed GitHub token, so no password is stored anywhere.
 */
const REPO = 'can-ersoyy/akademiq-app'
const KEY = 'app/akademiq.apk'
const ISSUER = 'https://token.actions.githubusercontent.com'
const MAX = 60 * 1024 * 1024

type Jwk = JsonWebKey & { kid?: string }
const bytes = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0))

export async function verifyBuild(token: string, keys: Jwk[], now = Date.now() / 1000): Promise<boolean> {
  try {
    const [h, p, s] = token.split('.')
    const read = (x: string) => JSON.parse(new TextDecoder().decode(bytes(x))) as Record<string, unknown>
    const head = read(h), c = read(p)
    const jwk = keys.find(k => k.kid === head.kid)
    if (head.alg !== 'RS256' || !jwk) return false
    const key = await crypto.subtle.importKey('jwk', { kty: jwk.kty, n: jwk.n, e: jwk.e }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'])
    if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, bytes(s), new TextEncoder().encode(`${h}.${p}`)))) return false
    return c.iss === ISSUER && c.aud === 'https://akademiq.app' && c.repository === REPO && c.ref === 'refs/heads/main' && Number(c.exp) > now && Number(c.nbf ?? 0) <= now + 60
  } catch { return false }
}

export async function app(req: Request, env: Env): Promise<Response> {
  if (!env.FILES) throw new HttpError(503, 'nofiles')
  if (req.method === 'GET') {
    const o = await env.FILES.head(KEY)
    return json(o ? { build: Number(o.customMetadata?.build ?? 0), size: o.size } : { build: 0, size: 0 })
  }
  if (req.method !== 'PUT') throw new HttpError(405, 'method')
  const token = (req.headers.get('Authorization') ?? '').replace(/^Bearer /, ''), size = Number(req.headers.get('Content-Length')), build = Number(req.headers.get('X-Build'))
  if (token.split('.').length !== 3) throw new HttpError(401, 'signin')
  const { keys } = await (await fetch(`${ISSUER}/.well-known/jwks`)).json<{ keys: Jwk[] }>()
  if (!(await verifyBuild(token, keys))) throw new HttpError(403, 'build')
  if (!req.body || !(size > 0 && size <= MAX) || !Number.isInteger(build)) throw new HttpError(400, 'request')
  await env.FILES.put(KEY, req.body, { customMetadata: { build: String(build) } })
  return json({ build })
}

export async function download(env: Env): Promise<Response> {
  const o = await env.FILES?.get(KEY)
  if (!o) return new Response('The Android app is not available yet. Try again in a few minutes.', { status: 404 })
  return new Response(o.body, { headers: { 'Content-Type': 'application/vnd.android.package-archive', 'Content-Disposition': 'attachment; filename="akademiq.apk"', 'Content-Length': String(o.size), 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' } })
}
