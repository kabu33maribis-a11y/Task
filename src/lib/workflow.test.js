import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  workflowStateOf,
  workflowPatch,
  startWorkPatch,
  coerceWorkflowState,
  boardColumns,
  columnStats,
} from './workflow.js'

const NOW = '2026-03-10T09:00:00.000Z'

test('workflowStateOf: DONE が最優先、未設定は未着手', () => {
  assert.equal(workflowStateOf({ status: 'DONE', workflow_state: 'doing' }), 'done')
  assert.equal(workflowStateOf({ status: 'TODO', workflow_state: null }), 'todo')
  assert.equal(workflowStateOf({ status: 'TODO', workflow_state: 'review' }), 'review')
  assert.equal(workflowStateOf({ status: 'TODO', workflow_state: 'bogus' }), 'todo')
})

test('coerceWorkflowState: todo と不正値は null', () => {
  assert.equal(coerceWorkflowState('todo'), null)
  assert.equal(coerceWorkflowState('x'), null)
  assert.equal(coerceWorkflowState('doing'), 'doing')
})

test('workflowPatch: 完了へ・完了から戻す・同じなら null', () => {
  const t = { status: 'TODO', workflow_state: 'review', waiting_since: 'x', completed_at: null }
  const done = workflowPatch(t, 'done', NOW)
  assert.equal(done.status, 'DONE')
  assert.equal(done.completed_at, NOW)
  assert.equal(done.waiting_since, null)

  const back = workflowPatch({ status: 'DONE', completed_at: NOW }, 'doing', NOW)
  assert.deepEqual(back, { status: 'TODO', completed_at: null, workflow_state: 'doing' })

  assert.deepEqual(workflowPatch({ status: 'TODO', workflow_state: 'doing' }, 'todo', NOW), {
    status: 'TODO', completed_at: null, workflow_state: null,
  })
  assert.equal(workflowPatch({ status: 'TODO', workflow_state: 'doing' }, 'doing', NOW), null)
  assert.equal(workflowPatch({ status: 'TODO' }, 'nope', NOW), null)
})

test('startWorkPatch: 未着手だけ進行中にする', () => {
  assert.deepEqual(startWorkPatch({ status: 'TODO' }), { workflow_state: 'doing' })
  assert.equal(startWorkPatch({ status: 'TODO', workflow_state: 'review' }), null)
  assert.equal(startWorkPatch({ status: 'DONE' }), null)
})

test('boardColumns: 親を除き、絞り込みと並び順を適用', () => {
  const tasks = [
    { id: 'p', title: '親', status: 'TODO', project_id: 'A' },
    { id: 'a', title: 'b-低', status: 'TODO', parent_id: 'p', project_id: 'A', priority: 'low' },
    { id: 'b', title: 'a-高', status: 'TODO', parent_id: 'p', project_id: 'A', priority: 'high' },
    { id: 'c', title: '進', status: 'TODO', workflow_state: 'doing', project_id: 'B' },
    { id: 'd', title: '古い完了', status: 'DONE', completed_at: '2026-01-01T00:00:00Z', project_id: 'A' },
    { id: 'e', title: '新しい完了', status: 'DONE', completed_at: '2026-03-09T00:00:00Z', project_id: 'A' },
    { id: 'h', title: '非表示PJ', status: 'TODO', project_id: 'H' },
  ]
  const cols = boardColumns(tasks, { hiddenProjectIds: new Set(['H']), doneSince: '2026-03-01' })
  assert.deepEqual(cols.todo.map((t) => t.id), ['b', 'a'])
  assert.deepEqual(cols.doing.map((t) => t.id), ['c'])
  assert.deepEqual(cols.done.map((t) => t.id), ['e'])

  const onlyB = boardColumns(tasks, { projectFilter: 'B' })
  assert.deepEqual(onlyB.doing.map((t) => t.id), ['c'])
  assert.equal(onlyB.todo.length, 0)

  const q = boardColumns(tasks, { query: '高' })
  assert.deepEqual(q.todo.map((t) => t.id), ['b'])

  const who = boardColumns(tasks, { assigneeTaskIds: new Set(['a']) })
  assert.deepEqual(who.todo.map((t) => t.id), ['a'])
})

test('columnStats: 待ちを数える', () => {
  assert.deepEqual(columnStats([{ status: 'TODO', waiting_since: 'x' }, { status: 'TODO' }]), { count: 2, waiting: 1 })
})
