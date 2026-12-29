import { describe, expect, it } from 'vitest'
import { batchFiles, batchPrompt, readBatch, readStepsBatch, stepsBatchPrompt } from '../src/lib/pasteBatch'
import type { CourseRec } from '../src/lib/types'

const course: Pick<CourseRec, 'title' | 'lang' | 'info'> = { title: 'Linear Algebra', lang: 'en', info: 'Exam focuses on proofs.' }
const topics = [
  { id: 't1', title: 'Eigenvalues', summary: 'Find roots of the characteristic polynomial.', text: 'Definition: Av = lambda v.' },
  { id: 't2', title: 'Diagonalization', summary: 'Factor A = PDP^{-1}.', text: 'Theorem: A is diagonalizable iff it has n independent eigenvectors.' },
]

describe('multi-topic batch paste', () => {
  it('builds a single prompt with subagent instructions and every topic', () => {
    const p = batchPrompt(course, topics, 'full', 'Include worked proofs', 0, 'files')
    expect(p).toContain('spawn one subagent per topic')
    expect(p).toContain('id: t1')
    expect(p).toContain('id: t2')
    expect(p).toContain('Eigenvalues')
    expect(p).toContain('Diagonalization')
    expect(p).toContain('Include worked proofs')
    expect(p).toContain('Exam focuses on proofs.')
    expect(p).toContain('"topics"')
  })

  it('creates a timestamped START-HERE text file without PDF when no images', () => {
    const files = batchFiles(course, topics, 'short', '', [], new Date(2026, 11, 29, 14, 5, 9))
    expect(files).toHaveLength(1)
    expect(files[0].name).toBe('START-HERE 140509.txt')
  })

  it('parses complete and partial multi-topic JSON responses', () => {
    const full = '```json\n' + JSON.stringify({
      topics: [
        { id: 't1', sections: [{ section: 'idea', content: [{ kind: 'text', text: 'Scaling directions.' }] }, { section: 'explanation', content: [{ kind: 'text', text: 'We solve $\\det(A - \\lambda I) = 0$.' }] }], cards: [{ q: 'What is $\\lambda$?', a: 'Eigenvalue.' }] },
        { id: 't2', sections: [{ section: 'idea', content: [{ kind: 'text', text: 'Basis of eigenvectors.' }] }, { section: 'explanation', content: [{ kind: 'text', text: 'We form $P$ from independent eigenvectors and set $D = P^{-1}AP$.' }] }], cards: [] },
        { id: 'unknown', sections: [{ section: 'idea', content: [{ kind: 'text', text: 'Ignore me.' }] }], cards: [] },
      ],
    }) + '\n```'
    const r = readBatch(full, ['t1', 't2'], 'en', false)
    expect(r.is).toBe('whole')
    expect(r.topics.map(t => t.id)).toEqual(['t1', 't2'])
    expect(r.topics[0].sections.find(s => s.kind === 'explanation')?.text).toContain('\\det(A - \\lambda I)')
    expect(r.topics[0].cards).toHaveLength(1)
  })

  it('returns none for unrelated JSON', () => {
    expect(readBatch('{"score": 5}', ['t1'], 'en', false)).toEqual({ is: 'none', topics: [] })
  })

  it('builds and parses multi-lesson steps prompts with subagent instructions', () => {
    const parts = [{ n: 0, title: 'Intro', text: 'Part 0 text.' }, { n: 1, title: 'Proofs', text: 'Part 1 text.' }]
    const p = stepsBatchPrompt(course, 'Eigenvalues', parts, 'files')
    expect(p).toContain('spawn one subagent per lesson')
    expect(p).toContain('part: 0')
    expect(p).toContain('part: 1')
    const raw = '```json\n' + JSON.stringify({
      lessons: [
        { part: 0, steps: [{ title: 'Idea', read: [{ kind: 'text', text: 'A'.repeat(150) }], questions: [] }], takeaway: 'Done 0' },
        { part: 99, steps: [], takeaway: 'Ignore' },
      ],
    }) + '\n```'
    const r = readStepsBatch(raw, [0, 1], 'en')
    expect(r.is).toBe('cut')
    expect(r.lessons).toHaveLength(1)
    expect(r.lessons[0].part).toBe(0)
    expect(r.lessons[0].text).toContain('=== STEP 1 ===')
  })
})
