// ミニ窓まわりの純関数（React・DB・Tauri に依存しない）。
// main 側（src/hooks/useMiniBridge.js）が state から payload を作り、ミニ窓（src/mini/MiniApp.jsx）が描画する。
// 仕様: docs/features/mini_window_specification.md

import { normalizeTimeStr, taskCoversDate } from './date.js'
import { isWaiting, todayPicks, waitingLabel } from './dailyFlow.js'
import { localDateOf, rollupEffort } from './timeTracking.js'
import { recurringEventsOn } from './recurringRules.js'

/** 割り込みで積む「戻り先」の上限。 */
export const RETURN_STACK_LIMIT = 5
/** 割り込みメモ（タスク名）の上限文字数。 */
export const CAPTURE_MAX_LENGTH = 200
/** 取り組みメモ（作業記録の note）の上限文字数。 */
export const FOCUS_NOTE_MAX_LENGTH = 200
/** タイムボックスの選択肢（分）。 */
export const TIMEBOX_PRESETS = Object.freeze([15, 25, 50])
/** タイムボックスとして受け付ける長さ（分）。 */
export const TIMEBOX_MAX_MINUTES = 240
/** これより前に終わったタイムボックスは通知しない（再起動後の古い通知を出さない）。 */
export const TIMEBOX_NOTIFY_GRACE_MS = 5 * 60 * 1000
/** ミニ窓に送る「今日の予定」の上限件数。 */
export const UPCOMING_LIMIT = 30

export function isUnfinished(task) {
  return !!task && task.status === 'TODO' && !isWaiting(task)
}

/** 次に取り組む候補: 今日の3つのうち、現在より後ろの未完了 → 先頭に戻って未完了。 */
export function nextPick(picks, currentId) {
  const idx = picks.findIndex((t) => t.id === currentId)
  const ordered = idx >= 0 ? [...picks.slice(idx + 1), ...picks.slice(0, idx)] : picks
  return ordered.find((t) => t.id !== currentId && isUnfinished(t)) ?? null
}

/** 文字列を 1 行に整える（改行・連続空白を詰め、上限で切る）。文字列以外は ''。 */
export function sanitizeLine(input, max) {
  if (typeof input !== 'string') return ''
  return input.replace(/\s+/g, ' ').trim().slice(0, max)
}

// ── 戻り先（割り込み） ─────────────────────────────

function cleanStack(stack) {
  return Array.isArray(stack) ? stack.filter((id) => typeof id === 'string' && id) : []
}

/** 割り込みで fromId → toId に切り替えるときの戻り先。fromId を積み、toId は除く。 */
export function pushReturn(stack, fromId, toId) {
  const base = cleanStack(stack).filter((id) => id !== fromId && id !== toId)
  if (fromId && fromId !== toId) base.push(fromId)
  return base.slice(-RETURN_STACK_LIMIT)
}

/** 予定どおりの切り替え（今日の3つ・次へ）: 戻り先はそのまま、切り替え先だけ除く。 */
export function retainReturn(stack, toId) {
  return cleanStack(stack).filter((id) => id !== toId)
}

/**
 * 戻り先の最後に積んだものから、まだ取り組めるもの（未完了・待ちでない・存在する）を探す。
 * @returns {{ taskId: string, rest: string[] } | null} rest = 戻った後に残る戻り先
 */
export function popReturn(stack, tasks) {
  const ids = cleanStack(stack)
  for (let i = ids.length - 1; i >= 0; i -= 1) {
    const task = tasks.find((t) => t.id === ids[i])
    if (isUnfinished(task)) return { taskId: ids[i], rest: ids.slice(0, i) }
  }
  return null
}

// ── 今日の予定 ────────────────────────────────

/** 'YYYY-MM-DD' + 'HH:mm' をローカル時刻として ISO 文字列にする。 */
function localIso(date, time) {
  const d = new Date(`${date}T${time}:00`)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

/**
 * 今日の時刻付きの予定（開始時刻・期限日時）を時刻順に返す。過ぎたものも含む（ミニ窓側で現在時刻と比べる）。
 * - start: 今日にかかる未完了タスクの start_time（取り組み中のタスク自身は除く）
 * - due: 今日が期限日の未完了タスクの due_at
 * - start: 定期ルールの「予定」（recurringEventsOn の結果）のうち時刻があるもの
 * @returns {{ id: string, title: string, at: string, kind: 'start'|'due' }[]}
 */
export function upcomingEvents(tasks, { today, currentId = null, events = [] } = {}) {
  const out = []
  for (const e of events) {
    const time = normalizeTimeStr(String(e.start_time ?? '').slice(0, 5))
    const at = time && localIso(today, time)
    if (at) out.push({ id: e.id, title: e.title, at, kind: 'start' })
  }
  for (const t of tasks) {
    if (t.status !== 'TODO') continue
    if (t.id !== currentId && t.start_time && taskCoversDate(t, today)) {
      const time = normalizeTimeStr(String(t.start_time).slice(0, 5))
      const at = time && localIso(today, time)
      if (at) out.push({ id: t.id, title: t.title, at, kind: 'start' })
    }
    if (t.due_at && localDateOf(t.due_at) === today) {
      const ms = Date.parse(t.due_at)
      if (Number.isFinite(ms)) out.push({ id: t.id, title: t.title, at: new Date(ms).toISOString(), kind: 'due' })
    }
  }
  return out.sort((a, b) => a.at.localeCompare(b.at)).slice(0, UPCOMING_LIMIT)
}

/** 現在時刻より後の最初の予定。 */
export function nextUpcoming(events, nowMs) {
  return (events ?? []).find((e) => Date.parse(e.at) > nowMs) ?? null
}

/** 「25分」「1時間5分」形式（分は切り上げ）。 */
export function formatUntil(ms) {
  const mins = Math.max(1, Math.ceil(ms / 60000))
  const h = Math.floor(mins / 60)
  const m = mins % 60
  if (!h) return `${m}分`
  return m ? `${h}時間${m}分` : `${h}時間`
}

// ── タイムボックス ────────────────────────────

/** 受け付けるタイムボックスの分数か。 */
export function coerceTimeboxMinutes(v) {
  const n = Number(v)
  if (!Number.isInteger(n) || n < 1 || n > TIMEBOX_MAX_MINUTES) return null
  return n
}

/** 終了を通知してよいか（終了時刻を過ぎていて、古すぎない）。 */
export function shouldNotifyTimebox(endsAt, nowMs) {
  const end = Date.parse(endsAt)
  if (!Number.isFinite(end)) return false
  return end <= nowMs && nowMs - end <= TIMEBOX_NOTIFY_GRACE_MS
}

// ── payload ────────────────────────────────

/** 取り組み中タスクのチェックリスト（並び順）。 */
function checklistOf(checklistItems, taskId) {
  return (checklistItems ?? [])
    .filter((i) => i.task_id === taskId)
    .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    .map((i) => ({ id: i.id, title: i.title, done: !!i.done }))
}

/**
 * ミニ窓に送る payload（純関数）。
 * focus = focusSession の値 { taskId, startedAt, returnTo, note, timebox } | null
 */
export function buildMiniState({ tasks, projectMap, focus, today, timeEntries = [], checklistItems = [], recurringRules = [] }) {
  const picks = todayPicks(tasks, today)
  const task = focus ? tasks.find((t) => t.id === focus.taskId) ?? null : null
  const next = nextPick(picks, task?.id ?? null)
  const back = task ? popReturn(focus.returnTo, tasks) : null
  const backTask = back ? tasks.find((t) => t.id === back.taskId) : null
  const effort = task ? rollupEffort(tasks, timeEntries).get(task.id) : null
  return {
    task: task
      ? {
          id: task.id,
          title: task.title,
          projectName: (task.project_id && projectMap.get(task.project_id)?.name) || '',
          status: task.status,
          waitingLabel: waitingLabel(task, today) || undefined,
        }
      : null,
    startedAt: task ? focus.startedAt : null,
    effort: task ? { estimate: effort?.estimate ?? null, actual: effort?.actual ?? 0 } : null,
    checklist: task ? checklistOf(checklistItems, task.id) : [],
    note: task ? focus.note ?? '' : '',
    timebox: task ? focus.timebox ?? null : null,
    returnTo: backTask ? { id: backTask.id, title: backTask.title } : null,
    picks: picks.map((t, i) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      order: t.today_pick_order ?? i + 1,
    })),
    next: next ? { id: next.id, title: next.title } : null,
    upcoming: upcomingEvents(tasks, {
      today,
      currentId: task?.id ?? null,
      events: recurringEventsOn(recurringRules, today, tasks),
    }),
  }
}
