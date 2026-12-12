import { test } from 'node:test'
import assert from 'node:assert/strict'
import { buildTree, buildProjectTrees } from './wbs.js'
import {
  collectBaselineEntries,
  nodeBaseline,
  baselineSlip,
  slipLabel,
  slipSummary,
  taskBaseline,
} from './baseline.js'

const tasks = [
  { id: 'p', title: '親', status: 'TODO', parent_id: null, project_id: 'A', sort_order: 0 },
  { id: 'a', title: 'a', status: 'TODO', parent_id: 'p', project_id: 'A', start_date: '2026-03-02', end_date: '2026-03-04', sort_order: 0 },
  { id: 'b', title: 'b', status: 'TODO', parent_id: 'p', project_id: 'A', start_date: '2026-03-05', end_date: '2026-03-09', sort_order: 1 },
  { id: 'u', title: '日付なし', status: 'TODO', parent_id: null, project_id: 'A', sort_order: 1 },
]

test('collectBaselineEntries: 親は子の集計期間、日付なしは含めない', () => {
  const entries = collectBaselineEntries(buildTree(tasks))
  const byId = Object.fromEntries(entries.map((e) => [e.id, e]))
  assert.deepEqual(byId.p, { id: 'p', start: '2026-03-02', end: '2026-03-09' })
  assert.deepEqual(byId.a, { id: 'a', start: '2026-03-02', end: '2026-03-04' })
  assert.equal(byId.u, undefined)
})

test('collectBaselineEntries: プロジェクト行は含めない', () => {
  const roots = buildProjectTrees(tasks, [{ id: 'A', name: 'A', sort_order: 0 }])
  const ids = collectBaselineEntries(roots).map((e) => e.id).sort()
  assert.deepEqual(ids, ['a', 'b', 'p'])
})

test('nodeBaseline: プロジェクト行は子の最小〜最大', () => {
  const withBase = tasks.map((t) =>
    t.id === 'a' ? { ...t, baseline_start: '2026-03-01', baseline_end: '2026-03-03' }
      : t.id === 'b' ? { ...t, baseline_start: '2026-03-04', baseline_end: '2026-03-06' }
        : t,
  )
  const [proj] = buildProjectTrees(withBase, [{ id: 'A', name: 'A', sort_order: 0 }])
  assert.deepEqual(nodeBaseline(proj), { start: '2026-03-01', end: '2026-03-06' })
  assert.equal(nodeBaseline(proj.children[1]), null)
})

test('baselineSlip / slipLabel', () => {
  const s = baselineSlip({ start: '2026-03-01', end: '2026-03-05' }, { start: '2026-03-02', end: '2026-03-08' })
  assert.deepEqual(s, { startSlip: 1, endSlip: 3 })
  assert.equal(slipLabel(3), '+3日')
  assert.equal(slipLabel(-2), '-2日')
  assert.equal(slipLabel(0), null)
  assert.equal(baselineSlip(null, { start: 'x', end: 'y' }), null)
  assert.equal(taskBaseline({ baseline_start: '2026-01-01' }), null)
})

test('slipSummary: 葉だけ数える', () => {
  const withBase = tasks.map((t) =>
    t.id === 'a' ? { ...t, baseline_start: '2026-03-02', baseline_end: '2026-03-02' }
      : t.id === 'b' ? { ...t, baseline_start: '2026-03-05', baseline_end: '2026-03-10' }
        : t.id === 'p' ? { ...t, baseline_start: '2026-03-01', baseline_end: '2026-03-01' }
          : t,
  )
  assert.deepEqual(slipSummary(buildTree(withBase)), { tracked: 2, late: 1, early: 1, maxLate: 2 })
})
