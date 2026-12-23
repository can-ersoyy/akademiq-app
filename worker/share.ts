import { HttpError, json, readText } from './http'

/*
 * A course for a friend: everything that belongs to the course itself, in one JSON file in R2, under a key
 * that cannot be guessed. Without handwriting and results — whoever opens the link begins at the start.
 * The key is the only way in, and it is only in the link.
 */

export async function share(req: Request, env: Env, key: string): Promise<Response> {
  if (!env.FILES) throw new HttpError(500, 'nofiles')
  if (req.method === 'POST' && !key) {
    const text = await readText(req, 30_000_000)
    if (!text.includes('"course"') || !text.includes('"rows"')) throw new HttpError(400, 'request')
    const made = crypto.randomUUID().replace(/-/g, '')
    await env.FILES.put(`share/${made}`, text)
    return json({ key: made })
  }
  if (req.method === 'GET' && key) {
    if (!/^[a-f0-9]{12,64}$/.test(key)) throw new HttpError(400, 'request')
    const o = await env.FILES.get(`share/${key}`)
    if (!o) throw new HttpError(404, 'notfound')
    return new Response(o.body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } })
  }
  throw new HttpError(405, 'method')
}
