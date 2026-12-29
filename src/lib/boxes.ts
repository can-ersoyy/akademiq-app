import type { Lang } from './languages'
/*
 * Blocks of text with a look of their own: ```proof and the others. Inside is ordinary Markdown, and the first line can be a title.
 */
export const BOXES = ['tip', 'trick', 'proof', 'example', 'deep'] as const
export type BoxKind = (typeof BOXES)[number]
export const isBox = (k: string): k is BoxKind => (BOXES as readonly string[]).includes(k)
const TITLE = /^\s*(?:\*\*)?TITLE(?:\*\*)?\s*:\s*(.*?)\s*(?:\n|$)/i
export function readBox(body: string): { title: string; text: string } { const m = TITLE.exec(body); return m ? { title: m[1].replace(/^\*\*|\*\*$/g, '').trim().slice(0, 160), text: body.slice(m[0].length).trim() } : { title: '', text: body.trim() } }
export const writeBox = (kind: string, title: string, text: string) => `\`\`\`${kind}\n${title ? `TITLE: ${title}\n` : ''}${text}\n\`\`\``

/** Trick, proof, example, deep dive. A tip has no name: it begins with its own label. */
const NAMES: Record<Lang, [string, string, string, string]> = {
  en: ['Trick', 'Proof', 'Example', 'Deep dive'], de: ['Trick', 'Beweis', 'Beispiel', 'Vertiefung'], tr: ['Püf noktası', 'İspat', 'Örnek', 'Derinlemesine'], es: ['Truco', 'Demostración', 'Ejemplo', 'En profundidad'], fr: ['Astuce', 'Démonstration', 'Exemple', 'Pour aller plus loin'],
  it: ['Trucco', 'Dimostrazione', 'Esempio', 'Approfondimento'], pt: ['Truque', 'Demonstração', 'Exemplo', 'Aprofundamento'], nl: ['Truc', 'Bewijs', 'Voorbeeld', 'Verdieping'], pl: ['Sztuczka', 'Dowód', 'Przykład', 'Dla dociekliwych'], ru: ['Приём', 'Доказательство', 'Пример', 'Подробнее'],
  uk: ['Прийом', 'Доведення', 'Приклад', 'Детальніше'], zh: ['技巧', '证明', '例子', '深入探讨'], ja: ['コツ', '証明', '例', '詳しく'], ko: ['요령', '증명', '예시', '심화'], hi: ['तरकीब', 'प्रमाण', 'उदाहरण', 'गहराई से'],
  ar: ['حيلة', 'برهان', 'مثال', 'تعمّق'], fa: ['ترفند', 'اثبات', 'مثال', 'بررسی عمیق‌تر'], he: ['טריק', 'הוכחה', 'דוגמה', 'העמקה'], ur: ['ترکیب', 'ثبوت', 'مثال', 'گہرائی میں'],
}
export const boxName = (kind: BoxKind, lang: Lang) => (kind === 'tip' ? '' : NAMES[lang][BOXES.indexOf(kind) - 1])

/*
 * Chatbots that nobody holds to a schema write a proof or tip the way they usually do. These forms are turned into boxes:
 * fences with another spelling, :::proof, the notes of GitHub, a small heading such as "#### Proof: why", and a paragraph
 * that begins with **Tip:**. Everything else stays as it is.
 */
const WORD: [RegExp, BoxKind][] = [[/^(?:quick |exam )?tipp?s?$|^hinweis$|^püf noktası$/i, 'tip'], [/^tricks?$|^shortcut$/i, 'trick'], [/^proof(?: idea| sketch)?$|^derivation$|^beweis(?:idee|skizze)?$|^herleitung$|^ispat$|^kanıt$/i, 'proof'], [/^(?:worked )?example(?: \d+)?$|^(?:rechen)?beispiel(?: \d+)?$|^örnek(?: \d+)?$/i, 'example'], [/^deep(?: dive)?$|^background$|^vertiefung$|^hintergrund$|^derinlemesine$/i, 'deep']]
const kindOf = (w: string) => WORD.find(([r]) => r.test(w.replace(/[*_]/g, '').trim()))?.[1]
/** "Proof: why it works" or "Proof (why it works)". */
function named(s: string): { kind: BoxKind; title: string } | null {
  const plain = s.replace(/^[^\p{L}\d]+/u, '').replace(/\*\*/g, '').trim(), m = /^([^:(–—.]{2,24}?)\s*(?:[:.–—]\s*(.*)|\((.*)\)[:.]?)?$/.exec(plain), kind = m && kindOf(m[1])
  return kind ? { kind, title: (m[2] ?? m[3] ?? '').trim() } : null
}
const OPEN = /^[ \t]*(`{3,}|~{3,}|:{3,})[ \t]*\{?\.?([\p{L}][\p{L} -]*?)\}?[ \t]*(?:[:|][ \t]*(.*)|"(.*)")?[ \t]*$/u
export function boxed(text: string): string {
  const lines = text.replace(/\r/g, '').split('\n'), out: string[] = []
  const put = (kind: BoxKind, title: string, body: string[]) => {
    const b = readBox(body.join('\n').trim()), inner = b.text.replace(/^([ \t]*)```/gm, '$1~~~'), name = b.title || title
    if (inner) out.push('', kind === 'tip' && name ? writeBox(kind, '', `**${name.replace(/:$/, '')}:** ${inner}`) : writeBox(kind, name, inner), '')
  }
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i], f = OPEN.exec(l), any = /^[ \t]*(`{3,}|~{3,})/.exec(l)
    if (f || any) {
      const mark = (f ?? any)![1], shut = new RegExp(`^[ \\t]*${mark[0] === '`' ? '`' : mark[0]}{${mark.length},}[ \\t]*$`), kind = f && (kindOf(f[2]) ?? (isBox(f[2].toLowerCase()) ? f[2].toLowerCase() as BoxKind : undefined))
      let end = i + 1
      while (end < lines.length && !shut.test(lines[end])) end++
      // Without its end it is no block. It is left to whoever reads it.
      if (kind && end < lines.length) { put(kind, (f![3] ?? f![4] ?? '').trim(), lines.slice(i + 1, end)); i = end; continue }
      if (any) { out.push(...lines.slice(i, end + 1)); i = end; continue }
    }
    if (/^[ \t]*>/.test(l) && !/^[ \t]*>/.test(lines[i - 1] ?? '')) {
      let end = i
      while (end < lines.length && /^[ \t]*>/.test(lines[end])) end++
      const quote = lines.slice(i, end).map(x => x.replace(/^[ \t]*>[ \t]?/, '')), note = /^\[!(TIP|NOTE|IMPORTANT|WARNING|CAUTION)\][ \t]*(.*)$/i.exec(quote[0]), bold = /^\*\*([^*]+?)\*\*[ \t]*:?[ \t]*(.*)$/.exec(quote[0]), k = bold && named(bold[1])
      if (note) { put('tip', '', [note[2], ...quote.slice(1)]); i = end - 1; continue }
      if (k) { put(k.kind, k.title, [bold![2], ...quote.slice(1)]); i = end - 1; continue }
    }
    const head = /^(#{4,6})[ \t]+(.+)$/.exec(l), h = head && named(head[2])
    if (h) {
      let end = i + 1
      while (end < lines.length && !/^#{1,6}[ \t]/.test(lines[end]) && !/^[ \t]*(?:`{3,}|~{3,}|:{3,})/.test(lines[end])) end++
      if (lines.slice(i + 1, end).some(x => x.trim())) { put(h.kind, h.title, lines.slice(i + 1, end)); i = end - 1; continue }
    }
    const standalone = !lines[i - 1]?.trim() && !/^[ \t]/.test(l) && !/^[ \t]*(?:[-*+]|\d+[.)])[ \t]/.test(l)
    const p = standalone && /^\*\*([^*]+?)\*\*[ \t]*:?[ \t]*(.*)$/.exec(l), k = p && named(p[1])
    if (k) {
      let end = i + 1
      while (end < lines.length && lines[end].trim()) end++
      // A proof goes on to its end sign, if it has one before the next heading.
      if (k.kind === 'proof') for (let n = i; n < lines.length && !/^(?:#{1,6}[ \t]|[ \t]*(?:```|~~~))/.test(lines[n]); n++) if (/(?:∎|□|■|\\(?:black)?square|\\qed|\bQ\.?E\.?D\b)/.test(lines[n])) { end = n + 1; break }
      if (k.kind === 'tip' || k.kind === 'trick' || k.kind === 'proof') { put(k.kind, k.title, [p[2], ...lines.slice(i + 1, end)]); i = end - 1; continue }
    }
    out.push(l)
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}
