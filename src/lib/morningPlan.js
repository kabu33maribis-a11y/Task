// 朝の段取り画面の設定（ON/OFF）と「今日はもう出したか」の記録。
import { useSyncExternalStore } from 'react'
import { filterVisibleInboxTasks } from './wbs.js'
import { taskCoversDate } from './date.js'
import { isFollowUpDue, isWaiting, overdueTasks } from './dailyFlow.js'

export const MORNING_PLAN_ENABLED_KEY = 'taskmanager.morningPlan.enabled'
export const MORNING_PLAN_LAST_SHOWN_KEY = 'taskmanager.morningPlan.lastShown'

const listeners = new Set()

/** 既定 ON。 */
export function getMorningPlanEnabled() {
  try {
    return localStorage.getItem(MORNING_PLAN_ENABLED_KEY) !== '0'
  } catch {
    return true
  }
}

export function setMorningPlanEnabled(on) {
  try {
    localStorage.setItem(MORNING_PLAN_ENABLED_KEY, on ? '1' : '0')
  } catch {
    /* ignore */
  }
  listeners.forEach((l) => l())
}

function subscribe(cb) {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

export function useMorningPlanEnabled() {
  return useSyncExternalStore(subscribe, getMorningPlanEnabled, () => true)
}

export function markMorningPlanShown(today) {
  try {
    localStorage.setItem(MORNING_PLAN_LAST_SHOWN_KEY, today)
  } catch {
    /* ignore */
  }
}

function lastShown() {
  try {
    return localStorage.getItem(MORNING_PLAN_LAST_SHOWN_KEY)
  } catch {
    return null
  }
}

/**
 * 段取り画面に並べる3列（＋フォロー日の来た待ち）。
 * 非表示プロジェクトは除く。プロジェクトフィルタは掛けない（朝は全体を見る）。
 */
export function morningPlanColumns(tasks, today, hiddenIds) {
  const visible = tasks.filter((t) => !(t.project_id && hiddenIds?.has(t.project_id)))
  const followUps = visible.filter((t) => isFollowUpDue(t, today))
  const overdue = overdueTasks(visible, today)
  const parentIds = new Set(visible.map((t) => t.parent_id).filter(Boolean))
  const todays = visible
    .filter((t) => t.status === 'TODO' && !isWaiting(t) && !parentIds.has(t.id) && taskCoversDate(t, today))
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
  const inbox = filterVisibleInboxTasks(tasks, { hiddenIds })
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
  return { followUps, overdue, todays, inbox }
}

/** 起動時に自動で出すか: 設定 ON・今日まだ出していない・振り分ける対象がある。 */
export function shouldAutoShowMorningPlan(tasks, today, hiddenIds) {
  if (!getMorningPlanEnabled()) return false
  if (lastShown() === today) return false
  const c = morningPlanColumns(tasks, today, hiddenIds)
  return c.followUps.length + c.overdue.length + c.todays.length + c.inbox.length > 0
}
