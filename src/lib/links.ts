/** What a pasted address leads to. */
export type Link = { kind: 'arxiv' | 'youtube'; id: string }
const ARXIV = /^(?:(?:https?:\/\/)?(?:www\.|export\.)?arxiv\.org\/(?:abs|pdf|html)\/|arxiv:\s*)?((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d{1,2})?)(?:\.pdf)?\/?(?:[?#].*)?$/i
const ID = /^[\w-]{11}$/

export function readLink(s: string): Link | null {
  const text = s.trim(), paper = ARXIV.exec(text)
  if (paper) return { kind: 'arxiv', id: paper[1] }
  let url: URL
  try { url = new URL(/^https?:\/\//i.test(text) ? text : `https://${text}`) } catch { return null }
  const host = url.hostname.toLowerCase().replace(/^(?:www|m|music)\./, ''), path = url.pathname.split('/').filter(Boolean)
  const id = host === 'youtu.be' ? path[0] : host === 'youtube.com' || host === 'youtube-nocookie.com' ? (path[0] === 'watch' ? url.searchParams.get('v') : ['live', 'shorts', 'embed', 'v'].includes(path[0]) ? path[1] : null) : null
  return id && ID.test(id) ? { kind: 'youtube', id } : null
}
/** Several addresses can be pasted at once. `bad` are the ones that lead nowhere. */
export function readLinks(s: string): { links: Link[]; bad: string[] } {
  const links: Link[] = [], bad: string[] = []
  for (const part of s.trim().replace(/arxiv:\s+/gi, 'arxiv:').split(/[\s,;]+/).filter(Boolean)) {
    const l = readLink(part)
    if (!l) bad.push(part); else if (!links.some(x => x.kind === l.kind && x.id === l.id)) links.push(l)
  }
  return { links, bad }
}
