// 定期タスク（曜日 + 時間）のルールと、ルールから作るタスクの日付を決める純関数。
// 仕様: docs/features/recurring_tasks_specification.md
//
// - ルールは recurringRules（recurring_rules テーブル）。生成したタスクは tasks.recurrence にルール id を持つ
// - 生成するのは「今日〜今日+(horizonDays-1)日」のうち曜日が合う日。過去日には遡らない
// - generated_until（生成済みの最終日）を進めるので、ユーザーが消した回は作り直さない
// - kind = 'event'（予定）のルールはタスクを作らない。表示時に recurringEventsOn で計算する

import { addDays, fromDateStr, normalizeTimeStr } from './date.js'

/** 何日先まで作るか（今日を含めて 7 日 = 1 週間先まで） */
export const RECURRING_HORIZON_DAYS = 7

/** ルールの種類: 'task' = 完了をチェックするタスクを作る / 'event' = タスクを作らず予定として表示だけする */
export const RULE_KINDS = ['task', 'event']

/** 不明な値は 'task'（既存ルールの挙動を変えない） */
export function normalizeRuleKind(v) {
  return v === 'event' ? 'event' : 'task'
}

export const isEventRule = (rule) => normalizeRuleKind(rule?.kind) === 'event'

const WEEK_JP = ['日', '月', '火', '水', '木', '金', '土']
/** 画面の並び（月始まり） */
export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0]
export const WEEKDAY_LABEL = WEEK_JP

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const isDateStr = (v) => typeof v === 'string' && DATE_RE.test(v)

/** "1,3,5" / [1,3,5] → 重複なし・昇順の 0〜6 の配列。不正値は捨てる */
export function parseWeekdays(v) {
  const list = Array.isArray(v) ? v : typeof v === 'string' ? v.split(',') : []
  const out = new Set()
  for (const x of list) {
    if (x === '' || x == null) continue
    const n = Number(String(x).trim())
    if (Number.isInteger(n) && n >= 0 && n <= 6) out.add(n)
  }
  return [...out].sort((a, b) => a - b)
}

const toMins = (t) => {
  const n = normalizeTimeStr(t)
  if (!n) return null
  const [h, m] = n.split(':').map(Number)
  return h * 60 + m
}

/**
 * 時間の組を整える。開始がなければ終日（両方 null）。
 * 終了が無い・開始以前なら開始 + 60 分（日をまたぐなら 23:59）にする。
 */
export function normalizeRuleTimes(start, end) {
  const s = normalizeTimeStr(start)
  if (!s) return { start_time: null, end_time: null }
  const sm = toMins(s)
  const em = toMins(end)
  if (em != null && em > sm) return { start_time: s, end_time: normalizeTimeStr(end) }
  const fixed = Math.min(sm + 60, 23 * 60 + 59)
  const hh = String(Math.floor(fixed / 60)).padStart(2, '0')
  const mm = String(fixed % 60).padStart(2, '0')
  return { start_time: s, end_time: `${hh}:${mm}` }
}

/** 読み込み・保存前の正規化 */
export function normalizeRecurringRule(r) {
  const times = normalizeRuleTimes(r.start_time, r.end_time)
  const start_date = isDateStr(r.start_date) ? r.start_date : null
  let end_date = isDateStr(r.end_date) ? r.end_date : null
  if (start_date && end_date && end_date < start_date) end_date = start_date
  return {
    id: r.id,
    title: String(r.title ?? '').trim(),
    kind: normalizeRuleKind(r.kind),
    weekdays: parseWeekdays(r.weekdays),
    ...times,
    project_id: r.project_id || null,
    category_id: r.category_id || null,
    tag_id: r.tag_id || null,
    priority: r.priority || null,
    start_date,
    end_date,
    active: r.active == null ? true : !!Number(r.active),
    generated_until: isDateStr(r.generated_until) ? r.generated_until : null,
    sort_order: r.sort_order ?? 0,
    created_at: r.created_at ?? null,
    updated_at: r.updated_at ?? null,
  }
}

/** 表示用「毎週 月・水・金 09:00–10:00」 */
export function formatRuleLabel(rule) {
  const days = parseWeekdays(rule.weekdays)
  let dayPart
  if (days.length === 7) dayPart = '毎日'
  else if (days.length === 5 && [1, 2, 3, 4, 5].every((d) => days.includes(d))) dayPart = '平日'
  else if (days.length === 0) dayPart = '曜日未設定'
  else dayPart = `毎週 ${WEEKDAY_ORDER.filter((d) => days.includes(d)).map((d) => WEEK_JP[d]).join('・')}`
  const time = rule.start_time ? `${rule.start_time}–${rule.end_time ?? ''}` : '終日'
  return `${dayPart} ${time}`
}

/**
 * ルールから、今回新しく作る日付を決める。
 * @param {object} rule  正規化済みルール
 * @param {string} today YYYY-MM-DD
 * @returns {{ dates: string[], generatedUntil: string|null }}
 *   generatedUntil は更新後の generated_until（変化なしなら元の値）
 */
export function planOccurrences(rule, today, horizonDays = RECURRING_HORIZON_DAYS) {
  const keep = { dates: [], generatedUntil: rule.generated_until ?? null }
  // 予定はタスクを作らない（generated_until も進めない。タスクに戻したら今日から作る）
  if (!rule.active || !rule.title || isEventRule(rule)) return keep
  const days = new Set(parseWeekdays(rule.weekdays))
  if (!days.size || !isDateStr(today)) return keep

  const horizonEnd = addDays(today, Math.max(1, horizonDays) - 1)
  let from = today
  if (rule.generated_until && addDays(rule.generated_until, 1) > from) from = addDays(rule.generated_until, 1)
  if (rule.start_date && rule.start_date > from) from = rule.start_date
  let to = horizonEnd
  if (rule.end_date && rule.end_date < to) to = rule.end_date
  if (from > to) return keep

  const dates = []
  for (let d = from; d <= to; d = addDays(d, 1)) {
    if (days.has(fromDateStr(d).getDay())) dates.push(d)
  }
  // 期間の最後まで見たので、そこまでを生成済みにする（終了日で切った場合もその日まで）
  const generatedUntil = !keep.generatedUntil || to > keep.generatedUntil ? to : keep.generatedUntil
  return { dates, generatedUntil }
}

/**
 * planOccurrences の結果から、同じルールのタスクが既にある日を除く。
 * ルール変更で作り直すとき、残した回（完了・着手済み）と同じ日を重ねないため。
 */
export function occurrencesToCreate(rule, today, tasks = [], horizonDays = RECURRING_HORIZON_DAYS) {
  const plan = planOccurrences(rule, today, horizonDays)
  if (!plan.dates.length) return plan
  const existing = new Set(tasks.filter((t) => t.recurrence === rule.id).map((t) => t.scheduled_date))
  return { ...plan, dates: plan.dates.filter((d) => !existing.has(d)) }
}

/** 生成されたまま手が付いていない回か（ルール変更時に作り直してよいもの） */
export function isUntouchedOccurrence(task, timeEntries = []) {
  if (!task || task.status !== 'TODO') return false
  if (task.workflow_state) return false
  if (task.waiting_since) return false
  if (task.created_at && task.updated_at && task.created_at !== task.updated_at) return false
  return !timeEntries.some((e) => e.task_id === task.id)
}

/**
 * ルールの「fromDate 以降・未着手」の生成済みタスク id（ルール変更・停止・削除で取り下げる分）。
 * 子タスクを持つものは残す。
 */
export function withdrawableOccurrenceIds(state, ruleId, fromDate) {
  const tasks = state.tasks ?? []
  const parents = new Set(tasks.map((t) => t.parent_id).filter(Boolean))
  return tasks
    .filter(
      (t) =>
        t.recurrence === ruleId &&
        (t.scheduled_date ?? '') >= fromDate &&
        !parents.has(t.id) &&
        isUntouchedOccurrence(t, state.timeEntries ?? []),
    )
    .map((t) => t.id)
}

/**
 * 「予定」ルールのうち date に当たる回（タスクは作らず、表示のためだけに計算する）。
 * - 停止中・曜日違い・開始日前・終了日後は出さない
 * - 同じルールのタスクがその日にあれば出さない（タスクから予定に切り替える前に残った回と重ねない）
 * @param {object[]} rules 正規化済みルール
 * @param {string} date YYYY-MM-DD
 * @param {object[]} tasks 全タスク（重なり判定用）
 * @returns {{ id: string, rule_id: string, title: string, date: string, start_time: string|null,
 *   end_time: string|null, project_id: string|null, category_id: string|null, tag_id: string|null }[]}
 *   終日（時刻なし）が先、あとは開始時刻順
 */
export function recurringEventsOn(rules = [], date, tasks = []) {
  if (!isDateStr(date)) return []
  const dow = fromDateStr(date).getDay()
  const taken = new Set(tasks.filter((t) => t.recurrence && t.scheduled_date === date).map((t) => t.recurrence))
  return rules
    .filter(
      (r) =>
        isEventRule(r) &&
        r.active &&
        r.title &&
        parseWeekdays(r.weekdays).includes(dow) &&
        (!r.start_date || r.start_date <= date) &&
        (!r.end_date || date <= r.end_date) &&
        !taken.has(r.id),
    )
    .map((r) => ({
      id: `${r.id}@${date}`,
      rule_id: r.id,
      title: r.title,
      date,
      start_time: r.start_time ?? null,
      end_time: r.end_time ?? null,
      project_id: r.project_id ?? null,
      category_id: r.category_id ?? null,
      tag_id: r.tag_id ?? null,
    }))
    .sort((a, b) => (a.start_time ?? '').localeCompare(b.start_time ?? '') || a.title.localeCompare(b.title))
}
