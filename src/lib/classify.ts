import type { Category } from './types'

/** Lower case, umlauts spelled out, separators as spaces. */
export function norm(s: string): string {
  return s.normalize('NFC').toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .replace(/[_\-.,;:()[\]+&/\\]+/g, ' ').replace(/\s+/g, ' ').trim()
}

const SOLUTION = /(loesung|losung|solution|\bsolved\b|muster ?l|\blsg\b|\bsol\b|\banswers?\b|\bkey\b)/
const HINT = /(loesungshinweis|loesungstipp|\bhints?\b|\btipps?\b)/
const EXAM = /(klausur|pruefung(?!s(info|anmeld|ordnung|termin))|\bexams?\b|endterm|midterm|\bretake\b|\bfinals?\b)/
const EXERCISE = /(uebung|\bexercises?\b|blatt\b|\bsheets?\b|aufgabe|homework|hausaufg|tutori|assignment|problem ?set|\bserie\b|worksheet|\bhw ?\d|\bps ?\d)/
const LECTURE = /(vorlesung|lecture|folien|slides?\b|skript|\bscript\b|manuskript|chapter|kapitel|\bvl ?\d)/
const HANDOUT = /(beiblatt|beiblaetter|anlage|attachment|appendix|notebook|helper|template|vorlage|\bcode\b)/
const NOTES = /(annotated|\bnotes?\b|notizen|mitschrift|anschrieb)/
const INFO = /(ankuendigung|announcement|informations|\binfos?\b|organi[sz]ation|syllabus|formelsammlung|formula|tabelle|\btables?\b|cheat ?sheet|anmeldung|zeitplan|schedule|literatur)/

const MARKDOWN = /(^readme(\.(md|markdown|txt))?|\.(md|markdown))$/i
/** A README or other Markdown file: in programming courses, the task or its solution can be one. */
export const isMarkdown = (name: string) => MARKDOWN.test(name)
/** The file or one of its folders is named like a solution. */
export const solutionPath = (path: string) => SOLUTION.test(norm(path))

export const lectureFolder = (folder: string) => { const f = norm(folder); return LECTURE.test(f) && !EXERCISE.test(f) && !SOLUTION.test(f) && !EXAM.test(f) }

export interface Guess { category: Category; sure: boolean }

/** Sorts one file by its name first, then by its folders, nearest first. */
export function classify(path: string, isPdf: boolean, look?: { landscape: boolean; text: string }): Guess {
  const parts = path.split('/'), file = parts[parts.length - 1]
  const name = norm(parts.pop()!.replace(/\.[a-z0-9]{1,5}$/i, ''))
  const folders = parts.reverse().map(norm)

  if (!isPdf) {
    const all = [name, ...folders].join(' | ')
    if (LECTURE.test(name) && !EXERCISE.test(name)) return { category: 'lecture', sure: true }
    if (isMarkdown(file) && !LECTURE.test(name)) {
      if (SOLUTION.test(all)) return { category: 'solution', sure: true }
      if (EXERCISE.test(all) && !HANDOUT.test(all)) return { category: 'exercise', sure: true }
    }
    if (EXERCISE.test(all) || HANDOUT.test(all)) return { category: 'supplement', sure: true }
    return { category: LECTURE.test(folders[0] ?? '') ? 'lecture' : 'other', sure: true }
  }

  const byWords = (s: string): Category | null => {
    if (HINT.test(s)) return 'hint'
    if (SOLUTION.test(s)) return 'solution'
    if (INFO.test(s)) return 'other'
    if (HANDOUT.test(s)) return 'supplement'
    if (EXAM.test(s)) return 'exam'
    if (NOTES.test(s)) return EXERCISE.test(s) ? 'supplement' : 'lecture'
    if (EXERCISE.test(s)) return 'exercise'
    if (LECTURE.test(s)) return 'lecture'
    return null
  }

  const own = byWords(name)
  if (own) {
    // A handout inside a lecture folder is lecture material, not part of a sheet.
    if (own === 'supplement' && LECTURE.test(folders.join(' ')) && !EXERCISE.test(name)) return { category: 'lecture', sure: true }
    return { category: own, sure: true }
  }
  for (const f of folders) {
    const c = byWords(f)
    if (c === 'solution' || c === 'hint' || c === 'exam' || c === 'exercise' || c === 'lecture') return { category: c, sure: true }
    if (c === 'supplement') return { category: LECTURE.test(f) || folders.some(x => LECTURE.test(x)) ? 'lecture' : 'supplement', sure: true }
  }
  if (look) {
    if (look.landscape) return { category: 'lecture', sure: true }
    const c = byWords(norm(look.text.slice(0, 400)))
    if (c && c !== 'supplement') return { category: c, sure: false }
  }
  return { category: 'other', sure: false }
}

const KIND_WORDS: [RegExp, string][] = [
  [/zusatz ?uebung(?:sblatt)?|extra exercise|bonus (?:exercise|sheet)/g, 'zusatz'],
  [/hausaufgaben? ?(?:tutorium|uebung|blatt)?|homework|\bhw\b|\bha\b/g, 'homework'],
  [/probe ?klausur|mock exam|sample exam/g, 'mock'],
  [/tutori(?:um|al)(?:sblatt)?/g, 'tutorial'],
  [/uebungs? ?(?:blatt|serie)?|exercises?(?: sheet)?|problem ?set|assignment|worksheet|\bserie\b|\bsheet\b|\bblatt\b|aufgabenblatt/g, 'exercise'],
  [/alt ?klausur|klausur|pruefung|\bexam\b|endterm|midterm|final/g, 'exam'],
]
const ROLE_WORDS = /\b(angabe|aufgabenstellung|loesungshinweise?|loesung(?:en)?|musterloesung(?:en)?|solutions?|answers?|sol|lsg|hints?|beiblatt|notebooks?|in class|inclass|material(?:ien)?|zu[rm]?|und|and|der|die|das|the|pdf|incl)\b/g
const SEMESTER = /\b(ss|ws|sose|wise|summer|winter)\s?(?:20)?(\d{2})(?:\s?(?:20)?(\d{2}))?\b/

export interface Key { kinds: Set<string>; semester: string | null; words: Set<string> }

/** What identifies a sheet, apart from its role: its kind and number, its semester and its topic words. */
export function keyOf(name: string): Key {
  let s = norm(name.replace(/\.[a-z0-9]{1,5}$/i, '')).replace(/([a-z])(\d)/g, '$1 $2').replace(/(\d)([a-z])/g, '$1 $2')
  let semester: string | null = null
  const sem = SEMESTER.exec(s)
  if (sem) {
    const season = /^(ss|sose|summer)/.test(sem[1]) ? 'ss' : 'ws'
    semester = season + sem[2]
    s = s.replace(sem[0], ' ')
  }
  s = s.replace(/\blp \d+\b/g, ' ')
  const kinds = new Set<string>()
  for (const [re, kind] of KIND_WORDS) {
    s = s.replace(re, ` #${kind} `)
  }
  s = s.replace(/\s+/g, ' ')
  for (const m of s.matchAll(/#(\w+)(?: (?:#\w+|nr|no|number|nummer))* 0*(\d+|[a-z]{1,2})\b/g)) kinds.add(`${m[1]} ${m[2]}`)
  const words = new Set(s.replace(/#\w+/g, ' ').replace(ROLE_WORDS, ' ').split(' ').filter(w => w.length > 1 || /\d/.test(w)).map(w => w.replace(/^0+(?=\d)/, '')))
  return { kinds, semester, words }
}

export interface Sheet { id: string; name: string; folder: string; category: Category }

/** "README" says nothing about which sheet it is, so its folder speaks for it. */
const telling = (f: { name: string; folder: string }) => (/^readme(\.[a-z]+)?$/i.test(f.name) && f.folder ? f.folder.split('/').pop()! : f.name)

/** The sheet or exam that a solution, hint or handout most likely belongs to. */
export function bestSheet(file: { name: string; folder: string }, sheets: Sheet[], role: Category): { id: string; score: number } | null {
  const k = keyOf(telling(file))
  let best: { id: string; score: number } | null = null
  let second = 0
  for (const s of sheets) {
    const q = keyOf(telling(s))
    let score = 0
    const shared = [...k.kinds].filter(x => q.kinds.has(x)).length
    if (shared) score += 6
    else if (k.kinds.size && q.kinds.size) continue
    if (k.semester && q.semester) { if (k.semester !== q.semester) continue; score += 5 }
    const nums = (x: Set<string>) => [...x].filter(w => /^\d+$/.test(w))
    const kn = nums(k.words), qn = nums(q.words)
    if (!shared && !k.semester && kn.length && qn.length && !kn.some(n => qn.includes(n))) continue
    const inter = [...k.words].filter(w => q.words.has(w)).length
    const union = new Set([...k.words, ...q.words]).size
    score += union ? 4 * inter / union : 0
    if (file.folder === s.folder) score += 1.5
    else if (file.folder.split('/')[0] === s.folder.split('/')[0]) score += 0.75
    if (!best || score > best.score) { second = best?.score ?? 0; best = { id: s.id, score } }
    else if (score > second) second = score
  }
  const need = role === 'supplement' ? 6 : 3
  if (!best || best.score < need || best.score - second < 0.2) return null
  return best
}

/** For handouts without a telling name: the only sheet in the same folder, or in one above it. */
export function sheetByFolder(folder: string, sheets: Sheet[]): string | null {
  for (let f = folder; f.includes('/') || f; f = f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '') {
    const all = sheets.filter(s => s.folder === f), papers = all.filter(s => !isMarkdown(s.name))
    // A README next to a PDF sheet must not leave the handouts of that sheet without one.
    const here = papers.length ? papers : all
    if (here.length) return here.length === 1 ? here[0].id : null
  }
  return null
}

/** Rough language guess, for the AI answer and the course label. */
export function guessLang(text: string): 'de' | 'en' {
  const t = ` ${text.toLowerCase()} `
  const n = (re: RegExp) => (t.match(re) ?? []).length
  return n(/ (der|die|das|und|ist|sie|eine?|mit|für|auf|von) /g) > n(/ (the|and|is|of|a|with|for|on|that|you) /g) ? 'de' : 'en'
}
