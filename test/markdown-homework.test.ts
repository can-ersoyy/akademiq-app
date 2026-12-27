// Programming courses whose tasks and solutions are README files next to starter code.
import { describe, expect, it } from 'vitest'
import { bestSheet, classify, sheetByFolder, type Sheet } from '../src/lib/classify'
import { startersOf } from '../src/lib/course'
import { matchAll } from '../src/lib/importer'
import type { Category, FileRec } from '../src/lib/types'

const WEEK = '17. Dezember - 23. Dezember'
const TASK = `${WEEK}/Mandatory Homework instead of Reading - TLA+ (VSR Recovery)/09_tla-homework`
const SOL = `${WEEK}/Homework Solution - TLA+(VSR Recovery)/09_tla-homework-solution`
const cat = (path: string) => classify(path, false).category

describe('classify Markdown homework', () => {
  it('knows a README as the task or its solution', () => {
    expect(cat(`${TASK}/README.md`)).toBe('exercise')
    expect(cat(`${SOL}/README.md`)).toBe('solution')
    expect(cat('Homework 3/README')).toBe('exercise')
    expect(cat('Assignment 2.md')).toBe('exercise')
    expect(cat('Exercise 4/solution.md')).toBe('solution')
  })
  it('leaves everything else as it was', () => {
    expect(cat(`${TASK}/VRRecovery.tla`)).toBe('supplement')
    expect(cat(`${SOL}/VRRecovery.tla`)).toBe('supplement')
    expect(cat('Homework 3/template/README.md')).toBe('supplement')
    expect(cat('Lecture 3 solutions.md')).toBe('lecture')
    expect(cat('Project/README.md')).toBe('other')
    expect(cat('Homework 3/data.csv')).toBe('supplement')
  })
})

const rec = (path: string, category: Category): FileRec => {
  const parts = path.split('/'), name = parts.pop()!
  return { id: path, courseId: 'c', path, name, folder: parts.join('/'), order: 0, sha: path, size: 1, mime: name.endsWith('.pdf') ? 'application/pdf' : 'text/plain', category, forId: null, markers: [], bands: [] }
}

describe('linking and starter files', () => {
  it('links solution and code by their folders, and never offers a solution as a starter', () => {
    const files = [`${TASK}/README.md`, `${TASK}/VRRecovery.tla`, `${TASK}/VRRecovery.cfg`, `${SOL}/README.md`, `${SOL}/VRRecovery.tla`, `${WEEK}/Other Homework/01_zig/README.md`].map(p => rec(p, classify(p, false).category))
    matchAll(files)
    const task = files[0]
    expect(files[3].forId).toBe(task.id)
    expect(files[1].forId).toBe(task.id)
    expect(files[2].forId).toBe(task.id)
    expect(startersOf(task, files).map(f => f.path)).toEqual([`${TASK}/VRRecovery.cfg`, `${TASK}/VRRecovery.tla`])
  })
  it('keeps handouts with the PDF sheet when a README lies next to it', () => {
    const sheets: Sheet[] = [rec('ex/Sheet 1.pdf', 'exercise'), rec('ex/README.md', 'exercise')]
    expect(sheetByFolder('ex', sheets)).toBe('ex/Sheet 1.pdf')
    expect(sheetByFolder('ex', sheets.slice(1))).toBe('ex/README.md')
    expect(bestSheet({ name: 'README.md', folder: 'a/x' }, [rec('b/y/README.md', 'exercise')], 'solution')).toBeNull()
  })
})
