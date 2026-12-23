import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  parseDuration,
  formatMinutes,
  formatDurationInput,
  minutesBetween,
  timerEntryDraft,
  rollupEffort,
  effortStatus,
  entriesInRange,
  sumMinutesBy,
  MAX_TIMER_MINUTES,
} from './timeTracking.js'

test('parseDuration: いろいろな書き方を分にする', () => {
  assert.equal(parseDuration('90'), 90)
  assert.equal(parseDuration('90m'), 90)
  assert.equal(parseDuration('90分'), 90)
  assert.equal(parseDuration('1.5h'), 90)
  assert.equal(parseDuration('1.5時間'), 90)
  assert.equal(parseDuration('1h30m'), 90)
  assert.equal(parseDuration('1時間30分'), 90)
  assert.equal(parseDuration('1:30'), 90)
  assert.equal(parseDuration('１ｈ'), 60)
  assert.equal(parseDuration('0.5d'), 240)
  assert.equal(parseDuration('2日'), 960)
})

test('parseDuration: 解釈できない・0 以下は null', () => {
  assert.equal(parseDuration(''), null)
  assert.equal(parseDuration('abc'), null)
  assert.equal(parseDuration('0'), null)
  assert.equal(parseDuration('h'), null)
  assert.equal(parseDuration(null), null)
})

test('formatMinutes / formatDurationInput', () => {
  assert.equal(formatMinutes(45), '45分')
  assert.equal(formatMinutes(90), '1時間30分')
  assert.equal(formatMinutes(120), '2時間')
  assert.equal(formatDurationInput(90), '1h30m')
  assert.equal(formatDurationInput(120), '2h')
  assert.equal(formatDurationInput(30), '30m')
  assert.equal(formatDurationInput(null), '')
})

test('minutesBetween は切り捨て・逆転は 0', () => {
  assert.equal(minutesBetween('2026-01-01T00:00:00Z', '2026-01-01T00:01:59Z'), 1)
  assert.equal(minutesBetween('2026-01-01T01:00:00Z', '2026-01-01T00:00:00Z'), 0)
})

test('timerEntryDraft: 1 分未満は記録しない', () => {
  assert.equal(
    timerEntryDraft({ taskId: 't1', startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T00:00:30Z' }),
    null,
  )
})

test('timerEntryDraft: 上限で打ち切り、メモを残す', () => {
  const d = timerEntryDraft({ taskId: 't1', startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-02T00:00:00Z' })
  assert.equal(d.minutes, MAX_TIMER_MINUTES)
  assert.match(d.note, /打ち切り/)
  const ok = timerEntryDraft({ taskId: 't1', startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T00:25:00Z' })
  assert.equal(ok.minutes, 25)
  assert.equal(ok.note, null)
  assert.equal(ok.task_id, 't1')
})

test('timerEntryDraft: 取り組みメモを note に入れ、打ち切りのメモと併記する', () => {
  const d = timerEntryDraft({
    taskId: 't1',
    startedAt: '2026-01-01T00:00:00Z',
    endedAt: '2026-01-01T00:30:00Z',
    note: '  一次回答まで ',
  })
  assert.equal(d.note, '一次回答まで')
  const long = timerEntryDraft({
    taskId: 't1',
    startedAt: '2026-01-01T00:00:00Z',
    endedAt: '2026-01-02T00:00:00Z',
    note: '設計',
  })
  assert.match(long.note, /^設計 \/ 計測 .*打ち切り$/)
  const blank = timerEntryDraft({ taskId: 't1', startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T00:05:00Z', note: '   ' })
  assert.equal(blank.note, null)
})

test('timerEntryDraft: 昼休憩（12〜13 時）と重なる分を除き、メモに残す', () => {
  const d = timerEntryDraft({ taskId: 't1', startedAt: '2026-01-05T11:30:00', endedAt: '2026-01-05T13:30:00' })
  assert.equal(d.minutes, 60)
  assert.equal(d.note, '休憩 1時間を除外')
  assert.equal(d.work_date, '2026-01-05')

  const part = timerEntryDraft({
    taskId: 't1',
    startedAt: '2026-01-05T11:40:00',
    endedAt: '2026-01-05T12:10:00',
    note: '見積',
  })
  assert.equal(part.minutes, 20)
  assert.equal(part.note, '見積 / 休憩 10分を除外')

  const none = timerEntryDraft({ taskId: 't1', startedAt: '2026-01-05T13:00:00', endedAt: '2026-01-05T14:00:00' })
  assert.equal(none.minutes, 60)
  assert.equal(none.note, null)
})

test('timerEntryDraft: 休憩中だけの計測は記録しない', () => {
  assert.equal(
    timerEntryDraft({ taskId: 't1', startedAt: '2026-01-05T12:05:00', endedAt: '2026-01-05T12:55:00' }),
    null,
  )
})

test('timerEntryDraft: 休憩を除いても上限を超えるなら打ち切りのメモだけ', () => {
  const d = timerEntryDraft({ taskId: 't1', startedAt: '2026-01-05T08:00:00', endedAt: '2026-01-05T22:00:00' })
  assert.equal(d.minutes, MAX_TIMER_MINUTES)
  assert.equal(d.note, '計測 14時間 を 12時間 で打ち切り')
  // 休憩を除くと上限以内に収まる場合は打ち切らない
  const fit = timerEntryDraft({ taskId: 't1', startedAt: '2026-01-05T08:00:00', endedAt: '2026-01-05T20:30:00' })
  assert.equal(fit.minutes, 11 * 60 + 30)
  assert.equal(fit.note, '休憩 1時間を除外')
})

test('rollupEffort: 子の見積を優先し、実績は自身 + 子孫', () => {
  const tasks = [
    { id: 'p', parent_id: null, estimate_minutes: 999 },
    { id: 'a', parent_id: 'p', estimate_minutes: 60 },
    { id: 'b', parent_id: 'p', estimate_minutes: null },
    { id: 'b1', parent_id: 'b', estimate_minutes: 30 },
    { id: 'solo', parent_id: null, estimate_minutes: 45 },
  ]
  const entries = [
    { task_id: 'p', minutes: 10 },
    { task_id: 'a', minutes: 50 },
    { task_id: 'b1', minutes: 40 },
  ]
  const r = rollupEffort(tasks, entries)
  assert.equal(r.get('p').estimate, 90)
  assert.equal(r.get('p').ownEstimate, 999)
  assert.equal(r.get('p').actual, 100)
  assert.equal(r.get('p').ownActual, 10)
  assert.equal(r.get('b').estimate, 30)
  assert.equal(r.get('b').actual, 40)
  assert.equal(r.get('solo').estimate, 45)
  assert.equal(r.get('solo').actual, 0)
})

test('rollupEffort: 子に見積がなければ自身の見積', () => {
  const r = rollupEffort(
    [{ id: 'p', parent_id: null, estimate_minutes: 120 }, { id: 'c', parent_id: 'p' }],
    [],
  )
  assert.equal(r.get('p').estimate, 120)
})

test('effortStatus', () => {
  assert.equal(effortStatus(null, 10).level, 'none')
  assert.equal(effortStatus(100, 50).level, 'ok')
  assert.equal(effortStatus(100, 80).level, 'near')
  assert.equal(effortStatus(100, 101).level, 'over')
})

test('entriesInRange / sumMinutesBy', () => {
  const entries = [
    { task_id: 'a', work_date: '2026-03-01', minutes: 30 },
    { task_id: 'b', work_date: '2026-03-15', minutes: 60 },
    { task_id: 'a', work_date: '2026-04-01', minutes: 10 },
  ]
  const march = entriesInRange(entries, '2026-03-01', '2026-03-31')
  assert.equal(march.length, 2)
  assert.deepEqual(sumMinutesBy(march, (e) => e.task_id), [
    { key: 'b', minutes: 60 },
    { key: 'a', minutes: 30 },
  ])
})

test('effortReport: 期間内の合計・プロジェクト別・見積精度（親子は親だけ）', async () => {
  const { effortReport } = await import('./timeTracking.js')
  const tasks = [
    { id: 'p', parent_id: null, project_id: 'A', status: 'DONE', completed_at: '2026-03-20T00:00:00Z', estimate_minutes: null },
    { id: 'c', parent_id: 'p', project_id: 'A', status: 'DONE', completed_at: '2026-03-10T00:00:00Z', estimate_minutes: 60 },
    { id: 'x', parent_id: null, project_id: 'B', status: 'TODO', completed_at: null, estimate_minutes: 30 },
  ]
  const entries = [
    { task_id: 'c', work_date: '2026-03-05', minutes: 90 },
    { task_id: 'x', work_date: '2026-03-06', minutes: 20 },
    { task_id: 'x', work_date: '2026-04-01', minutes: 20 },
    { task_id: 'gone', work_date: '2026-03-06', minutes: 999 },
  ]
  const r = effortReport({
    tasks,
    timeEntries: entries,
    from: '2026-03-01',
    to: '2026-03-31',
    completedInRange: (t) => !!t.completed_at && t.completed_at.startsWith('2026-03'),
  })
  assert.equal(r.total, 110)
  assert.deepEqual(r.byProject, [{ key: 'A', minutes: 90 }, { key: 'B', minutes: 20 }])
  assert.equal(r.estimated.length, 1)
  assert.equal(r.estimated[0].task.id, 'p')
  assert.equal(r.estimateSum, 60)
  assert.equal(r.actualSum, 90)
})
