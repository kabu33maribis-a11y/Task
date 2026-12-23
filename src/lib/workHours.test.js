import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  BREAK_START_MINS,
  BREAK_END_MINS,
  breakOverlapMinutes,
  workMinutesInDay,
  isBreakHour,
  breakMsBetween,
} from './workHours.js'

const H = (h, m = 0) => h * 60 + m
const MIN = 60000

test('休憩は 12:00〜13:00', () => {
  assert.equal(BREAK_START_MINS, H(12))
  assert.equal(BREAK_END_MINS, H(13))
})

test('breakOverlapMinutes: 重なる分だけ。境目ちょうど・逆転は 0', () => {
  assert.equal(breakOverlapMinutes(H(9), H(18)), 60)
  assert.equal(breakOverlapMinutes(H(11, 30), H(12, 30)), 30)
  assert.equal(breakOverlapMinutes(H(12, 15), H(12, 45)), 30)
  assert.equal(breakOverlapMinutes(H(9), H(12)), 0)
  assert.equal(breakOverlapMinutes(H(13), H(18)), 0)
  assert.equal(breakOverlapMinutes(H(14), H(10)), 0)
})

test('workMinutesInDay: 9〜18 時は 8 時間、休憩だけなら 0', () => {
  assert.equal(workMinutesInDay(H(9), H(18)), 480)
  assert.equal(workMinutesInDay(H(10), H(11)), 60)
  assert.equal(workMinutesInDay(H(12), H(13)), 0)
  assert.equal(workMinutesInDay(H(18), H(9)), 0)
})

test('isBreakHour: 12 時台だけ', () => {
  assert.equal(isBreakHour(12), true)
  assert.equal(isBreakHour(11), false)
  assert.equal(isBreakHour(13), false)
})

test('breakMsBetween: ローカル時刻で数え、日をまたぐと各日の休憩を足す', () => {
  assert.equal(breakMsBetween('2026-01-05T11:30:00', '2026-01-05T13:30:00'), 60 * MIN)
  assert.equal(breakMsBetween('2026-01-05T12:20:00', '2026-01-05T12:50:00'), 30 * MIN)
  assert.equal(breakMsBetween('2026-01-05T09:00:00', '2026-01-05T12:00:00'), 0)
  assert.equal(breakMsBetween('2026-01-05T13:00:00', '2026-01-05T18:00:00'), 0)
  assert.equal(breakMsBetween('2026-01-05T12:30:00', '2026-01-06T12:30:00'), 60 * MIN)
  assert.equal(breakMsBetween('2026-01-05T09:00:00', '2026-01-07T18:00:00'), 3 * 60 * MIN)
})

test('breakMsBetween: 不正・逆転は 0', () => {
  assert.equal(breakMsBetween('x', '2026-01-05T13:00:00'), 0)
  assert.equal(breakMsBetween('2026-01-05T13:00:00', '2026-01-05T11:00:00'), 0)
  assert.equal(breakMsBetween(null, null), 0)
})
