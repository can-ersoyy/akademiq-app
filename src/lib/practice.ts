import { backend } from './backend'
import { isPractice, PRACTICE, problemsOf } from './course'
import * as db from './db'
import { newId } from '../pen/ink'
import { readPractice } from './parse'
import { BLOCK } from './visuals'
import { syncSoon } from './sync'
import type { CourseRec, FileRec, Topic, TypesetRec } from './types'

export type Hardness = 'easy' | 'mixed' | 'hard'
const HOW: Record<Hardness, string> = { easy: 'easy, to get used to the topic', mixed: 'from easy to exam level, in rising order', hard: 'at the level of the hardest problems of a university exam' }

/** The set that the writer makes by itself has a fixed name, so two devices never make it twice. */
export const firstSet = (topic: Topic, courseId: string) => `q${courseId}-${topic.id}`

/** Lets the AI write practice problems with solutions for one topic. Uses one request. */
export async function writePractice(course: CourseRec, topic: Topic, how: Hardness = 'mixed', count = 5): Promise<void> {
  const [lesson, files, typeset] = await Promise.all([db.get('lesson', `${course.id}/${topic.id}`), db.list('file', course.id), db.list('typeset', course.id)])
  const texts = new Map(typeset.map(t => [t.id, t.text])), own = files.filter(f => f.topicId === topic.id && isPractice(f))
  const old = [...topic.problems, ...own.filter(f => !f.deleted).flatMap(f => problemsOf(f).map(p => p.key))].flatMap(k => texts.get(k)?.replace(/\s+/g, ' ').slice(0, 350) ?? []).slice(0, 30)
  const context = [`Number of problems: ${count}`, `Difficulty: ${HOW[how]}`, ...(course.info ? ['NOTES FROM THE STUDENT ABOUT THE COURSE:', course.info] : []), '', 'WHAT THE TOPIC IS ABOUT:', topic.summary, '',
    ...(lesson ? ['THE CHAPTER:', lesson.sections.map(s => s.text).join('\n\n').replace(/!\[[^\]]*\]\(fig:[^)]*\)/g, '').replace(BLOCK, '').slice(0, 40_000)] : []),
    ...(old.length ? ['', 'PROBLEMS THAT ALREADY EXIST:', ...old.map(t => `- ${t}`)] : [])].join('\n')
  const r = await backend.ai({ mode: 'practice', lang: course.lang, title: topic.title, context, labels: [] }, [])
  const made = readPractice(r.text, r.cut)
  if (!made.length) throw new Error('no problems')
  // Looked up again, because another set may have been made while the AI was thinking.
  const now = await db.list('file', course.id), first = firstSet(topic, course.id), id = now.some(f => f.id === first) ? `q${newId()}` : first, sha = `practice-${id}`, n = now.filter(f => f.topicId === topic.id && isPractice(f)).length + 1
  const file: FileRec = {
    id, courseId: course.id, path: `practice/${id}`, name: `${topic.title}${n > 1 ? ` (${n})` : ''}`, folder: course.lang === 'de' ? 'Übungen von AI' : 'AI practice', order: 1e6 + now.length, sha, size: 0, mime: PRACTICE,
    category: 'exercise', forId: null, sortedByHand: true, topicId: topic.id, bands: [],
    markers: made.map((p, i) => ({ id: `${i + 1}`, label: `${i + 1}`, title: p.title, points: p.points, page: 1, y: 0 })),
  }
  await db.put('typeset', ...made.map((p, i): TypesetRec => ({ id: `${id}/${i + 1}`, courseId: course.id, sha, solutionSha: 'ai', text: p.text, solution: p.solution, images: [], doubt: false, model: r.model, at: Date.now() })))
  await db.put('file', file)
  syncSoon()
}
export async function dropPractice(file: FileRec) { await db.update('file', file.id, f => ({ ...f!, deleted: true })); syncSoon() }
