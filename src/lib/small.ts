import { backend } from './backend'
import { askLocalHealed } from './heal'
import { whole } from './drawing'
import { askLocal } from './local'
import type { DraftTopic } from './parse'
import type { LessonRec, SectionKind, Topic } from './types'

/*
 * Courses written by the AI on this device. A small model loses the thread in long answers and invents facts, so it
 * writes one short part at a time, and from an encyclopedia article instead of from memory wherever there is one.
 */
const text = { type: 'string' }, form = (properties: object) => ({ type: 'object', properties, required: Object.keys(properties), additionalProperties: false })
const language = (l: 'de' | 'en') => (l === 'de' ? 'German' : 'English')
function parse<T>(answer: string): Partial<T> { try { return JSON.parse(whole(answer.slice(Math.max(0, answer.indexOf('{'))))) as Partial<T> } catch { return {} } }
const line = (v: unknown, n: number) => (typeof v === 'string' ? v : '').replace(/\s+/g, ' ').trim().slice(0, n)

/** The list of topics. The person can still change it before anything is written. */
export async function outlineHere(what: string, syllabus: string, level: string, topics: number, lang: 'de' | 'en'): Promise<{ title: string; topics: DraftTopic[] }> {
  const n = Math.min(8, topics)
  const r = await askLocal(`You plan a short self-study course for a student. Answer as JSON with the title of the course and ${n} topics, from the basics to the advanced. Every topic is different and only needs what came before it. "title" has 2 to 6 words. "summary" is one sentence about what the student learns. "article" is the name of the English Wikipedia article about it. Write title and summary in ${language(lang)}.

This is the form, with an example about cooking. Never copy its content:
{"title":"Cooking basics","topics":[{"title":"Heat and pans","summary":"The student learns how heat gets into food.","article":"Heat transfer"},{"title":"Frying","summary":"The student learns why food turns brown.","article":"Maillard reaction"}]}`,
    `Course: ${what.trim() || 'see the notes'}\nLevel: ${level}${syllabus.trim() ? `\nIt must cover:\n${syllabus.trim().slice(0, 1500)}` : ''}`, 900,
    form({ title: text, topics: { type: 'array', minItems: Math.min(3, n), maxItems: n, items: form({ title: text, summary: text, article: text }) } }))
  return readTopics(r.text, what)
}
/** Topics that a course does not have yet. */
export async function moreHere(title: string, context: string, topics: number, lang: 'de' | 'en'): Promise<DraftTopic[]> {
  const n = Math.min(8, topics)
  const r = await askLocal(`You suggest ${n} new ${n === 1 ? 'topic' : 'topics'} for a course that a student already has. Never repeat a topic that the course already has. If the student says what is wanted, follow that. Answer as JSON. "title" has 2 to 6 words. "summary" is one sentence about what the student learns. "article" is the name of the English Wikipedia article about it. Write title and summary in ${language(lang)}.

This is the form, with an example about cooking. Never copy its content:
{"topics":[{"title":"Frying","summary":"The student learns why food turns brown.","article":"Maillard reaction"}]}`,
    `Course: ${title}\n${context}`, 900, form({ topics: { type: 'array', minItems: 1, maxItems: n, items: form({ title: text, summary: text, article: text }) } }))
  return readTopics(r.text, title).topics
}
export function readTopics(answer: string, what: string): { title: string; topics: DraftTopic[] } {
  const o = parse<{ title: string; topics: { title?: string; summary?: string; article?: string }[] }>(answer), seen = new Set<string>()
  const topics = (Array.isArray(o.topics) ? o.topics : []).flatMap((t): DraftTopic[] => {
    const title = line(t?.title, 140), key = title.toLowerCase()
    if (!title || seen.has(key)) return []
    seen.add(key)
    return [{ title, summary: line(t.summary, 400), look: line(t.article, 100).replace(/["<>]/g, '') || undefined, pages: [] }]
  })
  if (!topics.length) throw new Error('no topics')
  return { title: line(o.title, 120) || what.trim(), topics }
}

/** The parts of an article that say most about a topic, in their order. The beginning always belongs to it. */
export function excerpt(article: string, about: string, room = 2400): string {
  const words = [...new Set(about.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? [])]
  const parts = article.split(/\n+/).map(p => p.trim()).filter(p => p.length > 80 && !/^=/.test(p)).map((p, i) => ({ p: p.slice(0, 900), i, score: i === 0 ? Infinity : words.filter(w => p.toLowerCase().includes(w)).length / Math.sqrt(1 + i / 8) }))
  let left = room
  return [...parts].sort((a, b) => b.score - a.score).filter(x => x.score > 0 && (left -= x.p.length) >= 0).sort((a, b) => a.i - b.i).map(x => x.p).join('\n')
}
/** Takes away what small models add around a text: greetings, headings, repetitions, and a sentence that broke off. */
export function tidy(answer: string): string {
  const seen = new Set<string>()
  let t = answer.replace(/\r/g, '').trim().split(/\n\s*\n/).map(p => p.trim()).filter((p, i) => {
    const key = p.toLowerCase().replace(/\W+/g, ' ')
    if (!p || seen.has(key) || /^(#{1,6} .*|\*\*[^*\n]{1,80}\*\*:?)$/.test(p) || (i === 0 && p.length < 160 && /^(sure|certainly|of course|here(?:'s| is| are)|gerne|natürlich|hier (?:ist|sind))\b/i.test(p))) return false
    seen.add(key); return true
  }).join('\n\n').replace(/^#{1,6} .*\n/gm, '').replace(/^```\w*$/gm, '')
  if ((t.match(/\$\$/g)?.length ?? 0) % 2) t = t.slice(0, t.lastIndexOf('$$'))
  t = t.trim()
  if (!/[.!?:$|)*\]`]$/.test(t)) { const end = Math.max(...['. ', '.\n', '! ', '? ', '$$'].map(e => t.lastIndexOf(e))); t = end > t.length / 3 ? t.slice(0, end + (t.startsWith('$$', end) ? 2 : 1)) : '' }
  return t.trim()
}

// No typical mistakes: small models present true statements as mistakes.
const PARTS: [SectionKind, string, number][] = [
  ['idea', 'Write the idea of this topic in 2 to 4 sentences, in simple words: what it is and which question it answers.', 220],
  ['explanation', 'Explain this topic step by step in 3 to 5 short paragraphs: how it works, why it works, and the most important terms. Give the main formula only if you are sure of it.', 620],
  ['example', 'Give one small, concrete example for this topic and go through it step by step. Prefer an example from the article. Use numbers only if they are simple enough to be certainly right.', 420],
]
export async function lessonHere(course: { title: string; lang: 'de' | 'en'; info?: string }, topic: Topic, step: (label: string) => void): Promise<Pick<LessonRec, 'sections' | 'cards' | 'web' | 'model'>> {
  step(`Looking up “${topic.title}”`)
  // Without internet there is no article, and the model has to rely on what it knows.
  const found = topic.look && navigator.onLine ? await backend.sources(topic.look, course.lang).catch(() => []) : []
  const article = found.find(s => /wikipedia\.org/.test(s.url)), from = article ? excerpt(article.text, `${topic.title} ${topic.summary} ${topic.look}`) : ''
  // The same beginning for every part, so that it is only read once.
  const system = `You write one chapter of a self-study course for a student, in ${language(course.lang)}. Course: ${course.title}. Chapter: ${topic.title}. ${topic.summary}${course.info ? `\n${course.info.slice(0, 300)}` : ''}
Write clear, short sentences in your own words. Write formulas in LaTeX between $ signs. No heading, no introduction, no closing remark.${from ? ` Rely on this article. Do not add facts, numbers or names that are not in it.\n\nARTICLE "${article!.title}":\n${from}` : ' Only write what you are sure of. Leave out numbers, dates and names that you are not sure of.'}`
  const sections: LessonRec['sections'] = []
  let model = ''
  for (const [i, [kind, ask, max]] of PARTS.entries()) {
    step(`Writing “${topic.title}”, part ${i + 1} of ${PARTS.length + 1}`)
    const r = await askLocalHealed(system, ask, max), t = tidy(r.text)
    model = r.model
    if (t.length > 40) sections.push({ kind, text: t })
  }
  if (!sections.some(s => s.kind === 'explanation' && s.text.length > 200)) throw new Error('unreadable lesson')
  step(`Writing “${topic.title}”, part ${PARTS.length + 1} of ${PARTS.length + 1}`)
  const cards = await askLocal(system, 'Write 4 different questions with short answers, so that the student can test what was learned. Answer as JSON in this form: {"cards":[{"q":"question","a":"answer"},{"q":"question","a":"answer"}]}', 420, form({ cards: { type: 'array', minItems: 3, maxItems: 4, items: form({ q: text, a: text }) } })).then(r => readCards(r.text), () => [])
  return { sections, cards, ...(article ? { web: [{ title: article.title, url: article.url }] } : {}), model }
}
export const readCards = (answer: string) => { const o = parse<{ cards: { q?: string; a?: string }[] }>(answer); return (Array.isArray(o.cards) ? o.cards : []).map(c => ({ q: line(c?.q, 400), a: line(c?.a, 800) })).filter((c, i, l) => c.q && c.a && l.findIndex(x => x.q === c.q) === i) }
