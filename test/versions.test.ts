import { beforeEach, expect, test, vi } from 'vitest'
import { dismissals, dismissUpdate, isDismissed, isOutdated, onDismiss, VERSIONS, versionOf } from '../src/lib/versions'

const store = new Map<string, string>()
beforeEach(() => { store.clear(); vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v) } }) })

test('records without a version are the first one', () => {
  expect(versionOf('steps', {})).toBe(1)
  expect(versionOf('lesson', {})).toBe(1)
  expect(versionOf('steps', undefined)).toBe(1)
  expect(isOutdated('steps', {})).toBe(true)
  expect(isOutdated('lesson', { extras: false })).toBe(true)
})
test('older records that already have the new things are not flagged', () => {
  expect(isOutdated('lesson', { extras: true })).toBe(false)
  expect(isOutdated('steps', { checkpoints: [{}] })).toBe(false)
  expect(isOutdated('steps', { checkpoints: [] })).toBe(true)
})
test('a stamped version counts', () => {
  expect(isOutdated('steps', { v: VERSIONS.steps.v })).toBe(false)
  expect(isOutdated('lesson', { v: 1, extras: true })).toBe(true)
})
test('keeping the current version is remembered for that record and version', () => {
  const heard = vi.fn(), off = onDismiss(heard), before = dismissals()
  expect(isDismissed('steps', 'c/t/0')).toBe(false)
  dismissUpdate('steps', 'c/t/0')
  off()
  expect(isDismissed('steps', 'c/t/0')).toBe(true)
  expect(isDismissed('steps', 'c/t/1')).toBe(false)
  expect(isDismissed('lesson', 'c/t/0')).toBe(false)
  expect([...store.keys()]).toEqual([`akademiq-kept:steps:c/t/0@${VERSIONS.steps.v}`])
  expect(heard).toHaveBeenCalledOnce()
  expect(dismissals()).toBe(before + 1)
})
test('it still works where nothing can be saved', () => {
  vi.stubGlobal('localStorage', { getItem: () => { throw new Error('private') }, setItem: () => { throw new Error('private') } })
  dismissUpdate('steps', 'private')
  expect(isDismissed('steps', 'private')).toBe(true)
})
