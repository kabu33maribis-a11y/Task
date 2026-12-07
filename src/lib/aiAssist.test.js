import test from 'node:test'
import assert from 'node:assert/strict'
import { findSimilarTasks, titleSimilarity } from './similarTasks.js'
import { findRecurringCandidates, recurringKey, stripMonthWords } from './recurringTasks.js'
import { layoutChildDates } from './decompose.js'
import { searchTasks, snapshotFromState } from './taskQuery.js'

test('類似度: 表記ゆれと包含を拾い、無関係は低い', () => {
  assert.equal(titleSimilarity('請求書 発行', '請求書発行'), 1)
  assert.ok(titleSimilarity('請求書発行', '12月分の請求書発行') >= 0.6)
  assert.ok(titleSimilarity('ＡＢＣ社見積', 'abc社 見積') === 1)
  assert.ok(titleSimilarity('請求書発行', '会議室予約') < 0.3)
})

test('findSimilarTasks: 完了済み・除外 id は対象外', () => {
  const tasks = [
    { id: 'a', title: 'A社に見積書を送る', status: 'TODO' },
    { id: 'b', title: 'A社に見積書を送付', status: 'DONE' },
    { id: 'c', title: '見積書を送る', status: 'TODO' },
    { id: 'd', title: '週報を書く', status: 'TODO' },
  ]
  const r = findSimilarTasks('A社へ見積書を送る', tasks)
  assert.deepEqual(r.map((x) => x.task.id).sort(), ['a', 'c'])
  assert.ok(r[0].score >= r[1].score)
  assert.deepEqual(findSimilarTasks('A社へ見積書を送る', tasks, { excludeIds: ['a', 'c'] }), [])
  assert.deepEqual(findSimilarTasks('a', tasks), [])
})

test('月表記の除去', () => {
  assert.equal(stripMonthWords('12月分 請求書発行'), '請求書発行')
  assert.equal(stripMonthWords('請求書発行（2026年11月分）'), '請求書発行')
  assert.equal(stripMonthWords('2026/10 経費精算'), '経費精算')
  assert.equal(recurringKey('11月 経費精算'), recurringKey('経費精算 12月'))
})

function done(id, title, date, extra = {}) {
  return { id, title, status: 'DONE', scheduled_date: date, completed_at: `${date}T10:00:00`, ...extra }
}

test('findRecurringCandidates: 3か月以上の月次を拾い、テンプレ登録済み・少回数は除外', () => {
  const state = {
    tasks: [
      done('1', '9月分 請求書発行', '2026-09-30', { category_id: 'c1' }),
      done('2', '10月分 請求書発行', '2026-10-31'),
      done('3', '11月分 請求書発行', '2026-11-30', { category_id: 'c2' }),
      { id: '3a', title: '金額確認', status: 'DONE', parent_id: '3', sort_order: 0 },
      done('4', '経費精算 10月', '2026-10-05'),
      done('5', '経費精算 11月', '2026-11-05'),
      done('6', '勤怠締め', '2026-09-25'),
      done('7', '勤怠締め', '2026-10-25'),
      done('8', '勤怠締め', '2026-11-25'),
    ],
    checklistItems: [{ id: 'x', task_id: '3', title: '送付先確認', sort_order: 0 }],
    taskTemplates: [{ name: '勤怠締め', title: '勤怠締め' }],
  }
  const r = findRecurringCandidates(state, '2026-12-08')
  assert.equal(r.length, 1)
  assert.equal(r[0].title, '請求書発行')
  assert.deepEqual(r[0].months, ['2026-09', '2026-10', '2026-11'])
  assert.equal(r[0].input.day_of_month, 0)
  assert.equal(r[0].input.category_id, 'c2')
  assert.deepEqual(r[0].input.subtasks, ['金額確認'])
  assert.deepEqual(r[0].input.checklist, ['送付先確認'])
})

test('layoutChildDates: 土日祝を飛ばして順に並べる', () => {
  // 2026-12-04 は金曜
  const r = layoutChildDates([{ days: 2 }, { days: 1 }, { days: 0 }], '2026-12-04')
  assert.deepEqual(r, [
    { start_date: '2026-12-04', end_date: '2026-12-07' },
    { start_date: '2026-12-08', end_date: '2026-12-08' },
    { start_date: '2026-12-09', end_date: '2026-12-09' },
  ])
  // 土曜開始は月曜から
  assert.equal(layoutChildDates([{ days: 1 }], '2026-12-05')[0].start_date, '2026-12-07')
})

test('snapshotFromState: アプリの state で問い合わせロジックが動く', () => {
  const state = {
    tasks: [{ id: 't1', title: '資料作成', status: 'TODO', project_id: 'p1' }],
    projects: [{ id: 'p1', name: '案件A', sort_order: 0 }],
    categories: [], tags: [], members: [{ id: 'm1', name: '佐藤' }],
    taskAssignees: [{ task_id: 't1', member_id: 'm1' }],
  }
  const text = searchTasks(snapshotFromState(state), { project: '案件A' })
  assert.match(text, /資料作成/)
  assert.match(text, /担当:佐藤/)
})
