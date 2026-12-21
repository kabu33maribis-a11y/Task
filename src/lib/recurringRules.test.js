import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseWeekdays,
  normalizeRuleTimes,
  normalizeRecurringRule,
  formatRuleLabel,
  planOccurrences,
  occurrencesToCreate,
  isUntouchedOccurrence,
  withdrawableOccurrenceIds,
  normalizeRuleKind,
  isEventRule,
  recurringEventsOn,
} from './recurringRules.js'

// 2026-12-14 は月曜
const MON = '2026-12-14'

const rule = (over = {}) =>
  normalizeRecurringRule({ id: 'rr1', title: '週次定例', weekdays: '1,3,5', start_time: '10:00', end_time: '11:00', ...over })

test('parseWeekdays: 文字列・配列を受け、不正値と重複を捨てて昇順', () => {
  assert.deepEqual(parseWeekdays('5,1,3,1'), [1, 3, 5])
  assert.deepEqual(parseWeekdays([0, '6', 7, -1, 'x', 2.5]), [0, 6])
  assert.deepEqual(parseWeekdays(''), [])
  assert.deepEqual(parseWeekdays(null), [])
  assert.deepEqual(parseWeekdays(' 2 , 4 '), [2, 4])
})

test('normalizeRuleTimes: 終日・終了が開始以前なら +60 分・日をまたぐなら 23:59', () => {
  assert.deepEqual(normalizeRuleTimes('', '10:00'), { start_time: null, end_time: null })
  assert.deepEqual(normalizeRuleTimes('09:00', '10:30'), { start_time: '09:00', end_time: '10:30' })
  assert.deepEqual(normalizeRuleTimes('09:00', '08:00'), { start_time: '09:00', end_time: '10:00' })
  assert.deepEqual(normalizeRuleTimes('09:00', '09:00'), { start_time: '09:00', end_time: '10:00' })
  assert.deepEqual(normalizeRuleTimes('09:00', null), { start_time: '09:00', end_time: '10:00' })
  assert.deepEqual(normalizeRuleTimes('23:30', ''), { start_time: '23:30', end_time: '23:59' })
})

test('normalizeRecurringRule: 不正な日付を捨て、終了日 < 開始日は開始日に揃える', () => {
  const r = normalizeRecurringRule({ id: 'x', title: ' a ', weekdays: '1', start_date: '2026-12-20', end_date: '2026-12-01', generated_until: 'bad' })
  assert.equal(r.title, 'a')
  assert.equal(r.end_date, '2026-12-20')
  assert.equal(r.generated_until, null)
  assert.equal(r.active, true)
  assert.equal(normalizeRecurringRule({ id: 'x', title: 'a', weekdays: '1', active: 0 }).active, false)
})

test('formatRuleLabel', () => {
  assert.equal(formatRuleLabel(rule()), '毎週 月・水・金 10:00–11:00')
  assert.equal(formatRuleLabel(rule({ weekdays: '1,2,3,4,5', start_time: null })), '平日 終日')
  assert.equal(formatRuleLabel(rule({ weekdays: '0,1,2,3,4,5,6' })), '毎日 10:00–11:00')
  assert.equal(formatRuleLabel(rule({ weekdays: '0,6' })), '毎週 土・日 10:00–11:00')
})

test('planOccurrences: 今日から 7 日分の曜日一致日だけ', () => {
  const { dates, generatedUntil } = planOccurrences(rule(), MON)
  assert.deepEqual(dates, ['2026-12-14', '2026-12-16', '2026-12-18'])
  assert.equal(generatedUntil, '2026-12-20')
})

test('planOccurrences: 生成済み範囲は作らない（2 回目は重複しない・削除した回も復活しない）', () => {
  const first = planOccurrences(rule(), MON)
  const again = planOccurrences({ ...rule(), generated_until: first.generatedUntil }, MON)
  assert.deepEqual(again.dates, [])
  assert.equal(again.generatedUntil, first.generatedUntil)
  // 翌日は 1 日分だけ範囲が進む（12/21 は月曜）
  const next = planOccurrences({ ...rule(), generated_until: first.generatedUntil }, '2026-12-15')
  assert.deepEqual(next.dates, ['2026-12-21'])
  assert.equal(next.generatedUntil, '2026-12-21')
})

test('planOccurrences: 長期間起動しなくても過去日は作らない', () => {
  const { dates } = planOccurrences({ ...rule(), generated_until: '2026-10-01' }, MON)
  assert.deepEqual(dates, ['2026-12-14', '2026-12-16', '2026-12-18'])
})

test('planOccurrences: 開始日より前・終了日より後は作らない', () => {
  assert.deepEqual(planOccurrences(rule({ start_date: '2026-12-16' }), MON).dates, ['2026-12-16', '2026-12-18'])
  const ended = planOccurrences(rule({ end_date: '2026-12-16' }), MON)
  assert.deepEqual(ended.dates, ['2026-12-14', '2026-12-16'])
  assert.equal(ended.generatedUntil, '2026-12-16')
  // 終了済みのルールは何もしない
  const past = planOccurrences(rule({ end_date: '2026-12-01' }), MON)
  assert.deepEqual(past.dates, [])
  assert.equal(past.generatedUntil, null)
  // 開始日が 1 週間より先なら何もしない
  assert.deepEqual(planOccurrences(rule({ start_date: '2027-01-10' }), MON).dates, [])
})

test('planOccurrences: 停止中・曜日なし・タイトルなし・不正な today は作らない', () => {
  assert.deepEqual(planOccurrences(rule({ active: false }), MON).dates, [])
  assert.deepEqual(planOccurrences(rule({ weekdays: '' }), MON).dates, [])
  assert.deepEqual(planOccurrences(rule({ title: '  ' }), MON).dates, [])
  assert.deepEqual(planOccurrences(rule(), 'not-a-date').dates, [])
})

test('isUntouchedOccurrence: 完了・着手・待ち・編集済み・作業記録ありは対象外', () => {
  const base = { id: 't1', status: 'TODO', workflow_state: null, created_at: 'a', updated_at: 'a' }
  assert.equal(isUntouchedOccurrence(base), true)
  assert.equal(isUntouchedOccurrence({ ...base, status: 'DONE' }), false)
  assert.equal(isUntouchedOccurrence({ ...base, workflow_state: 'doing' }), false)
  assert.equal(isUntouchedOccurrence({ ...base, waiting_since: 'x' }), false)
  assert.equal(isUntouchedOccurrence({ ...base, updated_at: 'b' }), false)
  assert.equal(isUntouchedOccurrence(base, [{ task_id: 't1' }]), false)
})

test('withdrawableOccurrenceIds: 同じルール・今日以降・未着手・子なしだけ', () => {
  const t = (id, over) => ({ id, status: 'TODO', recurrence: 'rr1', scheduled_date: MON, created_at: 'a', updated_at: 'a', ...over })
  const state = {
    tasks: [
      t('keep-past', { scheduled_date: '2026-12-11' }),
      t('today'),
      t('future', { scheduled_date: '2026-12-16' }),
      t('done', { status: 'DONE' }),
      t('other-rule', { recurrence: 'rr2' }),
      t('has-child'),
      { id: 'child', parent_id: 'has-child', status: 'TODO' },
      t('logged'),
    ],
    timeEntries: [{ task_id: 'logged' }],
  }
  assert.deepEqual(withdrawableOccurrenceIds(state, 'rr1', MON), ['today', 'future'])
})

test('occurrencesToCreate: ルール変更で作り直すとき、残した回と同じ日は作らない', () => {
  // 月曜分は完了済みで残っている。generated_until は取り下げで昨日に戻っている
  const r = { ...rule({ start_time: '13:00' }), generated_until: '2026-12-13' }
  const tasks = [
    { id: 'done-mon', recurrence: 'rr1', scheduled_date: '2026-12-14', status: 'DONE' },
    { id: 'other', recurrence: 'rr2', scheduled_date: '2026-12-16' },
  ]
  const { dates, generatedUntil } = occurrencesToCreate(r, MON, tasks)
  assert.deepEqual(dates, ['2026-12-16', '2026-12-18'])
  assert.equal(generatedUntil, '2026-12-20')
})

// ── 予定（kind = 'event'）─────────────────────

test('normalizeRuleKind: event 以外は task（既存ルール・不正値は従来どおりタスク）', () => {
  assert.equal(normalizeRuleKind('event'), 'event')
  assert.equal(normalizeRuleKind('task'), 'task')
  assert.equal(normalizeRuleKind(undefined), 'task')
  assert.equal(normalizeRuleKind('EVENT'), 'task')
  assert.equal(rule().kind, 'task')
  assert.equal(rule({ kind: 'event' }).kind, 'event')
  assert.equal(isEventRule(rule({ kind: 'event' })), true)
  assert.equal(isEventRule(rule()), false)
  assert.equal(isEventRule(null), false)
})

test('planOccurrences / occurrencesToCreate: 予定はタスクを作らず generated_until も進めない', () => {
  const r = { ...rule({ kind: 'event' }), generated_until: '2026-12-13' }
  assert.deepEqual(planOccurrences(r, MON), { dates: [], generatedUntil: '2026-12-13' })
  assert.deepEqual(occurrencesToCreate(r, MON, []), { dates: [], generatedUntil: '2026-12-13' })
})

test('planOccurrences: 予定からタスクに戻すと今日から作る（過去には遡らない）', () => {
  // 予定にしていた間に generated_until は古いまま
  const r = { ...rule({ kind: 'task' }), generated_until: '2026-11-30' }
  assert.deepEqual(planOccurrences(r, MON).dates, ['2026-12-14', '2026-12-16', '2026-12-18'])
})

test('recurringEventsOn: 曜日が合う予定ルールだけ、終日が先・開始時刻順', () => {
  const rules = [
    rule({ id: 'meet', title: '朝会', kind: 'event', weekdays: '1,2,3,4,5', start_time: '09:30', end_time: '09:45', project_id: 'p1' }),
    rule({ id: 'early', title: '早朝', kind: 'event', weekdays: '1', start_time: '08:00', end_time: '08:15' }),
    rule({ id: 'allday', title: '在宅', kind: 'event', weekdays: '1', start_time: null }),
    rule({ id: 'task', title: '業務記録', kind: 'task', weekdays: '1' }),
    rule({ id: 'wed', title: '水曜だけ', kind: 'event', weekdays: '3' }),
  ]
  const evs = recurringEventsOn(rules, MON)
  assert.deepEqual(evs.map((e) => e.rule_id), ['allday', 'early', 'meet'])
  assert.deepEqual(evs[2], {
    id: 'meet@2026-12-14',
    rule_id: 'meet',
    title: '朝会',
    date: MON,
    start_time: '09:30',
    end_time: '09:45',
    project_id: 'p1',
    category_id: null,
    tag_id: null,
  })
  assert.equal(evs[0].start_time, null)
})

test('recurringEventsOn: 停止中・タイトルなし・開始日前・終了日後・不正な日付は出さない', () => {
  const ev = (over) => rule({ kind: 'event', weekdays: '1', ...over })
  assert.deepEqual(recurringEventsOn([ev({ active: false })], MON), [])
  assert.deepEqual(recurringEventsOn([{ ...ev(), title: '' }], MON), [])
  assert.deepEqual(recurringEventsOn([ev({ start_date: '2026-12-15' })], MON), [])
  assert.deepEqual(recurringEventsOn([ev({ end_date: '2026-12-13' })], MON), [])
  assert.equal(recurringEventsOn([ev({ start_date: MON, end_date: MON })], MON).length, 1)
  assert.deepEqual(recurringEventsOn([ev()], 'bad'), [])
  assert.deepEqual(recurringEventsOn(undefined, MON), [])
})

test('recurringEventsOn: 同じルールのタスクがその日に残っていれば重ねて出さない', () => {
  const rules = [rule({ kind: 'event', weekdays: '1,3' })]
  const tasks = [
    { id: 'kept', recurrence: 'rr1', scheduled_date: MON, status: 'DONE' },
    { id: 'other', recurrence: 'rr9', scheduled_date: '2026-12-16' },
  ]
  assert.deepEqual(recurringEventsOn(rules, MON, tasks), [])
  assert.equal(recurringEventsOn(rules, '2026-12-16', tasks).length, 1)
})
