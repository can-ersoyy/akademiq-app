import { readLoose } from '../../worker/json'
import type { Ask } from '../../worker/prompts'
import { shapeOf } from '../../worker/shapes'
import { boxed } from './boxes'
import { DEPTHS } from './depth'
import { languageName } from './languages'
import { joinLesson, type LessonText } from './parse'
import { PAGES_FILE, PROMPT_FILE } from './paste'
import { picturesPdf } from './picpdf'
import type { CourseRec, Depth, Topic } from './types'

export interface BatchTopicInput {
  id: string
  title: string
  summary: string
  text: string
  /** 1-based page numbers inside the attached PDF, if any. */
  pages?: number[]
  /** Titles of problems students practise afterwards. */
  problems?: string[]
}

export interface BatchTopicOutput extends LessonText {
  id: string
}

export interface BatchReading {
  is: 'whole' | 'cut' | 'none'
  topics: BatchTopicOutput[]
}

/** Shared instruction for any multi-item prompt sent to a user's own chatbot. */
export const subagentInstruction = (noun: string) =>
  `HOW TO DO THIS FAST AND THOROUGHLY:\nIf your environment supports subagents, parallel agents, or spawned worker tasks, spawn one subagent per ${noun} below so that each ${noun} is written in parallel with full care and depth, then combine all completed ${noun} objects into the single JSON response at the end. If you cannot spawn subagents, write every ${noun} completely one by one. Do NOT shorten later ones and leave no placeholders.`

const timestamp = (now = new Date()) =>
  `${now.getHours()}`.padStart(2, '0') + `${now.getMinutes()}`.padStart(2, '0') + `${now.getSeconds()}`.padStart(2, '0')

const bySection = (t: string) => {
  const p = t.split(/^(=== .+ ===)$/m)
  return p.map((x, i) => (i % 2 || !x.trim() || /^=== (?:QUESTION|CHECKPOINT|CARDS|END)/.test(p[i - 1] ?? '') ? x : `${i ? '\n' : ''}${boxed(x)}${i < p.length - 1 ? '\n' : ''}`)).join('').trim()
}

const inner = (s: string) => {
  const at = s.search(/```(?:json)?[ \t]*\r?\n?\s*[{[]/)
  return at < 0 ? s.slice(Math.max(0, s.indexOf('{'))) : s.slice(at).replace(/^```(?:json)?\s*/, '')
}

const lessonShape = (lang: CourseRec['lang'], hasImages: boolean) => {
  const ask: Ask = {
    mode: 'lesson',
    base: 'lecture',
    lang,
    title: '',
    context: '',
    labels: hasImages ? ['page 1'] : [],
  }
  return shapeOf(ask)!
}

/** Builds a single prompt asking an external chatbot to rewrite multiple topics at once (spawning subagents if supported). */
export function batchPrompt(
  course: Pick<CourseRec, 'title' | 'lang' | 'info'>,
  topics: BatchTopicInput[],
  depth: Depth,
  wish: string,
  totalPictures: number,
  as: 'text' | 'files' = 'text',
): string {
  const lang = languageName(course.lang)
  const d = DEPTHS[depth]
  const shape = lessonShape(course.lang, totalPictures > 0)
  const topicSchema = {
    type: 'object',
    properties: {
      topics: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            id: { type: 'string', description: 'exact id of the topic from the list below' },
            ...(shape.schema.properties ?? {}),
          },
          required: ['id', ...(shape.schema.required ?? [])],
          additionalProperties: false,
        },
      },
    },
    required: ['topics'],
    additionalProperties: false,
  }

  const head = [
    ...(as === 'files'
      ? ['This text is my message to you. I uploaded it as a file because it is long, and may have sent it without any other words. Do the whole task below now. Do not describe or summarise the files, and do not ask what to do with them.']
      : []),
    `You are rewriting ${topics.length} ${topics.length === 1 ? 'topic' : 'topics'} of the university self-study course "${course.title}" in ${lang}.`,
    subagentInstruction('topic'),
    `LENGTH AND STYLE:\nTarget length: ${d.name} (${d.about})${depth !== 'short' ? `, about ${d.words} words in ${d.range} parts per topic` : ''}. Write in ${lang}, in Markdown with LaTeX between $ signs. Every proof, derivation, worked example, trick, tip and deep dive is a block of its own in the list with its own "kind" from the schema.`,
    ...(wish.trim() ? [`WISH OF THE STUDENT (apply to every topic):\n${wish.trim()}`] : []),
    ...(course.info?.trim() ? [`NOTES FROM THE STUDENT ABOUT THE COURSE:\n${course.info.trim()}`] : []),
    ...(totalPictures > 0
      ? [`The images are the pages of ${as === 'files' ? 'the PDF that I uploaded together with this file' : 'the attached PDF'}: page 1 of the PDF is IMAGE 1${totalPictures > 1 ? `, and so on up to IMAGE ${totalPictures}` : ''}. Each topic below lists which PDF page numbers belong to it.`]
      : []),
    `TOPICS TO REWRITE (${topics.length}):`,
    ...topics.map((t, i) => [
      `--- TOPIC ${i + 1} ---`,
      `id: ${t.id}`,
      `title: ${t.title}`,
      `summary: ${t.summary}`,
      ...(t.pages?.length ? [`PDF pages (1-based IMAGE numbers): ${t.pages.join(', ')}`] : []),
      ...(t.problems?.length ? [`Problems students practise afterwards: ${t.problems.join('; ')}`] : []),
      ...(t.text.trim() ? [`MATERIAL:\n${t.text.trim()}`] : ['MATERIAL: No lecture text attached; use standard textbook knowledge.']),
    ].join('\n')),
    `THE JSON SCHEMA:\n${JSON.stringify(topicSchema)}`,
    'IMPORTANT FOR YOUR ANSWER: It is read by an app. Give the complete JSON object in one code block that begins with ```json, and write nothing before or after it. Write it here in the chat, not in a canvas, document or file. Include every topic with its exact "id".',
  ]
  return head.join('\n\n')
}

/** Creates downloadable prompt (+ optional PDF) files for a batch rewrite. */
export function batchFiles(
  course: Pick<CourseRec, 'title' | 'lang' | 'info'>,
  topics: BatchTopicInput[],
  depth: Depth,
  wish: string,
  images: string[],
  now = new Date(),
): File[] {
  const at = timestamp(now)
  return [
    new File([batchPrompt(course, topics, depth, wish, images.length, 'files')], PROMPT_FILE.replace('.', ` ${at}.`), { type: 'text/plain' }),
    ...(images.length ? [new File([picturesPdf(images)], PAGES_FILE.replace('.', ` ${at}.`), { type: 'application/pdf' })] : []),
  ]
}

export interface BatchStepInput { n: number; title: string; text: string; /** Titles of the earlier parts of the topic. */ before?: string[] }

/** Builds a single prompt asking an external chatbot to create multiple step-by-step lessons at once (spawning subagents if supported). */
export function stepsBatchPrompt(
  course: Pick<CourseRec, 'title' | 'lang' | 'info'>,
  topicTitle: string,
  parts: BatchStepInput[],
  as: 'text' | 'files' = 'text',
): string {
  const shape = shapeOf({ mode: 'steps', lang: course.lang, title: topicTitle, context: '', labels: [] } as Ask)!
  const lessonSchema = {
    type: 'object',
    properties: {
      lessons: {
        type: 'array',
        items: {
          type: 'object',
          properties: {
            part: { type: 'integer', description: 'exact part number from the list below' },
            ...(shape.schema.properties ?? {}),
          },
          required: ['part', ...(shape.schema.required ?? [])],
          additionalProperties: false,
        },
      },
    },
    required: ['lessons'],
    additionalProperties: false,
  }
  return [
    ...(as === 'files'
      ? ['This text is my message to you. I uploaded it as a file because it is long, and may have sent it without any other words. Do the whole task below now. Do not describe or summarise the files, and do not ask what to do with them.']
      : []),
    `You are creating ${parts.length} short step-by-step lessons for the topic "${topicTitle}" in the course "${course.title}" (${languageName(course.lang)}).`,
    subagentInstruction('lesson'),
    `Each lesson breaks its section into short reading pieces, each followed by interactive questions (ONE, MANY, TRUE, NUMBER, or WORD) with hints, answers, explanations, and feedback per option.\n${shape.ask}`,
    'CHECKPOINTS: after every 2 or 3 steps of a lesson, add a checkpoint of 1 to 3 questions that the student may skip. They are like small exercise problems, a little easier than an exam problem, and each connects several subtopics. Each checkpoint covers everything learned so far: the earlier steps of the lesson and the earlier parts of the topic.',
    ...(course.info?.trim() ? [`NOTES FROM THE STUDENT ABOUT THE COURSE:\n${course.info.trim()}`] : []),
    `LESSONS TO CREATE (${parts.length}):`,
    ...parts.map(p => [`--- PART ${p.n} ---`, `part: ${p.n}`, `title: ${p.title}`, ...(p.before?.length ? [`learned before in this topic: ${p.before.join('; ')}`] : []), `SECTION:\n${p.text.slice(0, 40_000)}`].join('\n')),
    `THE JSON SCHEMA:\n${JSON.stringify(lessonSchema)}`,
    'IMPORTANT FOR YOUR ANSWER: It is read by an app. Give the complete JSON object in one code block that begins with ```json, and write nothing before or after it. Write it here in the chat, not in a canvas, document or file. Include every lesson with its exact "part" number.',
  ].join('\n\n')
}

export function stepsBatchFile(
  course: Pick<CourseRec, 'title' | 'lang' | 'info'>,
  topicTitle: string,
  parts: BatchStepInput[],
  now = new Date(),
): File {
  return new File([stepsBatchPrompt(course, topicTitle, parts, 'files')], PROMPT_FILE.replace('.', ` ${timestamp(now)}.`), { type: 'text/plain' })
}

/** Reads a pasted multi-lesson JSON response into { part, text, cut } entries for readSteps(). */
export function readStepsBatch(raw: string, allowedParts: number[], lang: CourseRec['lang'] = 'en'): { is: 'whole' | 'cut' | 'none'; lessons: { part: number; text: string; cut: boolean }[] } {
  const at = raw.indexOf('{')
  const got = at < 0 ? undefined : readLoose(inner(raw.replace(/\u00a0/g, ' ')))
  if (!got?.value || typeof got.value !== 'object' || Array.isArray(got.value)) return { is: 'none', lessons: [] }
  const arr = Array.isArray((got.value as Record<string, unknown>).lessons) ? (got.value as Record<string, unknown>).lessons as unknown[] : []
  if (!arr.length) return { is: 'none', lessons: [] }
  const allow = new Set(allowedParts)
  const shape = shapeOf({ mode: 'steps', lang, title: '', context: '', labels: [] } as Ask)!
  const lessons: { part: number; text: string; cut: boolean }[] = []
  for (let i = 0; i < arr.length; i++) {
    const item = arr[i]
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const part = typeof rec.part === 'number' ? rec.part : Number(rec.part)
    if (!Number.isInteger(part) || !allow.has(part)) continue
    const isLast = !got.whole && i === arr.length - 1
    const text = bySection(shape.write(rec, !isLast).trim())
    if (text) lessons.push({ part, text, cut: isLast })
  }
  if (!lessons.length) return { is: 'none', lessons: [] }
  const complete = got.whole && allowedParts.every(n => lessons.some(l => l.part === n))
  return { is: complete ? 'whole' : 'cut', lessons }
}

/** Reads a pasted multi-topic JSON response and converts each matched topic into lesson sections/cards. */
export function readBatch(raw: string, allowedIds: string[], lang: CourseRec['lang'] = 'en', hasImages = false): BatchReading {
  const at = raw.indexOf('{')
  const got = at < 0 ? undefined : readLoose(inner(raw.replace(/\u00a0/g, ' ')))
  if (!got?.value || typeof got.value !== 'object' || Array.isArray(got.value)) return { is: 'none', topics: [] }
  const obj = got.value as Record<string, unknown>
  const arr = Array.isArray(obj.topics) ? obj.topics : []
  if (!arr.length) return { is: 'none', topics: [] }
  const allow = new Set(allowedIds)
  const shape = lessonShape(lang, hasImages)
  const out: BatchTopicOutput[] = []
  for (let i = 0; i < arr.length; i++) {
    const item = arr[i]
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue
    const rec = item as Record<string, unknown>
    const id = typeof rec.id === 'string' ? rec.id.trim() : ''
    if (!id || !allow.has(id)) continue
    const isLast = !got.whole && i === arr.length - 1
    const formatted = bySection(shape.write(rec, !isLast).trim())
    const parsed = joinLesson(null, formatted, isLast)
    if (!parsed || !parsed.sections.some(s => s.text.trim())) continue
    out.push({ id, ...parsed })
  }
  if (!out.length) return { is: 'none', topics: [] }
  const complete = got.whole && allowedIds.every(id => out.some(t => t.id === id && !t.missing.length))
  return { is: complete ? 'whole' : 'cut', topics: out }
}

export const batchTopicOrder = (topics: Topic[], selectedIds: string[]) =>
  topics.filter(t => selectedIds.includes(t.id))
