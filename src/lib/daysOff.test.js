import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  normalizeDayOff,
  normalizeDayOffPart,
  normalizeDayOffName,
  dayOffText,
  dayOffMap,
  dayOffDatesInRange,
  upsertDaysOff,
  removeDaysOff,
  DAY_OFF_NAME_MAX,
  DAY_OFF_RANGE_MAX,
} from './daysOff.js'

// 2026-12-21 は月曜。2027-01-01 は元日（金）
const ctx = (ids = ['do1', 'do2', 'do3', 'do4', 'do5']) => {
  const queue = [...ids]
  return { now: 'NOW', makeId: () => queue.shift() }
}

test('normalizeDayOffPart: am / pm 以外は終日', () => {
  assert.equal(normalizeDayOffPart('am'), 'am')
  assert.equal(normalizeDayOffPart('pm'), 'pm')
  assert.equal(normalizeDayOffPart('full'), 'full')
  assert.equal(normalizeDayOffPart(undefined), 'full')
  assert.equal(normalizeDayOffPart('AM'), 'full')
})

test('normalizeDayOffName: 空白を除き、空なら null、長すぎれば切る', () => {
  assert.equal(normalizeDayOffName('  夏季休暇 '), '夏季休暇')
  assert.equal(normalizeDayOffName('   '), null)
  assert.equal(normalizeDayOffName(null), null)
  assert.equal(normalizeDayOffName('あ'.repeat(50)).length, DAY_OFF_NAME_MAX)
})

test('normalizeDayOff: id・日付が無い行は捨てる', () => {
  assert.equal(normalizeDayOff(null), null)
  assert.equal(normalizeDayOff({ date: '2026-12-21' }), null)
  assert.equal(normalizeDayOff({ id: 'a', date: '2026/12/21' }), null)
  assert.deepEqual(normalizeDayOff({ id: 'a', date: '2026-12-21', part: 'x', name: '' }), {
    id: 'a', date: '2026-12-21', part: 'full', name: null, created_at: null, updated_at: null,
  })
})

test('dayOffText: 名前が無ければ「有給」、半休は（午前）（午後）を付ける', () => {
  assert.equal(dayOffText({ part: 'full', name: null }), '有給')
  assert.equal(dayOffText({ part: 'am', name: null }), '有給（午前）')
  assert.equal(dayOffText({ part: 'pm', name: '通院' }), '通院（午後）')
  assert.equal(dayOffText({ part: 'full', name: '夏季休暇' }), '夏季休暇')
  assert.equal(dayOffText(null), '')
})

test('dayOffMap: 同じ日が重なっていたら後から更新した方', () => {
  const m = dayOffMap([
    { id: 'a', date: '2026-12-21', updated_at: '1' },
    { id: 'b', date: '2026-12-21', updated_at: '2' },
    { id: 'c', date: '2026-12-22', updated_at: '1' },
  ])
  assert.equal(m.get('2026-12-21').id, 'b')
  assert.equal(m.get('2026-12-22').id, 'c')
  assert.equal(dayOffMap(undefined).size, 0)
})

test('dayOffDatesInRange: 土日・祝日を除き、終了が無ければ 1 日', () => {
  // 12/25(金)〜12/29(火): 土日を除いて 25, 28, 29
  assert.deepEqual(dayOffDatesInRange('2026-12-25', '2026-12-29'), ['2026-12-25', '2026-12-28', '2026-12-29'])
  // 年またぎ: 12/31(木)〜1/4(月)。1/1 は元日
  assert.deepEqual(dayOffDatesInRange('2026-12-31', '2027-01-04'), ['2026-12-31', '2027-01-04'])
  assert.deepEqual(dayOffDatesInRange('2026-12-21', null), ['2026-12-21'])
  // 終了が開始より前なら開始の 1 日
  assert.deepEqual(dayOffDatesInRange('2026-12-21', '2026-12-01'), ['2026-12-21'])
})

test('dayOffDatesInRange: 土日・祝日だけなら空、不正な日付も空、長い期間は打ち切る', () => {
  assert.deepEqual(dayOffDatesInRange('2026-12-26', '2026-12-27'), [])
  assert.deepEqual(dayOffDatesInRange('2027-01-01', null), [])
  assert.deepEqual(dayOffDatesInRange('', '2026-12-31'), [])
  assert.deepEqual(dayOffDatesInRange(undefined, undefined), [])
  const long = dayOffDatesInRange('2026-01-01', '2030-12-31')
  assert.ok(long.length > 0)
  assert.ok(long[long.length - 1] < '2027-01-02')
  assert.ok(long.length <= DAY_OFF_RANGE_MAX)
})

test('upsertDaysOff: 新しい日は追加、既存の日は id・作成日時を引き継いで置き換え', () => {
  const list = [
    { id: 'old', date: '2026-12-22', part: 'full', name: null, created_at: 'C0', updated_at: 'U0' },
    { id: 'keep', date: '2026-12-24', part: 'am', name: null, created_at: 'C0', updated_at: 'U0' },
  ]
  const next = upsertDaysOff(list, ['2026-12-21', '2026-12-22'], { part: 'pm', name: ' 通院 ' }, ctx())
  assert.deepEqual(next, [
    { id: 'do1', date: '2026-12-21', part: 'pm', name: '通院', created_at: 'NOW', updated_at: 'NOW' },
    { id: 'old', date: '2026-12-22', part: 'pm', name: '通院', created_at: 'C0', updated_at: 'NOW' },
    list[1],
  ])
  // 元の配列は変えない
  assert.equal(list[0].part, 'full')
})

test('upsertDaysOff: 同じ日の重複行は 1 件にまとめる。不正な日付・空は何もしない', () => {
  const list = [
    { id: 'a', date: '2026-12-21', part: 'full', updated_at: '1' },
    { id: 'b', date: '2026-12-21', part: 'am', updated_at: '2' },
  ]
  const next = upsertDaysOff(list, ['2026-12-21', '2026-12-21'], { part: 'full' }, ctx())
  assert.equal(next.length, 1)
  assert.equal(next[0].id, 'b')
  assert.equal(upsertDaysOff(list, [], { part: 'full' }, ctx()), list)
  assert.equal(upsertDaysOff(list, ['bad'], { part: 'full' }, ctx()), list)
  assert.deepEqual(upsertDaysOff(undefined, [], {}, ctx()), [])
})

test('removeDaysOff: 指定日だけ外す。該当が無ければ同じ配列', () => {
  const list = [
    { id: 'a', date: '2026-12-21' },
    { id: 'b', date: '2026-12-22' },
  ]
  assert.deepEqual(removeDaysOff(list, ['2026-12-21']), [list[1]])
  assert.equal(removeDaysOff(list, ['2026-12-25']), list)
  assert.deepEqual(removeDaysOff(undefined, ['2026-12-21']), [])
})
