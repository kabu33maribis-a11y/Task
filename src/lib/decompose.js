// AI が出した子タスク案（タイトル + 日数）に、親の期間から具体的な日付を割り当てる。
// 土日・祝日は日数に数えない。順番に並べる（前の子の翌営業日から次の子が始まる）。

import { addDays } from './date.js'
import { getJapaneseHolidays, isJapaneseBusinessDay } from './holidays.js'

function makeBusinessDayChecker() {
  const cache = new Map()
  return (d) => {
    const y = Number(d.slice(0, 4))
    if (!cache.has(y)) cache.set(y, getJapaneseHolidays(y))
    return isJapaneseBusinessDay(d, cache.get(y))
  }
}

/** start〜end（両端含む）の営業日数 */
export function countBusinessDays(start, end) {
  if (!start || !end || end < start) return 0
  const isBiz = makeBusinessDayChecker()
  let n = 0
  for (let d = start; d <= end; d = addDays(d, 1)) if (isBiz(d)) n++
  return n
}

/**
 * @param {Array<{ days: number }>} children
 * @param {string} startDate YYYY-MM-DD（営業日でなければ次の営業日から）
 * @returns {Array<{ start_date: string, end_date: string }>}
 */
export function layoutChildDates(children, startDate) {
  const isBiz = makeBusinessDayChecker()
  const nextBiz = (d) => {
    let x = d
    while (!isBiz(x)) x = addDays(x, 1)
    return x
  }
  let cursor = nextBiz(startDate)
  return children.map((c) => {
    const days = Math.max(1, Math.round(Number(c.days) || 1))
    const start = cursor
    let end = start
    for (let i = 1; i < days; i++) end = nextBiz(addDays(end, 1))
    cursor = nextBiz(addDays(end, 1))
    return { start_date: start, end_date: end }
  })
}
