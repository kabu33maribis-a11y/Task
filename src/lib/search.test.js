import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeForSearch, tokenize, searchTasks, matchRanges } from './search.js'

const T = (o) => ({
  id: o.id ?? 't',
  title: '',
  status: 'TODO',
  project_id: null,
  parent_id: null,
  sort_order: 0,
  updated_at: '2026-12-01T00:00:00Z',
  ...o,
})

test('正規化: カナ/かな・全角/半角・大文字/小文字・空白', () => {
  assert.equal(normalizeForSearch('タスク'), 'たすく')
  assert.equal(normalizeForSearch('ＡＢＣ'), 'abc')
  assert.equal(normalizeForSearch('ABC'), 'abc')
  assert.equal(normalizeForSearch('１２３'), '123')
  assert.equal(normalizeForSearch('ﾚﾎﾟｰﾄ'), 'れぽーと')
  assert.equal(normalizeForSearch('  会議　 資料 \t'), '会議 資料')
  assert.equal(normalizeForSearch(null), '')
  assert.deepEqual(tokenize('レポート　ＡＢＣ'), ['れぽーと', 'abc'])
})

test('カナで入れてもかなのタイトルに当たる（逆も）', () => {
  const state = { tasks: [T({ id: 'a', title: 'れぽーと提出' }), T({ id: 'b', title: 'ミーティング' })] }
  assert.deepEqual(searchTasks(state, 'レポート').map((r) => r.task.id), ['a'])
  assert.deepEqual(searchTasks(state, 'みーてぃんぐ').map((r) => r.task.id), ['b'])
  assert.deepEqual(searchTasks(state, 'ＡＢＣ'), [])
})

test('複数トークンは AND（タイトル以外のフィールドも対象）', () => {
  const state = {
    projects: [{ id: 'p1', name: '新製品', sort_order: 0 }],
    tags: [{ id: 'g1', name: '急ぎ' }],
    tasks: [
      T({ id: 'a', title: '見積書を作る', project_id: 'p1' }),
      T({ id: 'b', title: '見積書を確認', tag_id: 'g1' }),
      T({ id: 'c', title: '請求書', waiting_for: '山田' }),
    ],
  }
  assert.deepEqual(searchTasks(state, '見積 新製品').map((r) => r.task.id), ['a'])
  assert.deepEqual(searchTasks(state, '見積 急ぎ').map((r) => r.task.id), ['b'])
  assert.deepEqual(searchTasks(state, '山田').map((r) => r.task.id), ['c'])
  assert.deepEqual(searchTasks(state, '見積 山田'), [])
  const [hit] = searchTasks(state, '新製品')
  assert.equal(hit.project.name, '新製品')
  assert.equal(hit.wbsNo, '1')
  assert.deepEqual(searchTasks(state, '   '), [])
})

test('WBS 番号で検索できる', () => {
  const state = {
    projects: [{ id: 'p1', name: 'P', sort_order: 0 }],
    tasks: [
      T({ id: 'root', title: '設計', project_id: 'p1' }),
      T({ id: 'kid', title: '画面設計', project_id: 'p1', parent_id: 'root' }),
    ],
  }
  const ids = searchTasks(state, '1.1').map((r) => r.task.id)
  assert.deepEqual(ids, ['kid'])
})

test('並び: 前方一致 > 語頭 > 部分一致 > 他フィールド、未完了優先、更新が新しい順', () => {
  const state = {
    projects: [{ id: 'p1', name: '資料まとめ', sort_order: 0 }],
    tasks: [
      T({ id: 'other', title: '打合せ', project_id: 'p1' }),
      T({ id: 'sub', title: '会議資料' }),
      T({ id: 'word', title: '会議 資料作成' }),
      T({ id: 'prefix', title: '資料作成' }),
    ],
  }
  assert.deepEqual(
    searchTasks(state, '資料').map((r) => r.task.id),
    ['prefix', 'word', 'sub', 'other'],
  )

  const state2 = {
    tasks: [
      T({ id: 'done', title: '資料A', status: 'DONE', updated_at: '2026-12-05T00:00:00Z' }),
      T({ id: 'old', title: '資料B', updated_at: '2026-11-01T00:00:00Z' }),
      T({ id: 'new', title: '資料C', updated_at: '2026-12-03T00:00:00Z' }),
    ],
  }
  assert.deepEqual(searchTasks(state2, '資料').map((r) => r.task.id), ['new', 'old', 'done'])
})

test('非表示プロジェクトのタスクは除外、limit で件数を絞る', () => {
  const state = {
    projects: [
      { id: 'p1', name: '表示', sort_order: 0 },
      { id: 'p2', name: '非表示', sort_order: 1, hidden: true },
    ],
    tasks: [
      T({ id: 'a', title: 'メモ', project_id: 'p1' }),
      T({ id: 'b', title: 'メモ', project_id: 'p2' }),
      T({ id: 'c', title: 'メモ' }),
    ],
  }
  const ids = searchTasks(state, 'めも', { hiddenIds: new Set(['p2']) }).map((r) => r.task.id)
  assert.deepEqual(ids.sort(), ['a', 'c'])
  assert.equal(searchTasks(state, 'めも', { limit: 1 }).length, 1)
})

test('ハイライト範囲は元の文字列の位置で返す', () => {
  assert.deepEqual(matchRanges('会議資料の作成', 'しりょう'), [])
  assert.deepEqual(matchRanges('会議資料の作成', '資料'), [[2, 4]])
  assert.deepEqual(matchRanges('ＡＢＣ報告', 'bc'), [[1, 3]])
  assert.deepEqual(matchRanges('レポートとれぽーと', 'れぽ'), [[0, 2], [5, 7]])
  assert.deepEqual(matchRanges('abcabc', 'ab bc'), [[0, 6]])
  assert.deepEqual(matchRanges('なにか', ''), [])
})

test('searchTasks: タスク番号（#12 / WEB-12）で 1 件に絞る', async () => {
  const { searchTasks } = await import('./search.js')
  const state = {
    tasks: [
      { id: 'a', title: '設計 12', task_no: 12, project_id: 'p', status: 'TODO' },
      { id: 'b', title: '実装', task_no: 13, project_id: 'p', status: 'TODO' },
    ],
    projects: [{ id: 'p', name: '会員', key: 'WEB', sort_order: 0 }],
  }
  assert.deepEqual(searchTasks(state, '#13').map((r) => r.task.id), ['b'])
  assert.deepEqual(searchTasks(state, 'web-12').map((r) => r.task.id), ['a'])
  assert.deepEqual(searchTasks(state, 'XYZ-12').map((r) => r.task.id), [])
})
