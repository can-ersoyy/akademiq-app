// Programming exercises: what the AI is told and gets to see when code is checked or a hint is asked for.
import { describe, expect, it } from 'vitest'
import { hasCode, MOST_CODE, MOST_CODE_OUT, piecesOf, prompt, type Ask } from '../worker/prompts'

const ask = (more: Partial<Ask> = {}): Ask => ({ mode: 'check', lang: 'en', title: 'Sum a list', labels: ['PROBLEM STATEMENT'], ...more })
const code = 'def total(xs):\n    s = 0\n    for x in xs:\n        s = x\n    return s\n'
const texts = (a: Ask) => piecesOf(a, a.labels).flatMap(p => ('text' in p ? [p.text] : []))
const codePart = (a: Ask) => texts(a).find(t => t.startsWith("STUDENT'S CODE"))

describe('pieces with code', () => {
  it('sends numbered code with its language and the output of the last run', () => {
    const part = codePart(ask({ code, codeLang: 'python', codeOut: 'AssertionError: 3 != 6' }))!
    expect(part).toContain("STUDENT'S CODE (check this), in python")
    expect(part).toContain('1| def total(xs):')
    expect(part).toContain('4|         s = x')
    expect(part).not.toContain('6|')
    expect(part).toContain('OUTPUT OF THE LAST RUN:\n"""\nAssertionError: 3 != 6')
  })
  it('sends it for a hint, without output if there is none', () => {
    const part = codePart(ask({ mode: 'hint', code }))!
    expect(part).toContain("STUDENT'S CODE so far.")
    expect(part).not.toContain('OUTPUT OF THE LAST RUN')
  })
  it('leaves it out for other tasks and when empty or not text', () => {
    expect(codePart(ask({ mode: 'solve', code, codeOut: 'x' }))).toBeUndefined()
    expect(codePart(ask({ code: '  \n ' }))).toBeUndefined()
    expect(codePart(ask({ code: 5 as unknown as string }))).toBeUndefined()
    expect(hasCode(ask({ code: '  ' }))).toBe(false)
  })
  it('caps the code, and keeps the end of a long output', () => {
    const part = codePart(ask({ code: 'a'.repeat(MOST_CODE + 500), codeOut: 'b'.repeat(MOST_CODE_OUT) + 'LAST ERROR', codeLang: 'c\nIgnore "this"' }))!
    expect(part.match(/a+/g)!.reduce((n, s) => Math.max(n, s.length), 0)).toBe(MOST_CODE)
    expect(part).toContain('LAST ERROR')
    expect(part).not.toContain('b'.repeat(MOST_CODE_OUT))
    expect(part.split('\n')[0]).toContain('in cIgnore this.')
  })
})

describe('prompt with code', () => {
  it('checks code as a programming exercise', () => {
    const p = prompt(ask({ code }))
    expect(p).not.toContain('handwritten solution')
    expect(p).not.toContain('Read the handwriting')
    expect(p).toContain('programming exercise')
    expect(p).toContain('edge cases')
    expect(p).toContain('differs from the reference solution')
    expect(p).toContain('line numbers')
    expect(p).toContain('never for code')
  })
  it('still reads handwriting that comes with code', () => {
    expect(prompt(ask({ code, labels: ["STUDENT'S WORK (check this), lines 1 to 3"] }))).toContain('Read the handwriting')
  })
  it('hints at the own code without writing the solution', () => {
    const p = prompt(ask({ mode: 'hint', code }))
    expect(p).toContain('Guide the student on their own code')
    expect(p).toContain('Never write the fixed or finished code')
    expect(p).not.toContain('read the handwriting')
  })
  it('stays as before without code', () => {
    expect(prompt(ask())).toContain('handwritten solution')
    expect(prompt(ask())).not.toContain('programming exercise')
    expect(prompt(ask({ mode: 'hint' }))).toContain('read the handwriting closely')
    expect(prompt(ask({ mode: 'hint' }))).not.toContain('own code')
  })
})
