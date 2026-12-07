import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isWaiting, isFollowUpDue, waitingDays, waitingLabel, overdueTasks,
  todayPicks, applyTodayPicks, togglePickIds, nextBusinessDay,
} from './dailyFlow.js'

const T = (o) => ({ id: o.id ?? 't', status: 'TODO', scheduled_date: null, console_end_date: null, ...o })

test('待ち判定は TODO かつ waiting_since あり', () => {
  assert.equal(isWaiting(T({ waiting_since: '2026-12-01T00:00:00Z' })), true)
  assert.equal(isWaiting(T({ waiting_since: null })), false)
  assert.equal(isWaiting(T({ status: 'DONE', waiting_since: '2026-12-01' })), false)
})

test('フォロー日と待ち日数', () => {
  const t = T({ waiting_since: '2026-12-04T09:00:00Z', waiting_for: '山田', follow_up_date: '2026-12-07' })
  assert.equal(isFollowUpDue(t, '2026-12-06'), false)
  assert.equal(isFollowUpDue(t, '2026-12-07'), true)
  assert.equal(waitingDays(t, '2026-12-07'), 3)
  assert.equal(waitingLabel(t, '2026-12-07'), '待ち · 山田 · 3日')
})

test('期限切れから待ちを除く', () => {
  const tasks = [
    T({ id: 'a', scheduled_date: '2026-12-05' }),
    T({ id: 'b', scheduled_date: '2026-12-03', waiting_since: '2026-12-04' }),
    T({ id: 'c', scheduled_date: '2026-12-07' }),
    T({ id: 'd', scheduled_date: '2026-12-01' }),
  ]
  assert.deepEqual(overdueTasks(tasks, '2026-12-07').map((t) => t.id), ['d', 'a'])
})

test('今日の3つの置き換えと並び', () => {
  const tasks = [
    T({ id: 'a', today_pick_date: '2026-12-07', today_pick_order: 1 }),
    T({ id: 'b' }),
    T({ id: 'c', today_pick_date: '2026-12-06', today_pick_order: 1 }),
  ]
  const next = applyTodayPicks(tasks, ['b', 'c'], '2026-12-07', 'now')
  assert.equal(next[0].today_pick_date, null)
  assert.deepEqual(todayPicks(next, '2026-12-07').map((t) => t.id), ['b', 'c'])
  // 変更なしなら同じ参照
  const same = applyTodayPicks(next, ['b', 'c'], '2026-12-07', 'later')
  assert.equal(same[1], next[1])
})

test('pick の付け外しは上限3', () => {
  assert.deepEqual(togglePickIds(['a', 'b', 'c'], 'd'), ['a', 'b', 'c'])
  assert.deepEqual(togglePickIds(['a', 'b'], 'a'), ['b'])
  assert.deepEqual(togglePickIds(['a'], 'b'), ['a', 'b'])
})

test('次の営業日は土日祝を飛ばす', () => {
  assert.equal(nextBusinessDay('2026-12-04'), '2026-12-07') // 金 → 月
  assert.equal(nextBusinessDay('2026-12-30'), '2026-12-31')
  assert.equal(nextBusinessDay('2027-01-08'), '2027-01-12') // 金 → 成人の日(1/11)を飛ばして火
})
