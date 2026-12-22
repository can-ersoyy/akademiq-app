import * as db from './db'
import { isOn, pauseTranslating, stopWriting } from './writer'
import { syncSoon } from './sync'
import { waiting } from './translate'

/** Puts a course into the archive or brings it back. Nothing of it is changed or deleted. */
export async function archive(courseId: string, on: boolean): Promise<void> {
  // 0 and not a missing value, so that bringing it back also wins on other devices.
  await db.update('course', courseId, c => ({ ...c!, archived: on ? Date.now() : 0 }))
  if (on) {
    if (await isOn(courseId)) await stopWriting(courseId)
    for (let w = await waiting(courseId); w; w = await waiting(courseId)) await pauseTranslating(courseId, w[0])
  }
  syncSoon()
}
