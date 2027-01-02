import { isPractice, pretty, problemsOf } from './course'
import { byOrder } from './order'
import type { CourseRec, FileRec, PlanRec, StepsRec, TermRec } from './types'

/*
 * The index and the ranking behind the command palette (Cmd/Ctrl+K). Everything here is pure: the records are read by
 * the caller, so that it can be tested without a browser.
 */

export const SECTIONS = { continue: 'Continue', action: 'Actions', course: 'Courses', topic: 'Topics', problem: 'Problems', file: 'Files', term: 'Explained' } as const
export type Section = keyof typeof SECTIONS

export interface Item {
  id: string
  section: Section
  title: string
  sub?: string
  /** Also searched, but not shown. */
  keywords?: string
  icon: string
  /** The route without the `#`. Missing for an action that only does something. */
  to?: string
  run?: 'theme'
  archived?: boolean
  /** Shown before anything is typed. */
  suggested?: boolean
}
export interface Group { section: Section; name: string; items: Item[] }

const action = (id: string, title: string, icon: string, to: string | undefined, keywords: string, suggested = false): Item => ({ id: 'action:' + id, section: 'action', title, icon, to, keywords, suggested })
export const ACTIONS: Item[] = [
  action('courses', 'Go to Courses', 'home', '/', 'main page start', true),
  action('inbox', 'Go to Inbox', 'link', '/inbox', 'saved links read later', true),
  action('analytics', 'Go to Analytics', 'days', '/analytics', 'statistics progress time', true),
  action('new-topic', 'New course from a topic', 'plus', '/new/topic', 'create add subject ai', true),
  action('new-book', 'New course from a book', 'book', '/new/book', 'create add pdf textbook', true),
  action('new-site', 'New course from a course website', 'globe', '/new/site', 'create add url pdf slides exercises find web page', true),
  action('new-link', 'New course from a link', 'link', '/new/link', 'create add youtube video paper arxiv web', true),
  action('new', 'Create a course manually', 'file', '/new', 'new add upload zip moodle files', true),
  action('settings', 'Go to Settings', 'gear', '/settings', 'account preferences options', true),
  { ...action('theme', 'Switch between light and dark', 'moon', undefined, 'theme look mode night', true), run: 'theme' },
]

export interface Records { courses: CourseRec[]; plans: PlanRec[]; steps: StepsRec[]; files: FileRec[]; terms: TermRec[] }

const enc = encodeURIComponent

/** The small-bite lesson that was left in the middle most recently. */
function unfinished(steps: StepsRec[], topics: Map<string, { title: string; course: CourseRec }>): Item[] {
  const last = steps.filter(s => s.place && !s.place.done && !topics.get(`${s.courseId}/${s.topicId}`)?.course.archived && topics.has(`${s.courseId}/${s.topicId}`))
    .sort((a, b) => b.place!.at - a.place!.at)[0]
  if (!last) return []
  const t = topics.get(`${last.courseId}/${last.topicId}`)!, n = Number(last.id.slice(last.id.lastIndexOf('/') + 1))
  return [{ id: 'continue:' + last.id, section: 'continue', title: `Continue small bite: ${last.title}`, sub: `${t.title} · ${t.course.title}`, keywords: 'resume learn lesson', icon: 'play',
    to: `/c/${last.courseId}/learn/${enc(last.topicId)}${Number.isInteger(n) ? `/${n + 1}` : ''}`, suggested: true }]
}

/** Everything that can be jumped to. Deleted courses and what belongs to them are left out. */
export function buildItems(r: Records): Item[] {
  const courses = r.courses.filter(c => !c.deleted).sort((a, b) => Number(!!a.archived) - Number(!!b.archived) || byOrder(a, b))
  const byId = new Map(courses.map(c => [c.id, c]))
  const out: Item[] = []
  const of = (c: CourseRec) => ({ archived: !!c.archived, sub: c.archived ? `${c.title} · archived` : c.title })
  for (const c of courses) out.push({ id: 'course:' + c.id, section: 'course', title: c.title, sub: c.archived ? 'Archived' : undefined, icon: 'book', to: `/c/${c.id}`, archived: !!c.archived, suggested: !c.archived })

  const withSteps = new Set(r.steps.map(s => `${s.courseId}/${s.topicId}`))
  const topics = new Map<string, { title: string; course: CourseRec }>()
  for (const p of r.plans) {
    const c = byId.get(p.courseId)
    if (!c) continue
    for (const t of p.topics) {
      const key = `${c.id}/${t.id}`
      topics.set(key, { title: t.title, course: c })
      out.push({ id: 'topic:' + key, section: 'topic', title: t.title, ...of(c), icon: 'bulb', to: `/c/${c.id}/t/${enc(t.id)}` })
      if (withSteps.has(key)) out.push({ id: 'bite:' + key, section: 'topic', title: `Small bite: ${t.title}`, ...of(c), keywords: 'learn step by step', icon: 'layers', to: `/c/${c.id}/learn/${enc(t.id)}` })
    }
  }
  out.push(...unfinished(r.steps, topics))

  const problems = new Map<string, string>()
  for (const f of r.files) {
    const c = byId.get(f.courseId)
    if (!c || f.deleted || f.replacedBy || f.category === 'note') continue
    // Practice problems have no pages, so there is no file to open: only their problems.
    if (!isPractice(f)) out.push({ id: `file:${c.id}/${f.id}`, section: 'file', title: pretty(f.name), ...of(c), keywords: `${f.name} ${f.category} ${f.folder}`, icon: 'file', to: `/c/${c.id}/f/${f.id}` })
    if (f.category !== 'exercise' && f.category !== 'exam') continue
    for (const p of problemsOf(f)) {
      if (p.index < 0) continue
      const title = `${p.marker.label} ${p.marker.title}`.trim() || `Problem ${p.index + 1}`, to = `/c/${c.id}/p/${f.id}/${enc(p.marker.id)}`
      problems.set(`${c.id}/${p.key}`, to)
      out.push({ id: `problem:${c.id}/${p.key}`, section: 'problem', title, archived: !!c.archived, sub: `${pretty(f.name)} · ${of(c).sub}`, keywords: f.name, icon: 'pen', to })
    }
  }

  const seen = new Set<string>()
  for (const t of r.terms) {
    const c = byId.get(t.courseId), once = `${t.courseId} ${t.term.toLowerCase()}`
    if (!c || t.simpler || seen.has(once)) continue
    seen.add(once)
    // The place says which text it is in: "course/topic/part#0" or "file/marker/tab#0". Others lead to the course.
    const [a, b] = t.place.split('/')
    const to = a === c.id && topics.has(`${a}/${b}`) ? `/c/${c.id}/t/${enc(b)}` : problems.get(`${c.id}/${a}/${b}`) ?? `/c/${c.id}`
    out.push({ id: 'term:' + t.id, section: 'term', title: t.term, ...of(c), icon: 'spark', to })
  }
  return [...out, ...ACTIONS]
}

// Ranking ---------------------------------------------------------------------

/** Without capitals and accents, so that "ubung" finds "Übung". */
export const fold = (s: string) => s.toLowerCase().normalize('NFD').replace(/\p{M}/gu, '').replace(/ß/g, 'ss')

function subsequence(needle: string, text: string) {
  let i = 0
  for (const ch of text) if (ch === needle[i]) i++
  return i === needle.length
}
function inTitle(word: string, title: string): number {
  if (title === word) return 100
  if (title.startsWith(word)) return 80
  const at = title.indexOf(word)
  if (at < 0) return 0
  // Also a later place may be the start of a word.
  for (let i = at; i >= 0; i = title.indexOf(word, i + 1)) if (!/[\p{L}\p{N}]/u.test(title[i - 1])) return 60
  return 40
}

/** How well an item fits. 0: not at all. Every word of the query has to be found somewhere. */
export function score(item: Item, query: string): number {
  const words = fold(query).split(/\s+/).filter(Boolean)
  if (!words.length) return 0
  const title = fold(item.title), sub = fold(item.sub ?? ''), keys = fold(item.keywords ?? '')
  let sum = 0
  for (const w of words) {
    // Letters in order, but not side by side, only count for longer words and short titles.
    const s = inTitle(w, title) || (keys.includes(w) ? 25 : 0) || (sub.includes(w) ? 20 : 0) || (w.length >= 3 && title.length <= 60 && subsequence(w, title) ? 8 : 0)
    if (!s) return 0
    sum += s
  }
  return sum / words.length + (item.section === 'continue' ? 15 : item.section === 'action' ? 4 : item.section === 'course' ? 3 : 0) - (item.archived ? 10 : 0)
}

const ORDER = Object.keys(SECTIONS) as Section[]
const group = (section: Section, items: Item[]): Group => ({ section, name: SECTIONS[section], items })

/**
 * The groups to show. Without a query: what to continue, the suggested actions and the first courses. With one: the
 * best matches of every section, and the section with the best match comes first.
 */
export function search(items: Item[], query: string, most = 6): Group[] {
  if (!query.trim()) return (['continue', 'action', 'course'] as const).flatMap(section => {
    const list = items.filter(i => i.section === section && i.suggested)
    return list.length ? [group(section, section === 'course' ? list.slice(0, 5) : list)] : []
  })
  const hits = items.map(item => ({ item, s: score(item, query) })).filter(h => h.s > 0).sort((a, b) => b.s - a.s)
  const found = ORDER.map(section => ({ section, list: hits.filter(h => h.item.section === section).slice(0, most) })).filter(g => g.list.length)
  return found.sort((a, b) => b.list[0].s - a.list[0].s).map(g => group(g.section, g.list.map(h => h.item)))
}

/** The next place of the highlight, going around at both ends. */
export const move = (at: number, by: number, length: number) => (length ? (at + by + length) % length : 0)

/** Cmd+K or Ctrl+K, without further keys. */
export const isShortcut = (e: { key: string; metaKey: boolean; ctrlKey: boolean; altKey: boolean; shiftKey: boolean; repeat?: boolean; isComposing?: boolean }) =>
  e.key.toLowerCase() === 'k' && e.metaKey !== e.ctrlKey && !e.altKey && !e.shiftKey && !e.repeat && !e.isComposing
