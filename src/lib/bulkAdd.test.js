import test from 'node:test'
import assert from 'node:assert/strict'
import { parseBulkText, parseDateToken, parseDateWord, tasksToBulkText } from './bulkAdd.js'

const today = '2026-12-12'

test('1 行 1 タスク・空行と記号は無視', () => {
  const items = parseBulkText('- 資料作成\n\n・会議準備\n1. 見積もり\n[ ] 連絡\n-\n', { today })
  assert.deepEqual(items.map((i) => i.title), ['資料作成', '会議準備', '見積もり', '連絡'])
  assert.ok(items.every((i) => i.depth === 0 && i.parentIndex === null))
})

test('字下げで子タスクになる', () => {
  const items = parseBulkText('親A\n  子1\n    孫\n  子2\n親B\n\t子3', { today })
  assert.deepEqual(
    items.map((i) => [i.title, i.depth, i.parentIndex]),
    [
      ['親A', 0, null],
      ['子1', 1, 0],
      ['孫', 2, 1],
      ['子2', 1, 0],
      ['親B', 0, null],
      ['子3', 1, 4],
    ],
  )
})

test('全角スペースの字下げ', () => {
  const items = parseBulkText('親\n　子', { today })
  assert.equal(items[1].parentIndex, 0)
})

test('日付・期間・優先度・カテゴリ', () => {
  const cats = [{ id: 'c_1', name: '仕事' }]
  const items = parseBulkText(
    'レポート提出 12/15 !高 #仕事\n準備 12/15-12/20\n旅行 12/30〜1/3\n未知 #趣味\n明日 打合せ',
    { today, categories: cats },
  )
  assert.deepEqual(
    { t: items[0].title, s: items[0].scheduled_date, p: items[0].priority, c: items[0].category_id },
    { t: 'レポート提出', s: '2026-12-15', p: 'high', c: 'c_1' },
  )
  assert.equal(items[1].console_end_date, '2026-12-20')
  assert.deepEqual([items[2].scheduled_date, items[2].console_end_date], ['2026-12-30', '2027-01-03'])
  assert.equal(items[3].title, '未知 #趣味')
  assert.equal(items[3].warnings.length, 1)
  assert.deepEqual([items[4].title, items[4].scheduled_date], ['打合せ', '2026-12-13'])
})

test('Excel のタブ区切り貼り付け', () => {
  const items = parseBulkText('設計\t2026/12/20\t!中', { today })
  assert.deepEqual([items[0].title, items[0].scheduled_date, items[0].priority], ['設計', '2026-12-20', 'medium'])
})

test('日付語', () => {
  assert.equal(parseDateWord('2026-02-30', today), null)
  assert.equal(parseDateWord('１２月１日', today), '2026-12-01')
  assert.equal(parseDateWord('1/10', today), '2027-01-10')
  assert.equal(parseDateWord('11/1', today), '2026-11-01')
  assert.deepEqual(parseDateToken('12/15-20', today), { start: '2026-12-15', end: '2026-12-20' })
  assert.deepEqual(parseDateToken('2026-12-15-2026-12-18', today), { start: '2026-12-15', end: '2026-12-18' })
  assert.equal(parseDateToken('A-B', today), null)
})

test('日付だけの行は登録しない、タイトル中の日付風文字は残る', () => {
  const items = parseBulkText('12/15\n12/15の会議', { today })
  assert.deepEqual(items.map((i) => i.title), ['12/15の会議'])
  assert.equal(items[0].scheduled_date, null)
})

test('tasksToBulkText → parseBulkText で元に戻る', () => {
  const cats = [{ id: 'c_1', name: '仕事' }, { id: 'c_2', name: '家 の用事' }]
  const text = tasksToBulkText([
    {
      title: '企画書\n作成',
      scheduled_date: '2027-01-10',
      console_end_date: '2027-01-12',
      priority: 'high',
      category: '仕事',
      children: [{ title: '構成', scheduled_date: '2026-12-15', children: [{ title: '目次案' }] }],
    },
    { title: '- 掃除', category: '家 の用事' },
  ])
  assert.equal(text, '企画書 作成 2027-01-10〜2027-01-12 !高 #仕事\n  構成 2026-12-15\n    目次案\n掃除')
  const items = parseBulkText(text, { today, categories: cats })
  assert.deepEqual(
    items.map((i) => [i.title, i.depth, i.parentIndex, i.scheduled_date, i.console_end_date, i.priority, i.category_id]),
    [
      ['企画書 作成', 0, null, '2027-01-10', '2027-01-12', 'high', 'c_1'],
      ['構成', 1, 0, '2026-12-15', null, null, null],
      ['目次案', 2, 1, null, null, null, null],
      ['掃除', 0, null, null, null, null, null],
    ],
  )
})
