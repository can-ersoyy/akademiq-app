import { isPractice } from './course'
import type { FileRec, PlanRec } from './types'

/** The parts of a course, in the order they are shown. The id is the end of the address. */
export const PARTS = [['', 'Topics'], ['map', 'Map'], ['review', 'Review'], ['exercises', 'Exercises'], ['exams', 'Past exams'], ['forensics', 'Exam forensics'], ['notebooks', 'Notebooks'], ['files', 'Source files'], ['sort', 'Sorting']] as const

export const isLoose = (f: FileRec) => f.category === 'other' || (f.category === 'supplement' && !f.forId)
/** Whether a course has anything to show in a part. `files`: without deleted ones and notes. `reviewable`: there are cards or explained terms. */
export function hasPart(part: string, { files, plan, reviewable }: { files: FileRec[]; plan?: PlanRec; reviewable: boolean }): boolean {
  const live = files.filter(f => !f.replacedBy), of = (c: string) => live.some(f => f.category === c)
  switch (part) {
    case '': case 'map': return !!plan
    case 'review': return reviewable
    case 'exercises': return of('exercise')
    case 'exams': return of('exam')
    case 'notebooks': return true
    case 'forensics': return !!live.length || !!plan
    case 'files': return live.some(f => isLoose(f) || f.category === 'lecture')
    default: return live.some(f => !isPractice(f)) || !plan
  }
}
/** The part that opens for an address. Without the one that was asked for, the first that has something. */
export const openPart = (asked: string, has: (part: string) => boolean): string => (has(asked) ? asked : ['exercises', 'exams', 'files', 'sort'].find(has)!)
