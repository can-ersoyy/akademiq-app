import * as db from '../../lib/db'
import { byOrder, huesOf } from '../../lib/order'
import { shownOf, type Shown } from '../../lib/translate'
import { useLive } from '../hooks'
import type { Book } from './overview'

export interface Volume extends Book { names: Shown; /** In the language that is shown. */ title: string; hue: number; /** Cards or explained terms to repeat. */ reviewable: boolean }

/** All courses with what the contents and the dashboard say about them, in the order of the person. */
export function useVolumes(account?: string): Volume[] | undefined {
  return useLive(async () => {
    const list = (await db.list('course')).filter(c => !c.deleted).sort(byOrder), hues = huesOf(list.filter(c => !c.archived))
    return Promise.all(list.map(async course => {
      const id = course.id, [files, progress, plan, lessons, terms, names] = await Promise.all([db.list('file', id), db.list('progress', id), db.get('plan', id), db.list('lesson', id), db.list('term', id), shownOf(course)])
      return { course, plan, progress, names, files: files.filter(f => !f.deleted), lessons: new Set(lessons.map(l => l.id.slice(id.length + 1))), reviewable: lessons.some(l => l.cards.length) || terms.length > 0, title: names.title(course, plan), hue: hues.get(id) ?? 0 }
    }))
  }, ['course', 'file', 'progress', 'plan', 'lesson', 'term', 'translation'], [account])
}
