import { isPractice, problemsOf, type Problem } from '../lib/course'
import type { FileRec, Topic } from '../lib/types'

/** Without a topic, Previous and Next follow the sheet. With one, they follow the problems of that topic. */
export const link = (p: Problem, topicId?: string) => `/c/${p.file.courseId}/p/${p.file.id}/${encodeURIComponent(p.marker.id)}${topicId ? '/' + encodeURIComponent(topicId) : ''}`

/** The problems of a topic, sheet by sheet, as its page shows them. */
export function topicProblems(files: FileRec[], topic: Topic): Problem[] {
  const live = files.filter(f => !f.deleted), all = new Map(live.filter(f => f.category === 'exercise' || f.category === 'exam').flatMap(problemsOf).map(p => [p.key, p]))
  const list = [...topic.problems.map(k => all.get(k)).filter((p): p is Problem => !!p), ...live.filter(f => f.topicId === topic.id && isPractice(f)).sort((a, b) => a.order - b.order).flatMap(problemsOf)]
  const sheets = new Map<string, Problem[]>()
  for (const p of list) sheets.set(p.file.id, [...(sheets.get(p.file.id) ?? []), p])
  return [...sheets.values()].flat()
}

/** After the last problem of a list: one that is still open in it, else in a later sheet of the same kind. */
export function openAfter(list: Problem[], problem: Problem, done: Set<string>, files?: FileRec[]): Problem | undefined {
  const f = problem.file
  const later = (files ?? []).filter(x => !x.deleted && !x.replacedBy && x.category === f.category && isPractice(x) === isPractice(f) && x.order > f.order).sort((a, b) => a.order - b.order).flatMap(problemsOf)
  // The whole sheet as a page of its own is no problem that somebody finishes.
  return [...list, ...later].find(p => p.key !== problem.key && !done.has(p.key) && !(p.index < 0 && p.file.markers.length))
}

/** Checks are stored on a scale from 0 to 5. Where the points of the problem are known, they are shown instead, in halves. */
export function inPoints(score: number, points?: number | null): { got: number; of: number } {
  if (!points || points <= 0 || points === 5) return { got: score, of: 5 }
  if (score <= 0) return { got: 0, of: points }
  if (score >= 5) return { got: points, of: points }
  // Rounding never turns a small mistake into full points, or a small part into nothing.
  return { got: Math.min(points - 0.5, Math.max(0.5, Math.round((score / 5) * points * 2) / 2)), of: points }
}

/** The topics whose lecture belongs to a problem, the best one first. `opened`: the topic that the person came from. */
export function lectureTopics(topics: Topic[], problem: Problem, opened?: string): Topic[] {
  const { file, key, index } = problem, has = (t: Topic, k: string) => t.problems.includes(k)
  const own = topics.filter(t => t.id === opened || t.id === file.topicId || has(t, key))
  if (own.length) return own.sort((a, b) => Number(b.id === opened) - Number(a.id === opened))
  // A sheet mostly practises one lecture, so its other problems tell which. An exam mixes them, which would be a guess.
  if (file.category === 'exam' && index >= 0) return topics.filter(t => has(t, `${file.id}/all`))
  const share = (t: Topic) => t.problems.filter(k => k.startsWith(`${file.id}/`)).length
  return topics.filter(share).sort((a, b) => share(b) - share(a))
}
