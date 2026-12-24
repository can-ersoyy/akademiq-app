import { isPractice, pretty, problemsOf } from './course'
import { backend } from './backend'
import * as db from './db'
import { shortId } from './importer'
import type { By } from './local'
import { readOutline, type DraftTopic } from './parse'
import { moreHere } from './small'
import { syncSoon } from './sync'
import type { CourseRec, FileRec, Topic } from './types'
import { writeParts } from './writer'

/** Topics that the person puts into a course that exists: typed in, or suggested by an AI and then chosen. */
export interface Wish { /** What the new topics should be about. Empty: whatever the course still lacks. */ focus?: string; count: number }

const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\d+#]+/gu, ' ').trim()
/** True if one of these topics already has this name, apart from capitals and signs. */
export const isThere = (title: string, topics: Pick<Topic, 'title'>[]) => { const k = plain(title); return !!k && topics.some(t => plain(t.title) === k) }

/** What an AI gets to read before it suggests topics. What matters most comes first, because a small model only gets the beginning. */
export function materialForMore(course: Pick<CourseRec, 'info'>, topics: Topic[], files: FileRec[], { focus, count }: Wish, room = 60_000): string {
  const real = files.filter(f => !f.deleted && !f.replacedBy && !f.topicId && f.category !== 'note' && !isPractice(f)).sort((a, b) => a.order - b.order)
  const lectures = real.filter(f => f.category === 'lecture'), sheets = real.filter(f => f.category === 'exercise' || f.category === 'exam')
  const problems = sheets.flatMap(f => problemsOf(f).filter(p => p.index >= 0 && p.marker.title).map(p => `- ${p.marker.title}`))
  return [`Number of new topics: about ${count}`,
    ...(focus?.trim() ? ['', 'WHAT THE STUDENT WANTS:', focus.trim().slice(0, 2000)] : []),
    ...(course.info ? ['', 'NOTES FROM THE STUDENT ABOUT THE COURSE:', course.info.slice(0, 4000)] : []),
    ...(topics.length ? ['', 'TOPICS THAT THE COURSE ALREADY HAS:', ...topics.map(t => `- ${t.title}`), '', 'WHAT THEY COVER:', ...topics.filter(t => t.summary).map(t => `- ${t.title}: ${t.summary}`)] : []),
    ...(lectures.length ? ['', 'LECTURE FILES OF THE COURSE:', ...lectures.map(f => `- ${pretty(f.name)}`)] : []),
    ...(problems.length ? ['', 'PROBLEMS OF THE COURSE:', ...new Set(problems)] : [])].join('\n').slice(0, room)
}

/** Lets an AI suggest topics that the course does not have yet. Nothing is saved. Uses one request. */
export async function suggestMore(course: CourseRec, wish: Wish, by: By): Promise<DraftTopic[]> {
  const [plan, files] = await Promise.all([db.get('plan', course.id), db.list('file', course.id)]), have = plan?.topics ?? []
  const context = materialForMore(course, have, files, wish, by === 'device' ? 3000 : undefined)
  const found = by === 'device' ? await moreHere(course.title, context, wish.count, course.lang) : readOutline((await backend.ai({ mode: 'outline', base: 'more', lang: course.lang, title: course.title, context, labels: [] }, [])).text).topics
  const fresh = found.filter((t, i) => !isThere(t.title, have) && !isThere(t.title, found.slice(0, i)))
  if (!fresh.length) throw new Error('no topics')
  return fresh
}

/** Puts topics at the end of a course, and has them written if wanted. A course without topics gets its first ones. Returns their ids. */
export async function addTopics(course: Pick<CourseRec, 'id'>, drafts: Pick<DraftTopic, 'title' | 'summary' | 'look'>[], write: boolean): Promise<string[]> {
  const added: Topic[] = []
  for (const d of drafts) {
    const title = d.title.replace(/\s+/g, ' ').trim().slice(0, 140)
    // A name of its own, and not the next number: another device or the AI may be adding topics at the same time.
    if (title) added.push({ id: 'u' + (await shortId(crypto.randomUUID())), title, summary: d.summary.trim().slice(0, 400), look: d.look || title, sources: [], problems: [], own: true })
  }
  if (!added.length) return []
  await db.update('plan', course.id, p => {
    const old = p && !(p as { gone?: boolean }).gone ? p : undefined
    // Without a plan no file has found its topic yet, so none of them is known.
    return old ? { ...old, topics: [...old.topics, ...added], at: Date.now() } : { id: course.id, courseId: course.id, topics: added, known: [], model: '', at: Date.now() }
  })
  const ids = added.map(t => t.id)
  if (write) await writeParts(course.id, { topics: ids })
  syncSoon(200)
  return ids
}
