import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  workflowStateOf,
  workflowPatch,
  startWorkPatch,
  coerceWorkflowState,
  boardColumns,
  columnStats,
  boardCardDate,
  groupBoardCards,
  NO_PROJECT_GROUP_ID,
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

test('boardCardDate: 終了日 → コンソール終了日 → 予定日', () => {
  assert.equal(boardCardDate({ end_date: '2026-12-20', console_end_date: '2026-12-19', scheduled_date: '2026-12-18' }), '2026-12-20')
  assert.equal(boardCardDate({ console_end_date: '2026-12-19', scheduled_date: '2026-12-18' }), '2026-12-19')
  assert.equal(boardCardDate({ scheduled_date: '2026-12-18' }), '2026-12-18')
  assert.equal(boardCardDate({}), null)
})

test('groupBoardCards: 日付で区切る（水曜基準）', () => {
  const today = '2026-12-16' // 水曜。今週 = 12/14(月)〜12/20(日)、来週 = 〜12/27(日)
  const cards = [
    { id: 'none', title: '日付なし' },
    { id: 'later', end_date: '2026-12-28' },
    { id: 'next2', end_date: '2026-12-27' },
    { id: 'next1', end_date: '2026-12-21' },
    { id: 'week', end_date: '2026-12-20' },
    { id: 'today', scheduled_date: '2026-12-16' },
    { id: 'over', console_end_date: '2026-12-15' },
  ]
  const groups = groupBoardCards(cards, 'date', { today })
  assert.deepEqual(
    groups.map((g) => [g.id, g.cards.map((t) => t.id)]),
    [
      ['overdue', ['over']],
      ['today', ['today']],
      ['thisWeek', ['week']],
      ['nextWeek', ['next2', 'next1']],
      ['later', ['later']],
      ['none', ['none']],
    ],
  )
  assert.equal(groups[0].label, '期限切れ')
  assert.equal(groups[0].tone, 'overdue')
  assert.equal(groups[1].tone, 'today')
})

test('groupBoardCards: 日曜は今週が空になり、空の区切りは返さない', () => {
  const today = '2026-12-20' // 日曜
  const groups = groupBoardCards(
    [{ id: 'a', end_date: '2026-12-20' }, { id: 'b', end_date: '2026-12-21' }, { id: 'c', end_date: '2026-12-27' }],
    'date',
    { today },
  )
  assert.deepEqual(
    groups.map((g) => [g.id, g.cards.map((t) => t.id)]),
    [
      ['today', ['a']],
      ['nextWeek', ['b', 'c']],
    ],
  )
})

test('groupBoardCards: プロジェクトで区切る（sort_order 順、なし・不明は最後）', () => {
  const projects = [
    { id: 'B', name: 'B案件', sort_order: 2, color: '#00f' },
    { id: 'A', name: 'A案件', sort_order: 1, color: '#f00' },
    { id: 'Z', name: '空', sort_order: 0 },
  ]
  const cards = [
    { id: '1', project_id: 'B' },
    { id: '2', project_id: null },
    { id: '3', project_id: 'A' },
    { id: '4', project_id: 'gone' },
    { id: '5', project_id: 'B' },
  ]
  const groups = groupBoardCards(cards, 'project', { today: '2026-12-16', projects })
  assert.deepEqual(
    groups.map((g) => [g.id, g.cards.map((t) => t.id)]),
    [
      ['A', ['3']],
      ['B', ['1', '5']],
      [NO_PROJECT_GROUP_ID, ['2', '4']],
    ],
  )
  assert.equal(groups[0].label, 'A案件')
  assert.equal(groups[0].color, '#f00')
  assert.equal(groups[2].label, 'プロジェクトなし')
})

test('groupBoardCards: none は 1 区切りで入力そのまま・空入力は空', () => {
  const cards = [{ id: 'x' }, { id: 'y' }]
  const groups = groupBoardCards(cards, 'none', { today: '2026-12-16' })
  assert.equal(groups.length, 1)
  assert.deepEqual(groups[0].cards.map((t) => t.id), ['x', 'y'])
  assert.deepEqual(groupBoardCards([], 'date', { today: '2026-12-16' }), [])
  assert.deepEqual(groupBoardCards([], 'project', { today: '2026-12-16', projects: [] }), [])
})
