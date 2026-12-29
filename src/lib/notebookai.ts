import { askHealed, askLocalHealed } from './heal'
import * as db from './db'
import { LIBRARIES, unsupported } from './libraries'
import { languageName } from './languages'
import { orCloud } from './loop'
import { newNotebook, isOwnNotebook, titleOf, topicsOf } from './notebooks'
import type { Made } from './notebook'
import { answerLang } from './translate'
import type { CourseRec, FileRec, LessonRec, Topic } from './types'
import { headings, onlyWords } from './visuals'

const MOST = 60, MARK = /^[ \t*]*===\s*(TEXT|MARKDOWN|CODE|END)\s*===[ \t*]*$/gmi
/** A whole cell in a fence is only its content. */
const unfenced = (t: string) => /^\s*```[\w ]*\n([\s\S]*?)\n?```\s*$/.exec(t)?.[1] ?? t
/** Installing does nothing useful here: packages are loaded by their imports. */
const tidy = (code: string, installs: boolean) => unfenced(code).split('\n').filter(l => installs || !/^\s*[%!]\s*(?:python3? -m )?(?:pip3?|conda|uv|matplotlib)\b/.test(l)).join('\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd()

/** Reads the notebook of an AI. null: there is no code in it. `cut`: the answer broke off, so its last cell is left out. `installs`: lines that install packages stay. */
export function readMade(text: string, cut: boolean, installs = false): { title: string; cells: Made['cells']; cut: boolean } | null {
  const all = text.replace(/\r/g, ''), marks = [...all.matchAll(MARK)], end = marks.findIndex(m => /end/i.test(m[1])), half = cut && end < 0
  let cells: Made['cells'] = [], head = all
  if (marks.some(m => /code/i.test(m[1]))) {
    head = all.slice(0, marks[0].index)
    cells = marks.slice(0, end < 0 ? undefined : end).map((m, i) => ({ code: /code/i.test(m[1]), text: all.slice(m.index + m[0].length + 1, marks[i + 1]?.index) }))
  } else {
    // Small models like to answer with an ordinary text that has blocks of Python.
    const parts = all.replace(MARK, '').replace(/^\W*TITLE\W*:.*$/mi, '').split(/^```(?:python|py)[ \t]*\n([\s\S]*?)(?:^```[ \t]*$|$(?![\s\S]))/mi)
    cells = parts.map((t, i) => ({ code: i % 2 === 1, text: t }))
  }
  if (half) cells.pop()
  cells = cells.map(c => ({ code: c.code, text: c.code ? tidy(c.text, installs) : unfenced(c.text).trim() })).filter(c => c.text.trim()).slice(0, MOST)
  if (!cells.some(c => c.code && /^[^\s#]/m.test(c.text))) return null
  return { title: /^\W*TITLE\W*:[ \t*]*(.+?)[ \t*]*$/mi.exec(head)?.[1].replace(/\$/g, '').trim() ?? '', cells, cut: half }
}

/** The parts of a topic that a notebook can be about: the headings of its explanation. */
export const partsOfTopic = (lesson: LessonRec | undefined): string[] => headings(lesson?.sections.find(s => s.kind === 'explanation')?.text ?? '')
const plain = (text: string) => onlyWords(text.replace(/!\[[^\]]*\]\(fig:[^)]*\)/g, ''))
/** The text of one part, from its heading to the next one. */
function partText(lesson: LessonRec, part: number): string {
  const text = plain(lesson.sections.find(s => s.kind === 'explanation')?.text ?? ''), name = partsOfTopic(lesson)[part], lines = text.split('\n'), from = lines.findIndex(l => /^###\s/.test(l) && l.replace(/^###\s+/, '').trim() === name)
  if (from < 0) return ''
  const to = lines.findIndex((l, i) => i > from && /^###\s/.test(l))
  return lines.slice(from, to < 0 ? undefined : to).join('\n').trim()
}

export interface Wanted { /** The number of a part of the topic. Missing: all of it. Only counts for a single topic. */ part?: number; wish?: string; /** For Google Colab, with PyTorch and the like. */ colab?: boolean; /** The topics are all topics of the course. */ whole?: boolean }
/** How much of each text fits, if all of them together may be `room` long. What short ones leave over goes to the long ones. */
export function shares(lengths: number[], room: number): number[] {
  const out = lengths.map(() => 0)
  let left = room, open = lengths.length
  for (const i of lengths.map((_, i) => i).sort((a, b) => lengths[a] - lengths[b])) { out[i] = Math.min(lengths[i], Math.floor(left / open)); left -= out[i]; open-- }
  return out
}
const cutTo = (texts: string[], room: number) => { const s = shares(texts.map(t => t.length), room); return texts.map((t, i) => t.slice(0, s[i])) }
/** One topic with its text, if that is written already. */
export interface Chapter { topic: Topic; lesson: LessonRec | undefined }
/** What an AI gets to read for a notebook. What matters most comes first, because a small model only gets the beginning. Of several topics, each one gets a fair share of the room. */
export function materialFor(course: Pick<CourseRec, 'info'>, chapters: Chapter[], files: FileRec[], { part, wish }: Wanted, room = 90_000): string {
  const one = chapters.length === 1 ? chapters[0] : undefined, name = part === undefined || !one ? undefined : partsOfTopic(one.lesson)[part], ids = new Set(chapters.map(c => c.topic.id))
  const old = files.filter(f => isOwnNotebook(f) && !f.deleted && topicsOf(f).some(id => ids.has(id))).map(f => `- ${titleOf(f)}`).slice(-20)
  const texts = chapters.map(c => (c.lesson ? plain(c.lesson.sections.map(s => s.text).join('\n\n')) : ''))
  // The list of all topics comes before their texts, so even a small model knows all of them.
  const about = one ? ['WHAT THE TOPIC IS ABOUT:', one.topic.summary] : ['THE TOPICS OF THE NOTEBOOK, in the order of the course:', ...cutTo(chapters.map((c, i) => `${i + 1}. ${c.topic.title}: ${c.topic.summary}`), room / 3)]
  const full = one ? [texts[0].slice(0, room)] : cutTo(texts, room - about.join('\n').length)
  return [...about,
    ...(name ? ['', 'PART OF THE TOPIC, write only about this:', partText(one!.lesson!, part!).slice(0, room / 2) || name] : []),
    ...(wish?.trim() ? ['', 'WISH OF THE STUDENT:', wish.trim().slice(0, 400)] : []),
    ...(course.info ? ['', 'NOTES FROM THE STUDENT ABOUT THE COURSE:', course.info] : []),
    ...(old.length ? ['', 'NOTEBOOKS THAT ALREADY EXIST:', ...old] : []),
    ...full.flatMap((t, i) => (t ? ['', one ? 'THE CHAPTER:' : `THE CHAPTER OF TOPIC ${i + 1}, ${chapters[i].topic.title}:`, t] : []))].join('\n')
}

/** Lets an AI write one notebook about a topic, about several together, or about the whole course. Uses one request, and a second one only if the first notebook could not run here. */
export const makeNotebook = (course: CourseRec, topics: Topic[], wanted: Wanted, by: 'cloud' | 'device', model?: string): Promise<FileRec> => orCloud(by, by => make(course, topics, wanted, by, model))
async function make(course: CourseRec, topics: Topic[], wanted: Wanted, by: 'cloud' | 'device', model?: string): Promise<FileRec> {
  if (!topics.length) throw new Error('no topics')
  const [lessons, files] = await Promise.all([Promise.all(topics.map(t => db.get('lesson', `${course.id}/${t.id}`))), db.list('file', course.id)]), lang = answerLang(course), several = topics.length > 1
  const title = !several ? topics[0].title : wanted.whole ? course.title : topics.map(t => t.title).join(', ').slice(0, 300)
  const colab = !!wanted.colab, material = materialFor(course, topics.map((topic, i) => ({ topic, lesson: lessons[i] })), files, wanted, by === 'device' ? 5000 : 90_000)
  for (let wrong: string[] = []; ;) {
    const context = (wrong.length ? `A FIRST TRY FAILED, because these modules do not exist here: ${wrong.join(', ')}. Write the notebook without them.\n\n` : '') + material
    const r = by === 'device' ? { ...await askLocalHealed(LOCAL(languageName(lang), colab, several), `${!several ? 'Topic' : wanted.whole ? 'Course' : 'Topics'}: ${title}\n${context}`, 1800), cut: false } : await askHealed({ mode: 'notebook', model, lang, title, context, labels: [], ...(colab ? { colab } : {}), ...(several ? { several } : {}) }, []) as { text: string; model: string; cut: boolean }
    const made = readMade(r.text, r.cut, colab)
    if (!made) throw new Error('no notebook')
    const bad = colab ? [] : unsupported(made.cells.filter(c => c.code).map(c => c.text))
    if (bad.length && wrong.length) throw new Error('packages')
    if (bad.length) { wrong = bad; continue }
    const cells = made.cut ? [...made.cells, { code: false, text: '*The AI stopped before the end, so the last part of this notebook is missing.*' }] : made.cells
    return newNotebook(course.id, made.title || title, { cells, model: String(r.model), topicIds: topics.map(t => t.id), ...(colab ? { colab } : {}) })
  }
}
// No JSON here: small models break Python when every line end and quotation mark of it has to be escaped.
const LOCAL = (language: string, colab: boolean, several: boolean) => `You write a short Python notebook for a university student about ${several ? 'several topics of a course, in their order' : 'one topic'}. Write texts and comments in ${language}. Answer in exactly this form:
TITLE: 2 to 7 words
=== TEXT ===
one or two sentences: what the next code shows
=== CODE ===
Python code
=== TEXT ===
...
=== CODE ===
...
=== END ===
${several ? 'Write 4 to 5 code cells: one for each topic, or for the most important ones if there are more.' : 'Write 3 to 4 code cells.'} The first one has the imports. Use only ${colab ? 'torch, ' : ''}${Object.keys(LIBRARIES).slice(0, 6).join(', ')} and the standard library. Never read files, never use the internet, never install anything: make the data in the code. Show results with print or a plot. Write formulas in the texts in LaTeX between $ signs. Never write anything else.`
