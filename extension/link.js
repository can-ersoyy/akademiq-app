/*
 * Says if the address of a tab is a YouTube video or an arXiv paper. The popup only shows this: akademiq reads the
 * address itself (src/lib/links.ts), and test/inbox.test.ts compares the two.
 */
globalThis.akademiqLink = (url, title = '') => {
  let u
  try { u = new URL(url) } catch { return null }
  if (!/^https?:$/.test(u.protocol)) return null
  const host = u.hostname.toLowerCase().replace(/^(?:www|m|music)\./, ''), path = u.pathname.split('/').filter(Boolean)
  const name = title.replace(/\s+/g, ' ').trim()
  const video = host === 'youtu.be' ? path[0] : host === 'youtube.com' ? (path[0] === 'watch' ? u.searchParams.get('v') : ['live', 'shorts', 'embed', 'v'].includes(path[0]) ? path[1] : null) : null
  if (video && /^[\w-]{11}$/.test(video)) return { type: 'YouTube', url: `https://www.youtube.com/${path[0] === 'shorts' ? 'shorts/' : 'watch?v='}${video}`, title: name.replace(/^\(\d+\+?\) /, '').replace(/ - YouTube$/, '') || 'YouTube video' }
  const paper = /^(?:export\.)?arxiv\.org$/.test(host) && /^\/(?:abs|pdf|html)\/((?:\d{4}\.\d{4,5}|[a-z-]+(?:\.[A-Z]{2})?\/\d{7})(?:v\d{1,2})?)(?:\.pdf)?\/?$/i.exec(u.pathname)?.[1]
  if (paper) {
    // The tab of a PDF often has only the number or the address as its title.
    const t = name.replace(/^\[[\w./-]+\] (?=\S)/, '')
    return { type: 'arXiv', url: `https://arxiv.org/abs/${paper}`, title: !t || /\.pdf$/i.test(t) || /^\S*(?:arxiv\.org\/|\d{4}\.\d{4,5}|\/\d{7})\S*$/i.test(t) ? `arXiv ${paper}` : t }
  }
  return null
}
