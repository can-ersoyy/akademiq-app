export class HttpError extends Error { constructor(public status: number, message: string) { super(message) } }
export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** Reads a small text body without trusting its announced length. */
export async function readText(req: Request, max: number): Promise<string> {
  if (Number(req.headers.get('Content-Length') ?? 0) > max) throw new HttpError(413, 'size')
  const reader = req.body?.getReader()
  if (!reader) return ''
  const parts: Uint8Array[] = []
  let size = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.byteLength
    if (size > max) { await reader.cancel(); throw new HttpError(413, 'size') }
    parts.push(value)
  }
  return new Blob(parts).text()
}
