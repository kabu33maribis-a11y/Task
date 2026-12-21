import { dayOffText } from '../lib/daysOff.js'
import '../styles/daysOff.css'

/** 軸の日付セルの title。祝日とお休みが重なれば両方を出す。 */
export function ganttDayTitle(tick, fallback) {
  const parts = [tick.holiday, tick.dayOff ? dayOffText(tick.dayOff) : null].filter(Boolean)
  return parts.length ? parts.join(' / ') : fallback
}

/** 軸の日付セルに付けるクラス（お休みがあれば ' day-off'） */
export function ganttDayOffClass(tick) {
  return tick.dayOff ? ' day-off' : ''
}

/**
 * ガントのお休み列（斜線）。午前休は列の左半分、午後休は右半分。
 * ticks は軸の日付（dayOff を持つもの）、left はタスク列の幅、colOf は日付 → 列番号。
 */
export default function GanttDayOffCols({ ticks, colOf, left, dayW }) {
  return ticks
    .filter((t) => t.dayOff)
    .map((t) => {
      const part = t.dayOff.part
      const half = part === 'am' || part === 'pm'
      const x = left + colOf(t.d) * dayW + (part === 'pm' ? dayW / 2 : 0)
      return (
        <div
          key={`off-${t.d}`}
          className={`gantt-dayoff-col${half ? ' is-half' : ''}`}
          style={{ left: x, width: half ? dayW / 2 : dayW }}
          aria-hidden="true"
        />
      )
    })
}
