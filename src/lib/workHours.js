// 休憩時間（昼休憩 12:00〜13:00・毎日・固定）の定数と純関数。React・DB に依存しない。
// 使う所: 一日表示・WBS 時間軸の休憩帯、作業計画書の予定時間、取り組みの実績（休憩分を除く）。

export const BREAK_START_MINS = 12 * 60
export const BREAK_END_MINS = 13 * 60
export const BREAK_LABEL = '休憩'

/** 0:00 からの分数の区間 [startMins, endMins) が休憩と重なる分。 */
export function breakOverlapMinutes(startMins, endMins) {
  if (!(endMins > startMins)) return 0
  return Math.max(0, Math.min(endMins, BREAK_END_MINS) - Math.max(startMins, BREAK_START_MINS))
}

/** 同じ日の区間 [startMins, endMins) から休憩を除いた作業分。 */
export function workMinutesInDay(startMins, endMins) {
  if (!(endMins > startMins)) return 0
  return endMins - startMins - breakOverlapMinutes(startMins, endMins)
}

/** その 1 時間（hour 時〜hour+1 時）が丸ごと休憩か。時間軸の帯の色分け用。 */
export function isBreakHour(hour) {
  return hour * 60 >= BREAK_START_MINS && (hour + 1) * 60 <= BREAK_END_MINS
}

/**
 * 2 つの時刻の間に入る休憩の長さ（ミリ秒）。日をまたぐ場合は各日の休憩を足す。
 * 休憩はローカル時刻で数える。不正・逆転は 0。
 */
export function breakMsBetween(startIso, endIso) {
  const a = new Date(startIso).getTime()
  const b = new Date(endIso).getTime()
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return 0
  const first = new Date(a)
  let total = 0
  for (let i = 0; ; i++) {
    const y = first.getFullYear()
    const m = first.getMonth()
    const d = first.getDate() + i
    const dayStart = new Date(y, m, d).getTime()
    if (dayStart >= b) break
    const bs = new Date(y, m, d, 0, BREAK_START_MINS).getTime()
    const be = new Date(y, m, d, 0, BREAK_END_MINS).getTime()
    total += Math.max(0, Math.min(b, be) - Math.max(a, bs))
  }
  return total
}
