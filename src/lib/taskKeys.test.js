import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeProjectKey,
  taskKey,
  ensureTaskNumbers,
  parseTaskKey,
  normalizeUrl,
  describeLink,
  isWebUrl,
} from './taskKeys.js'

test('normalizeProjectKey', () => {
  assert.equal(normalizeProjectKey('web'), 'WEB')
  assert.equal(normalizeProjectKey('ｗｅｂ２'), 'WEB2')
  assert.equal(normalizeProjectKey('my-app'), 'MYAPP')
  assert.equal(normalizeProjectKey('1abc'), null)
  assert.equal(normalizeProjectKey('会員'), null)
  assert.equal(normalizeProjectKey('ABCDEFGHIJ'), 'ABCDEFGH')
})

test('taskKey', () => {
  assert.equal(taskKey({ task_no: 12 }, { key: 'WEB' }), 'WEB-12')
  assert.equal(taskKey({ task_no: 12 }, null), '#12')
  assert.equal(taskKey({ task_no: null }, { key: 'WEB' }), '')
})

test('ensureTaskNumbers: 既存の最大の次から作成順に振る・変化なしは同じ参照', () => {
  const tasks = [
    { id: 'a', task_no: 5, created_at: '1' },
    { id: 'b', created_at: '3' },
    { id: 'c', created_at: '2' },
  ]
  const out = ensureTaskNumbers(tasks)
  assert.deepEqual(out.map((t) => t.task_no), [5, 7, 6])
  assert.equal(ensureTaskNumbers(out), out)
  assert.deepEqual(ensureTaskNumbers([{ id: 'x' }]).map((t) => t.task_no), [1])
})

test('parseTaskKey', () => {
  assert.deepEqual(parseTaskKey('#42'), { no: 42, key: null })
  assert.deepEqual(parseTaskKey('web-42'), { no: 42, key: 'WEB' })
  assert.deepEqual(parseTaskKey('WEB42'), { no: 42, key: 'WEB' })
  assert.equal(parseTaskKey('42'), null)
  assert.equal(parseTaskKey('設計'), null)
})

test('normalizeUrl / isWebUrl', () => {
  assert.equal(normalizeUrl('https://example.com/a'), 'https://example.com/a')
  assert.equal(normalizeUrl('github.com/o/r/pull/1'), 'https://github.com/o/r/pull/1')
  assert.equal(normalizeUrl('javascript:alert(1)'), null)
  assert.equal(normalizeUrl('file:///etc/passwd'), null)
  assert.equal(normalizeUrl('hello'), null)
  assert.equal(isWebUrl('ftp://x.com'), false)
})

test('describeLink: GitHub は種類と番号', () => {
  assert.deepEqual(describeLink('https://github.com/acme/app/pull/12'), { kind: 'github-pr', label: 'app PR #12' })
  assert.deepEqual(describeLink('https://github.com/acme/app/issues/3'), { kind: 'github-issue', label: 'app Issue #3' })
  assert.equal(describeLink('https://github.com/acme/app/commit/abcdef1234').label, 'app abcdef1')
  assert.deepEqual(describeLink('https://www.example.com/'), { kind: 'web', label: 'example.com' })
})
