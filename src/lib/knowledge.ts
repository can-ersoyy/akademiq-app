import dagre from '@dagrejs/dagre'
import { dayOf } from './clock'
import { isPractice, problemsOf } from './course'
import { counted } from './exam'
import { idOf } from './review'
import type { AttemptRec, CheckRec, DailyRec, FileRec, LessonRec, PlanRec, ProgressRec, QuizRec, ReviewRec, Topic } from './types'

/*
 * The map of a course: which topic builds on which, and how well each one is known. No AI: only what the course and the
 * work of the person already say.
 */

/** set: chosen by the person. link: found in the topics themselves. order: only the next one in the course. */
export interface Edge { from: string; to: string; why: 'set' | 'link' | 'order' }

const words = (s: string) => s.toLowerCase().replace(/[^\p{L}\d+#]+/gu, ' ').trim()
/** Words of titles that say nothing about the content. */
const EMPTY = new Set('about advanced analysis application applications approach basic basics between chapter concept concepts course definition definitions example examples exercise exercises first foundations fundamental fundamentals further general introduction introductory lecture method methods model models overview principles problem problems properties second simple special summary system systems theory their topics using with without anwendung anwendungen begriffe beispiele definitionen eigenschaften einführung einleitung grundbegriffe grundlagen kapitel methode methoden modelle probleme systeme theorie überblick übungen vorlesung wiederholung zusammenfassung zwischen'.split(' '))
/** The same word, apart from a short ending: integral and integrals. */
const alike = (a: string, b: string) => { const [s, l] = a.length < b.length ? [a, b] : [b, a]; return l.length - s.length <= 2 && l.startsWith(s) }

/** Earlier topics that a topic seems to build on, surest first: its text names them, they share a problem, or a telling word of the title. */
function guess(topics: Topic[]): string[][] {
  const seen = topics.map(t => ({ title: words(t.title), text: ` ${words(`${t.title} ${t.summary}`)} `, keys: [...new Set(words(t.title).split(' '))].filter(w => w.length >= 5 && !EMPTY.has(w)), problems: new Set(t.problems) }))
  // A word that is in many titles is the subject of the course, and links nothing.
  const often = (w: string) => seen.filter(s => s.keys.some(k => alike(k, w))).length > Math.max(3, topics.length / 4)
  const telling = seen.map(s => s.keys.filter(w => !often(w)))
  return topics.map((_, i) => {
    const found: { id: string; sure: number; at: number }[] = []
    for (let j = 0; j < i; j++) {
      const a = seen[j], b = seen[i]
      const sure = a.title.length >= 4 && b.text.includes(` ${a.title} `) ? 3 : [...a.problems].some(k => b.problems.has(k)) ? 2 : telling[j].some(w => telling[i].some(x => alike(w, x))) ? 1 : 0
      if (sure) found.push({ id: topics[j].id, sure, at: j })
    }
    return found.sort((a, b) => b.sure - a.sure || b.at - a.at).slice(0, 3).map(f => f.id)
  })
}

/** Everything that can be reached from a topic along the edges, without the topic itself. */
function after(edges: Pick<Edge, 'from' | 'to'>[], id: string): Set<string> {
  const next = new Map<string, string[]>(), out = new Set<string>(), todo = [id]
  for (const e of edges) next.set(e.from, [...(next.get(e.from) ?? []), e.to])
  while (todo.length) for (const n of next.get(todo.pop()!) ?? []) if (!out.has(n)) { out.add(n); todo.push(n) }
  return out
}

/** The edges of the map. They never form a circle, whatever two devices made of the chosen ones. */
export function edgesOf(topics: Topic[]): Edge[] {
  const ids = new Set(topics.map(t => t.id)), found = guess(topics), out: Edge[] = []
  const add = (from: string, to: string, why: Edge['why']) => { if (from === to || !ids.has(from) || out.some(e => e.from === from && e.to === to) || after(out, to).has(from)) return false; out.push({ from, to, why }); return true }
  // What the person chose comes first, so a guess has to give way to it.
  for (const t of topics) for (const n of t.needs ?? []) add(n, t.id, 'set')
  topics.forEach((t, i) => {
    if (t.needs || !i) return
    if (!found[i].map(n => add(n, t.id, 'link')).some(Boolean)) add(topics[i - 1].id, t.id, 'order')
  })
  // A guess that only shortens a longer way makes the map harder to read.
  return out.filter(e => e.why === 'set' || !out.some(m => m !== e && m.from === e.from && after(out, m.to).has(e.to)))
}

/** Topics that cannot come before this one, because the person chose that they build on it. */
export const laterThan = (topics: Topic[], id: string) => after(topics.flatMap(t => (t.needs ?? []).map(from => ({ from, to: t.id }))), id)

/** Keeps what a topic builds on. undefined: it is guessed again. */
export const withNeeds = (plan: PlanRec, id: string, needs: string[] | undefined): PlanRec => ({ ...plan, at: Date.now(), topics: plan.topics.map(t => { if (t.id !== id) return t; const { needs: _, ...rest } = t; return needs ? { ...rest, needs } : rest }) })

export type Status = 'new' | 'going' | 'review' | 'mastered'
export interface Mastery { status: Status; /** Problems, or without any the questions of the topic. */ done: number; all: number; /** Questions that are due today. */ due: number; /** Average of the newest checks, out of 5. */ score: number | null; /** The newest quizzes, from 0 to 1. */ quiz: number | null }
export interface Work { files: FileRec[]; progress: ProgressRec[]; checks: CheckRec[]; attempts: AttemptRec[]; lessons: LessonRec[]; reviews: ReviewRec[]; quizzes: QuizRec[]; daily?: DailyRec }

const average = (l: number[]) => (l.length ? l.reduce((a, b) => a + b, 0) / l.length : null)

/** How well each topic is known. Problems count most. A topic without any is known by its questions or a quiz. */
export function masteryOf(plan: PlanRec, w: Work, now = new Date()): Map<string, Mastery> {
  const today = dayOf(now), status = new Map(w.progress.map(p => [p.id, p.status])), reviews = new Map(w.reviews.map(r => [r.id, r])), newest = new Map<string, CheckRec>()
  for (const c of counted(w.checks, w.attempts)) if ((newest.get(c.problemId)?.at ?? 0) < c.at) newest.set(c.problemId, c)
  const problems = w.files.filter(f => !f.deleted && !f.replacedBy && (f.category === 'exercise' || f.category === 'exam')).flatMap(problemsOf), known = new Set(problems.map(p => p.key))
  return new Map(plan.topics.map(t => {
    const keys = [...new Set([...t.problems.filter(k => known.has(k)), ...problems.filter(p => p.file.topicId === t.id && isPractice(p.file)).map(p => p.key)])]
    const id = `${plan.courseId}/${t.id}`, cards = w.lessons.find(l => l.id === id)?.cards.map((_, i) => reviews.get(idOf.card(id, i))) ?? []
    const score = average(keys.flatMap(k => newest.get(k)?.score ?? [])), quiz = average(w.quizzes.filter(q => !q.deleted && q.topicId === t.id).flatMap(q => { const last = q.tries.at(-1); return last?.of ? last.right / last.of : [] }))
    const solved = keys.filter(k => status.get(k) === 'done').length, due = cards.filter(r => r && r.due <= today).length
    // Remembered twice in a row: the first time can be luck.
    const [done, all] = keys.length ? [solved, keys.length] : [cards.filter(r => r && r.n >= 2).length, cards.length]
    const begun = keys.some(k => (status.get(k) ?? 'open') !== 'open') || score !== null || quiz !== null || cards.some(Boolean) || !!w.daily?.revised[t.id] || !!w.daily?.ticked['topic ' + t.id]
    // The same limit as for the weak spots in the analytics.
    const weak = (score !== null && score <= 3) || (quiz !== null && quiz < 0.6) || due > 0
    const mastered = (all > 0 && done === all) || (!keys.length && quiz !== null && quiz >= 0.8)
    return [t.id, { status: !begun ? 'new' : weak ? 'review' : mastered ? 'mastered' : 'going', done, all, due, score, quiz }]
  }))
}

export const NODE = { w: 208, h: 96 }
export interface Layout { w: number; h: number; nodes: Map<string, { x: number; y: number }>; edges: (Edge & { points: { x: number; y: number }[] })[] }
/** Places the topics so that everything follows what it builds on. x and y are the middle of a topic. */
export function layoutOf(topics: Pick<Topic, 'id'>[], edges: Edge[], down: boolean): Layout {
  if (!topics.length) return { w: 0, h: 0, nodes: new Map(), edges: [] }
  const g = new dagre.graphlib.Graph()
  g.setGraph({ rankdir: down ? 'TB' : 'LR', nodesep: 24, ranksep: 56, marginx: 8, marginy: 8 }); g.setDefaultEdgeLabel(() => ({}))
  for (const t of topics) g.setNode(t.id, { width: NODE.w, height: NODE.h })
  for (const e of edges) g.setEdge(e.from, e.to, {})
  dagre.layout(g)
  const size = g.graph() as { width?: number; height?: number }
  return { w: size.width ?? 0, h: size.height ?? 0, nodes: new Map(topics.map(t => { const { x, y } = g.node(t.id) as { x: number; y: number }; return [t.id, { x, y }] })),
    edges: edges.map(e => ({ ...e, points: (g.edge(e.from, e.to) as { points: { x: number; y: number }[] }).points })) }
}

/** What part of the map is seen: a point p of it is at p * k + (x, y). */
export interface View { x: number; y: number; k: number }
type Size = { w: number; h: number }
export const ZOOM = { min: 0.15, max: 2 }
/** Smaller than this, titles cannot be read. */
const READABLE = 0.6
const EDGE = 16

/** The whole map, in the middle. */
export function wholeView(map: Size, box: Size): View {
  const k = Math.max(ZOOM.min, Math.min(1, (box.w - 2 * EDGE) / (map.w || 1), (box.h - 2 * EDGE) / (map.h || 1)))
  return { k, x: (box.w - map.w * k) / 2, y: (box.h - map.h * k) / 2 }
}
/** The whole map if its titles can then be read, otherwise the part around one topic. */
export function firstView(map: Layout, box: Size, focus?: string): View {
  const whole = wholeView(map, box), at = map.nodes.get(focus ?? '')
  if (whole.k >= READABLE || !at) return whole
  const k = 0.85, place = (p: number, all: number, room: number) => (all * k + 2 * EDGE <= room ? (room - all * k) / 2 : Math.min(EDGE, Math.max(room - EDGE - all * k, room / 2 - p * k)))
  return { k, x: place(at.x, map.w, box.w), y: place(at.y, map.h, box.h) }
}
/** Changes the size, while the point under the finger or the pointer stays where it is. */
export function zoomAt(v: View, to: number, x: number, y: number): View {
  const k = Math.max(ZOOM.min, Math.min(ZOOM.max, to)), f = k / v.k
  return { k, x: x - (x - v.x) * f, y: y - (y - v.y) * f }
}
/** A piece of the map always stays in sight. */
export function held(v: View, map: Size, box: Size, left = 80): View {
  const one = (p: number, size: number, room: number) => Math.min(room - Math.min(left, room / 2), Math.max(Math.min(left, room / 2) - size, p))
  return { k: v.k, x: one(v.x, map.w * v.k, box.w), y: one(v.y, map.h * v.k, box.h) }
}
/** Moves only as far as needed to see a whole topic. `below` is covered at the lower edge. */
export function toNode(v: View, at: { x: number; y: number }, box: Size, below = 0): View {
  const one = (p: number, c: number, size: number, room: number) => { const a = p + (c - size / 2) * v.k, b = p + (c + size / 2) * v.k, over = Math.max(0, b - (room - EDGE)); return a - over < EDGE ? p + EDGE - a : p - over }
  return { k: v.k, x: one(v.x, at.x, NODE.w, box.w), y: one(v.y, at.y, NODE.h, box.h - below) }
}
