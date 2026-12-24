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
