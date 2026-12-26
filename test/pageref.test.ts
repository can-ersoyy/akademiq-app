import { describe, expect, it } from 'vitest'
import { findPage, linkRefs, refPieces, type PageRef } from '../src/lib/pageref'
import type { FileRec } from '../src/lib/types'
import { prompt, type Ask } from '../worker/prompts'

const refs = (t: string) => refPieces(t).flatMap(p => (typeof p === 'string' ? [] : [[p.text, p.page, p.to]]))

describe('finding references', () => {
  it('reads slides and pages in English and German', () => {
    expect(refs('Slide 7 explains this.')).toEqual([['Slide 7', 7, 7]])
    expect(refs('see page 12, and (p. 3)')).toEqual([['page 12', 12, 12], ['p. 3', 3, 3]])
    expect(refs('Auf Folie 7 und Seite 9, vgl. S. 4')).toEqual([['Folie 7', 7, 7], ['Seite 9', 9, 9], ['S. 4', 4, 4]])
    expect(refs('Folie 7')).toHaveLength(1)
    expect(refs('Slide 7.')).toEqual([['Slide 7', 7, 7]])
  })
  it('reads ranges and lists', () => {
    expect(refs('Slides 7–8 show')).toEqual([['Slides 7–8', 7, 8]])
    expect(refs('Slides 7 and 8 show')).toEqual([['Slides 7', 7, 7], ['8', 8, 8]])
    expect(refs('Folien 7, 9 und 12–14')).toEqual([['Folien 7', 7, 7], ['9', 9, 9], ['12–14', 12, 14]])
    expect(refs('Lecture 2, pages 3 to 18')).toEqual([['pages 3 to 18', 3, 18]])
    expect(refs('Slides 7 &amp; 8')).toEqual([['Slides 7', 7, 7], ['8', 8, 8]])
  })
  it('does not take in numbers that belong to the sentence', () => {
    expect(refs('On slide 7, 3 matrices are multiplied')).toEqual([['slide 7', 7, 7]])
    expect(refs('On slide 7 and 3 lines later')).toEqual([['slide 7', 7, 7]])
    expect(refs('slide 7 – 3 steps')).toEqual([['slide 7', 7, 7]])
    for (const t of ['page 7.5', 'page 12345', 'the page has 7 lines', 'webpage 7', 'Seite a', 's. 7', 'pages 20 %', 'slide 0', 'a landslide 7']) expect(refs(t), t).toEqual([])
  })
  it('knows the numbers of a long topic', () => { expect(refPieces('on page #7')).toEqual(['on ', { text: 'page #7', page: 7, to: 7, counted: true }]) })
  it('works in translated courses', () => {
    for (const [t, text] of [['Bkz. 7. slayt.', '7. slayt'], ['slayt 7 gösterir', 'slayt 7'], ['la diapositiva 7 muestra', 'diapositiva 7'], ['page 7 montre', 'page 7'], ['на слайде 7 видно', 'слайде 7'], ['见第7页。', '第7页'], ['スライド7では', 'スライド7'], ['슬라이드 7에서', '슬라이드 7'], ['في الشريحة 7 نرى', 'الشريحة 7']]) expect(refs(t), t).toEqual([[text, 7, 7]])
  })
  it('never changes the text', () => { for (const t of ['Slides 7, 9 and 12–14 and page #3. 7. slayt 第7页 end', '', 'nothing']) expect(refPieces(t).map(p => (typeof p === 'string' ? p : p.text)).join('')).toBe(t) })
})

describe('links in the HTML', () => {
  it('leaves tags, links and code alone', () => {
    const html = '<p title="page 3">See <strong>slide 7</strong> and <a href="#">slide 8</a>, <code>page 9</code>, slide 10.</p>', out = linkRefs(html)
    expect([...out.matchAll(/data-page="(\d+)"/g)].map(m => m[1])).toEqual(['7', '10'])
    expect(out).toContain('title="page 3"')
    expect(out.replace(/<span class="page-ref"[^>]*>(.*?)<\/span>/g, '$1')).toBe(html)
  })
  it('does not touch the places of formulas', () => { expect(linkRefs('<p>page @@M3@@</p>')).toBe('<p>page @@M3@@</p>') })
})

const file = (id: string, name: string, o: Partial<FileRec> = {}) => ({ id, courseId: 'c', name, sha: `sha-${id}`, mime: 'application/pdf', category: 'lecture', order: 0, ...o }) as FileRec
const files = [file('a', 'Lecture 1.pdf', { order: 1 }), file('b', 'lecture_02_kernels.pdf', { order: 2 }), file('c', 'Lecture 3.pdf', { order: 3 }), file('s', 'sheet1.pdf', { category: 'exercise' })]
const at = (page: number, o: Partial<Parameters<typeof findPage>[1]> = {}, r: Partial<PageRef> = {}) => { const f = findPage({ page, to: page, ...r }, { files, ...o }); return [f.places[0]?.file.id, f.places[0]?.page, f.sure] }

describe('which file is meant', () => {
  it('takes the file whose pages the topic was written from', () => {
    const sources = [{ fileId: 'a', from: 1, to: 9 }, { fileId: 'c', from: 10, to: 20 }]
    expect(at(7, { sources })).toEqual(['a', 7, true]); expect(at(12, { sources })).toEqual(['c', 12, true])
  })
  it('says when it is not sure', () => {
    expect(at(7)).toEqual(['a', 7, false])
    expect(at(7, { sources: [{ fileId: 'a', from: 1, to: 9 }, { fileId: 'b', from: 1, to: 9 }] })[2]).toBe(false)
    expect(at(7, { files: [files[0], files[3]] })).toEqual(['a', 7, true])
  })
  it('follows the name next to it', () => {
    const sources = [{ fileId: 'a', from: 1, to: 9 }]
    expect(at(7, { sources, before: 'As in Lecture 3, ' })).toEqual(['c', 7, true])
    expect(at(7, { sources, after: ' of Lecture 2 shows' })).toEqual(['b', 7, true])
    expect(at(7, { sources, after: ' (in lecture 02 kernels)' })).toEqual(['b', 7, true])
    // The name of the next reference is not the name of this one.
    expect(at(7, { sources, before: 'Lecture 2, ', after: '; Lecture 3, page 9' })).toEqual(['b', 7, true])
    expect(at(7, { sources, after: ' shows it. Lecture 3 goes on' })).toEqual(['a', 7, true])
    expect(at(7, { sources, before: 'Slides 2–3 of Lecture 3 go on. ' })).toEqual(['a', 7, true])
    expect(at(7, { files: [files[0], file('i', '01. Introduction.pdf')], before: 'As in 01. Introduction, ' })).toEqual(['i', 7, true])
  })
  it('takes the open file first', () => { expect(at(7, { open: 'c' })).toEqual(['c', 7, true]) })
  it('finds pages by their number in a long topic', () => {
    const sources = [{ fileId: 'c', from: 20, to: 30 }], counted = Array.from({ length: 11 }, (_, i) => ({ sha: 'sha-c', page: 20 + i }))
    expect(at(7, { sources, counted }, { counted: true })).toEqual(['c', 26, true])
    expect(at(7, { sources, counted })).toEqual(['c', 26, true])
    expect(at(22, { sources, counted })).toEqual(['c', 22, true])
    expect(at(7, { sources, counted, before: 'Lecture 1, ' })).toEqual(['a', 7, true])
  })
  it('leaves out sheets, deleted files and other formats', () => {
    expect(findPage({ page: 1, to: 1 }, { files: [files[3], file('x', 'x.pdf', { deleted: true }), file('y', 'y.html', { mime: 'text/html' })] }).places).toEqual([])
    expect(findPage({ page: 1, to: 1 }, { files, open: 's' }).places.map(p => p.file.id)).toContain('s')
  })
  it('names a file only once', () => { expect(findPage({ page: 1, to: 1 }, { files: [files[0], file('z', 'copy.pdf', { sha: 'sha-a' })] }).places).toHaveLength(1) })
})

describe('the prompts', () => {
  const ask = (o: Partial<Ask>) => prompt({ mode: 'lesson', lang: 'en', title: 'T', labels: [], ...o } as Ask)
  it('ask for places only where there are pages', () => {
    expect(ask({ base: 'lecture', labels: ['page 1'] })).toContain('like "slide 12"')
    expect(ask({ base: 'book', labels: ['page 1'] })).toContain('like "page 12"')
    expect(ask({ base: 'lecture', depth: 'full', stage: 'part', pages: 3 })).toContain('never one with #')
    for (const o of [{ base: 'web' }, { base: 'video', pages: 3 }, { base: 'lecture' }]) expect(ask(o as Partial<Ask>)).not.toContain('name its')
  })
})
