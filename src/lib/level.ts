import type { FileRec, Level } from './types'

/*
 * How hard something that AI writes should be. Whoever asks for it chooses, and the choice is kept with what was made,
 * so that it can be shown later. What was made before there was a choice has no level, and shows none.
 */
export const LEVELS: Record<Level, { name: string; about: string; /** What the AI is told. */ ask: string; /** The same for a whole exam. */ exam: string }> = {
  easy: { name: 'Easy', about: 'One idea at a time, to get used to the topic', ask: 'easy, to get used to the topic: one idea at a time, in few steps and with simple numbers', exam: 'clearly easier than a real exam, as a first rehearsal: fewer steps in each problem and simple numbers, one idea at a time' },
  medium: { name: 'Medium', about: 'Like a usual exercise sheet, up to exam level', ask: 'medium, like a usual exercise sheet at a university: in rising order, from a warm-up to the level of a normal exam', exam: 'as hard as the past exams, or like a usual written exam at a university if there are none' },
  hard: { name: 'Hard', about: 'Like the hardest problems of an exam', ask: 'hard, at the level of the hardest problems of a university exam: several ideas have to be combined, and the way is not obvious', exam: 'like the hardest problems of the past exams all through: every problem combines several ideas, and the way is not obvious' },
  advanced: { name: 'Advanced', about: 'Goes beyond the course, with ideas it does not teach', ask: 'advanced, beyond the course: harder than its exams, with ideas that it does not teach, such as generalisations, results of follow-up courses, or links to other fields and to research', exam: 'harder than any exam of the course, and beyond it: with ideas that the course does not teach, such as generalisations, results of follow-up courses, or links to other fields and to research' },
}
export const LEVEL_LIST = Object.keys(LEVELS) as Level[]
/** What is written if nobody chose anything. */
export const USUAL_LEVEL: Level = 'medium'

/** The level of a whole sheet. Without one, or with problems of different levels, it has none. */
export function levelOf(f: Pick<FileRec, 'markers'>): Level | undefined {
  const all = f.markers.filter(m => !m.skip), first = all[0]?.level
  return first && LEVELS[first] && all.every(m => m.level === first) ? first : undefined
}
