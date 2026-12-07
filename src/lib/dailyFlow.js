// 日々の流れ（待ち状態・今日の3つ・期限切れ）に関する純関数。
// 待ち = status が TODO のまま waiting_since が入っているタスク。status を増やさないので
// 完了・依存・WBS ロールアップ・Excel・リマインダの既存判定はそのまま動く。

import { addDays, diffDays, taskConsoleEndDate } from './date.js'
import { getJapaneseHolidays, isJapaneseBusinessDay } from './holidays.js'

export const TODAY_PICK_LIMIT = 3

/** 待ちを解除するときのパッチ（完了時にも使う）。 */
export const CLEAR_WAITING = Object.freeze({
  waiting_since: null,
  waiting_for: null,
  follow_up_date: null,
})

export function isWaiting(task) {
  return !!task && task.status === 'TODO' && !!task.waiting_since
}

/** 待ちタスクのフォロー日が来ている（今日以前）。 */
export function isFollowUpDue(task, today) {
  return isWaiting(task) && !!task.follow_up_date && task.follow_up_date <= today
}

/** 待ち始めてからの日数（0 = 今日から）。 */
export function waitingDays(task, today) {
  if (!isWaiting(task)) return 0
  const since = String(task.waiting_since).slice(0, 10)
  return Math.max(0, diffDays(since, today))
}

/** 「待ち · ◯◯ · 3日」形式の短い表示。 */
export function waitingLabel(task, today) {
  if (!isWaiting(task)) return ''
  const parts = ['待ち']
  if (task.waiting_for) parts.push(task.waiting_for)
  const days = waitingDays(task, today)
  parts.push(days === 0 ? '今日から' : `${days}日`)
  return parts.join(' · ')
}

/** 期限切れ（Today の「昨日までの残り」）: 待ちは除く。古い順。 */
export function overdueTasks(tasks, today) {
  return tasks
    .filter((t) => t.status === 'TODO' && !isWaiting(t) && t.scheduled_date && taskConsoleEndDate(t) < today)
    .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date))
}

/** その日の「今日の3つ」を ①②③ 順で返す（完了済みも含む）。 */
export function todayPicks(tasks, today) {
  return tasks
    .filter((t) => t.today_pick_date === today)
    .sort((a, b) => (a.today_pick_order ?? 0) - (b.today_pick_order ?? 0))
    .slice(0, TODAY_PICK_LIMIT)
}

/**
 * 「今日の3つ」を ids の順で置き換えたタスク配列を返す（reducer 用）。
 * 今日の pick から外れたタスクは null に戻す。変わらないタスクは同じ参照のまま。
 */
export function applyTodayPicks(tasks, ids, today, now) {
  const order = new Map(ids.slice(0, TODAY_PICK_LIMIT).map((id, i) => [id, i + 1]))
  return tasks.map((t) => {
    const nextOrder = order.get(t.id)
    if (nextOrder != null) {
      if (t.today_pick_date === today && t.today_pick_order === nextOrder) return t
      return { ...t, today_pick_date: today, today_pick_order: nextOrder, updated_at: now }
    }
    if (t.today_pick_date === today) {
      return { ...t, today_pick_date: null, today_pick_order: null, updated_at: now }
    }
    return t
  })
}

/** pick の付け外し後の id 列（付けるときは末尾。上限を超えたら付けない）。 */
export function togglePickIds(currentIds, id) {
  if (currentIds.includes(id)) return currentIds.filter((x) => x !== id)
  if (currentIds.length >= TODAY_PICK_LIMIT) return currentIds
  return [...currentIds, id]
}

/** 翌営業日以降で最初の営業日（土日・祝日を飛ばす）。 */
export function nextBusinessDay(from) {
  let d = addDays(from, 1)
  for (let i = 0; i < 14; i++) {
    const holidays = getJapaneseHolidays(Number(d.slice(0, 4)))
    if (isJapaneseBusinessDay(d, holidays)) return d
    d = addDays(d, 1)
  }
  return d
}
