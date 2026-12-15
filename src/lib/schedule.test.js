import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  countBizDays,
  addBizDays,
  bizGap,
  criticalPath,
  dependencyConflicts,
  planSuccessorShift,
} from './schedule.js'

// 2026-03-02 は月曜。2026-03-20 は春分の日（金）。
test('営業日の計算', () => {
  assert.equal(countBizDays('2026-03-02', '2026-03-08'), 5)
  assert.equal(addBizDays('2026-03-05', 3), '2026-03-09') // 木・金・月
  assert.equal(addBizDays('2026-03-07', 1), '2026-03-09') // 土 → 月
  assert.equal(countBizDays('2026-03-16', '2026-03-22'), 4) // 祝日を除く
})

test('bizGap: 金曜終了→月曜開始は 0、重なりは負', () => {
  assert.equal(bizGap('2026-03-06', '2026-03-09'), 0)
  assert.equal(bizGap('2026-03-04', '2026-03-09'), 2)
  assert.equal(bizGap('2026-03-06', '2026-03-06'), -1)
  assert.ok(bizGap('2026-03-06', '2026-03-04') < 0)
})

test('criticalPath: 最長の連鎖がクリティカル、並行の短い作業は余裕あり', () => {
  const items = [
    { id: 'a', start: '2026-03-02', end: '2026-03-03', projectId: 'P' },
    { id: 'b', start: '2026-03-04', end: '2026-03-06', projectId: 'P' },
    { id: 'c', start: '2026-03-02', end: '2026-03-02', projectId: 'P' },
    { id: 'd', start: '2026-03-09', end: '2026-03-10', projectId: 'P' },
  ]
  const deps = [
    { predecessor_id: 'a', successor_id: 'b' },
    { predecessor_id: 'b', successor_id: 'd' },
    { predecessor_id: 'c', successor_id: 'd' },
  ]
  const r = criticalPath({ items, dependencies: deps })
  assert.deepEqual([...r.critical].sort(), ['a', 'b', 'd'])
  assert.equal(r.float.get('c'), 4) // 3/3〜3/6 の 4 営業日
  assert.ok(r.criticalLinks.has('a->b'))
  assert.ok(r.criticalLinks.has('b->d'))
  assert.ok(!r.criticalLinks.has('c->d'))
})

test('criticalPath: 循環があっても止まる', () => {
  const items = [
    { id: 'x', start: '2026-03-02', end: '2026-03-02', projectId: null },
    { id: 'y', start: '2026-03-03', end: '2026-03-03', projectId: null },
  ]
  const r = criticalPath({
    items,
    dependencies: [{ predecessor_id: 'x', successor_id: 'y' }, { predecessor_id: 'y', successor_id: 'x' }],
  })
  assert.ok(r.critical.has('y'))
})

test('dependencyConflicts: 後続の開始が前の終了以前', () => {
  const spans = new Map([
    ['a', { start: '2026-03-02', end: '2026-03-05' }],
    ['b', { start: '2026-03-05', end: '2026-03-06' }],
    ['c', { start: '2026-03-09', end: '2026-03-09' }],
  ])
  const deps = [{ predecessor_id: 'a', successor_id: 'b' }, { predecessor_id: 'a', successor_id: 'c' }]
  assert.deepEqual(dependencyConflicts(deps, spans), [{ predecessorId: 'a', successorId: 'b' }])
  assert.deepEqual(dependencyConflicts(deps, spans, new Set(['b'])), [])
})

test('planSuccessorShift: 期間を保って連鎖的に後ろへ、動かせないものは動かさない', () => {
  const spans = new Map([
    ['a', { start: '2026-03-02', end: '2026-03-05' }], // 月〜木
    ['b', { start: '2026-03-04', end: '2026-03-05' }], // 2 営業日 → 金・月
    ['c', { start: '2026-03-06', end: '2026-03-06' }], // b の後 → 火
    ['p', { start: '2026-03-01', end: '2026-03-01' }], // 親（動かせない）
  ])
  const deps = [
    { predecessor_id: 'a', successor_id: 'b' },
    { predecessor_id: 'b', successor_id: 'c' },
    { predecessor_id: 'a', successor_id: 'p' },
  ]
  const plan = planSuccessorShift({ spans, dependencies: deps, movable: new Set(['a', 'b', 'c']) })
  const byId = Object.fromEntries(plan.map((p) => [p.id, p]))
  assert.deepEqual([byId.b.start, byId.b.end], ['2026-03-06', '2026-03-09'])
  assert.deepEqual([byId.c.start, byId.c.end], ['2026-03-10', '2026-03-10'])
  assert.equal(byId.p, undefined)
  assert.equal(byId.b.prevStart, '2026-03-04')
})

test('planSuccessorShift: 余裕があれば動かさない・前へは詰めない', () => {
  const spans = new Map([
    ['a', { start: '2026-03-02', end: '2026-03-02' }],
    ['b', { start: '2026-03-10', end: '2026-03-10' }],
  ])
  const plan = planSuccessorShift({
    spans,
    dependencies: [{ predecessor_id: 'a', successor_id: 'b' }],
    movable: new Set(['a', 'b']),
  })
  assert.deepEqual(plan, [])
})
