import { test } from 'node:test'
import assert from 'node:assert/strict'
import { extractJsonObject, normalizeExtractedTasks, normalizeParsedTask } from './normalize.js'

test('素の JSON を読める', () => {
  assert.deepEqual(extractJsonObject('{"a":1}'), { a: 1 })
})

test('```json 囲みや前後の文章を取り除く', () => {
  assert.deepEqual(extractJsonObject('結果です\n```json\n{"a":1}\n```\n以上'), { a: 1 })
})

test('空・壊れた応答はエラー', () => {
  assert.throws(() => extractJsonObject(''), /空/)
  assert.throws(() => extractJsonObject('no json'), /JSON/)
})

test('正しい応答をそのまま整える', () => {
  const raw = JSON.stringify({
    title: ' 資料作成 ',
    scheduled_date: '2026-12-14',
    console_end_date: '2026-12-16',
    priority: 'high',
    subtasks: ['構成', ' 執筆 ', ''],
  })
  assert.deepEqual(normalizeParsedTask(raw, '入力'), {
    title: '資料作成',
    scheduled_date: '2026-12-14',
    console_end_date: '2026-12-16',
    priority: 'high',
    subtasks: ['構成', '執筆'],
  })
})

test('不正な値は null / 既定に落とす', () => {
  const raw = JSON.stringify({
    title: '',
    scheduled_date: '明日',
    console_end_date: '2026-12-16',
    priority: 'urgent',
    subtasks: 'x',
  })
  assert.deepEqual(normalizeParsedTask(raw, '入力文'), {
    title: '入力文',
    scheduled_date: null,
    console_end_date: null,
    priority: null,
    subtasks: [],
  })
})

test('開始日より前の終了日は捨てる', () => {
  const raw = JSON.stringify({ title: 't', scheduled_date: '2026-12-14', console_end_date: '2026-12-10' })
  assert.equal(normalizeParsedTask(raw, 't').console_end_date, null)
})

test('一括登録の抽出結果を整える', () => {
  const out = normalizeExtractedTasks(
    {
      tasks: [
        { title: ' 見積もり ', scheduled_date: '2026-12-20', console_end_date: '2026-12-19', priority: 'urgent', category: '仕事', children: [{ title: '単価確認', children: [{ title: '孫', children: [{ title: '深すぎ' }] }] }] },
        { title: '' },
        '連絡する',
        { title: '分類', category: '存在しない', scheduled_date: '12/20' },
      ],
    },
    ['仕事'],
  )
  assert.deepEqual(out.map((t) => [t.title, t.scheduled_date, t.console_end_date, t.priority, t.category]), [
    ['見積もり', '2026-12-20', null, null, '仕事'],
    ['連絡する', null, null, null, null],
    ['分類', null, null, null, null],
  ])
  assert.equal(out[0].children[0].children[0].title, '孫')
  assert.deepEqual(out[0].children[0].children[0].children, [])
  assert.deepEqual(normalizeExtractedTasks({}, []), [])
})
