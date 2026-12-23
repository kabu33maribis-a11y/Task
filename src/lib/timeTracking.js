// 見積工数・実績工数（作業時間の記録）の純関数。React・DB に依存しない。
// 仕様: docs/features/time_tracking_specification.md

import { BREAK_LABEL, breakMsBetween } from './workHours.js'

/** タイマー 1 回分として記録する上限（つけっぱなしで一晩分などが入らないように）。 */
export const MAX_TIMER_MINUTES = 12 * 60
/** これ未満のタイマーは記録しない（誤操作の開始→停止）。 */
export const MIN_TIMER_MINUTES = 1

function pad(n) {
  return String(n).padStart(2, '0')
}

/** ISO 文字列 → ローカル日付 YYYY-MM-DD */
export function localDateOf(iso) {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 2 つの ISO 時刻の差（分・切り捨て）。不正なら 0。 */
export function minutesBetween(startIso, endIso) {
  const a = new Date(startIso).getTime()
  const b = new Date(endIso).getTime()
  if (!Number.isFinite(a) || !Number.isFinite(b) || b <= a) return 0
  return Math.floor((b - a) / 60000)
}

/** 分数として妥当な正の整数に揃える。不正・0 以下は null。 */
export function coerceMinutes(v) {
  if (v == null || v === '') return null
  const n = Math.round(Number(v))
  if (!Number.isFinite(n) || n <= 0) return null
  return n
}

/**
 * 人が入力した所要時間を分に変換する。
 * 受け付ける形: "90" "90m" "90分" "1.5h" "1.5時間" "1h30m" "1時間30分" "1:30" "0.5d"(=1日8時間)
 * 数字だけは分として扱う。解釈できなければ null。
 */
export function parseDuration(input) {
  if (input == null) return null
  let s = String(input)
    .normalize('NFKC')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '')
  if (!s) return null

  let m = s.match(/^(\d+):(\d{1,2})$/)
  if (m) return coerceMinutes(Number(m[1]) * 60 + Number(m[2]))

  m = s.match(/^(\d+(?:\.\d+)?)$/)
  if (m) return coerceMinutes(Number(m[1]))

  s = s
    .replace(/時間|hours?|hrs?/g, 'h')
    .replace(/分|minutes?|mins?/g, 'm')
    .replace(/日|days?/g, 'd')
  m = s.match(/^(?:(\d+(?:\.\d+)?)d)?(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m)?$/)
  if (!m || (!m[1] && !m[2] && !m[3])) return null
  const total = Number(m[1] ?? 0) * 8 * 60 + Number(m[2] ?? 0) * 60 + Number(m[3] ?? 0)
  return coerceMinutes(total)
}

/** 分 → 表示文字列（例: 0:45 → "45分", 90 → "1時間30分", 120 → "2時間"）。 */
export function formatMinutes(min) {
  const n = Math.max(0, Math.round(Number(min) || 0))
  if (n < 60) return `${n}分`
  const h = Math.floor(n / 60)
  const r = n % 60
  return r ? `${h}時間${r}分` : `${h}時間`
}

/** 分 → 時間（小数 1 桁）。集計表・Excel 用。 */
export function minutesToHours(min) {
  return Math.round(((Number(min) || 0) / 60) * 10) / 10
}

/** 分 → 入力欄に戻すときの短い表記（例: 90 → "1h30m"）。 */
export function formatDurationInput(min) {
  const n = coerceMinutes(min)
  if (n == null) return ''
  const h = Math.floor(n / 60)
  const r = n % 60
  if (!h) return `${r}m`
  return r ? `${h}h${r}m` : `${h}h`
}

/**
 * タイマー（取り組み）1 回分から作業記録の下書きを作る。短すぎるものは null。
 * 昼休憩（workHours.js）と重なる分は除く。休憩中だけの計測は記録しない。
 * 長すぎるものは MAX_TIMER_MINUTES で打ち切る（つけっぱなし対策）。
 * note = 取り組み中に書いたメモ（ミニ窓）。休憩の除外・打ち切りのメモと併記する。
 */
export function timerEntryDraft({ taskId, startedAt, endedAt, note }) {
  if (!taskId || !startedAt || !endedAt) return null
  const raw = minutesBetween(startedAt, endedAt)
  if (raw < MIN_TIMER_MINUTES) return null
  const elapsedMs = new Date(endedAt).getTime() - new Date(startedAt).getTime()
  const work = Math.floor((elapsedMs - breakMsBetween(startedAt, endedAt)) / 60000)
  if (work < MIN_TIMER_MINUTES) return null
  const minutes = Math.min(work, MAX_TIMER_MINUTES)
  const memo = typeof note === 'string' ? note.trim() : ''
  const cut = work > MAX_TIMER_MINUTES ? `計測 ${formatMinutes(raw)} を ${formatMinutes(MAX_TIMER_MINUTES)} で打ち切り` : ''
  // 打ち切ったときは休憩を除いても結果が変わらないので、休憩のメモは付けない
  const rest = !cut && work < raw ? `${BREAK_LABEL} ${formatMinutes(raw - work)}を除外` : ''
  return {
    task_id: taskId,
    work_date: localDateOf(startedAt),
    minutes,
    started_at: startedAt,
    ended_at: endedAt,
    note: [memo, rest, cut].filter(Boolean).join(' / ') || null,
  }
}

/** task_id → 実績合計（分）。そのタスク自身の記録だけ。 */
export function actualMinutesByTask(timeEntries) {
  const map = new Map()
  for (const e of timeEntries ?? []) {
    const n = Number(e.minutes) || 0
    if (!e.task_id || n <= 0) continue
    map.set(e.task_id, (map.get(e.task_id) ?? 0) + n)
  }
  return map
}

function childrenIndex(tasks) {
  const byParent = new Map()
  for (const t of tasks ?? []) {
    const key = t.parent_id ?? null
    if (key == null) continue
    if (!byParent.has(key)) byParent.set(key, [])
    byParent.get(key).push(t)
  }
  return byParent
}

/**
 * 子孫を含めた見積・実績を集計する。
 * 見積: 子に見積があれば子の合計、なければ自身の見積（親子の二重計上を避ける）。
 * 実績: 自身の記録 + 子孫の記録の合計（親に直接付けた記録も数える）。
 * @returns {Map<string, { estimate: number|null, actual: number, ownEstimate: number|null, ownActual: number }>}
 */
export function rollupEffort(tasks, timeEntries) {
  const byParent = childrenIndex(tasks)
  const own = actualMinutesByTask(timeEntries)
  const out = new Map()
  const visiting = new Set()

  function visit(task) {
    if (out.has(task.id)) return out.get(task.id)
    if (visiting.has(task.id)) return { estimate: null, actual: 0, ownEstimate: null, ownActual: 0 }
    visiting.add(task.id)
    const ownEstimate = coerceMinutes(task.estimate_minutes)
    const ownActual = own.get(task.id) ?? 0
    let childEstimate = 0
    let childHasEstimate = false
    let childActual = 0
    for (const c of byParent.get(task.id) ?? []) {
      const r = visit(c)
      if (r.estimate != null) {
        childEstimate += r.estimate
        childHasEstimate = true
      }
      childActual += r.actual
    }
    const res = {
      estimate: childHasEstimate ? childEstimate : ownEstimate,
      actual: ownActual + childActual,
      ownEstimate,
      ownActual,
    }
    visiting.delete(task.id)
    out.set(task.id, res)
    return res
  }

  for (const t of tasks ?? []) visit(t)
  return out
}

/**
 * 見積に対する実績の状態。
 * @returns {{ ratio: number|null, level: 'none'|'ok'|'near'|'over' }}
 *   near = 80% 以上、over = 100% 超
 */
export function effortStatus(estimate, actual) {
  const est = coerceMinutes(estimate)
  if (est == null) return { ratio: null, level: 'none' }
  const ratio = (Number(actual) || 0) / est
  if (ratio > 1) return { ratio, level: 'over' }
  if (ratio >= 0.8) return { ratio, level: 'near' }
  return { ratio, level: 'ok' }
}

/** 期間 [from, to]（YYYY-MM-DD、両端含む・省略可）の作業記録。 */
export function entriesInRange(timeEntries, from, to) {
  return (timeEntries ?? []).filter((e) => {
    const d = e.work_date
    if (!d) return false
    if (from && d < from) return false
    if (to && d > to) return false
    return true
  })
}

/**
 * 作業記録を任意のキーで集計する（多い順）。
 * @param {(entry: any) => string} keyOf
 * @returns {{ key: string, minutes: number }[]}
 */
export function sumMinutesBy(timeEntries, keyOf) {
  const map = new Map()
  for (const e of timeEntries ?? []) {
    const k = keyOf(e)
    map.set(k, (map.get(k) ?? 0) + (Number(e.minutes) || 0))
  }
  return [...map.entries()]
    .map(([key, minutes]) => ({ key, minutes }))
    .sort((a, b) => b.minutes - a.minutes)
}

/** 記録を新しい順（作業日 → 作成時刻）に並べる。 */
export function sortEntriesDesc(entries) {
  return [...(entries ?? [])].sort(
    (a, b) =>
      String(b.work_date ?? '').localeCompare(String(a.work_date ?? ''))
      || String(b.started_at ?? b.created_at ?? '').localeCompare(String(a.started_at ?? a.created_at ?? '')),
  )
}

/**
 * 期間の工数レポート（ログ画面・月次レポート用）。
 * @param {{ tasks: any[], timeEntries: any[], from: string, to: string, completedInRange: (t: any) => boolean }} args
 * @returns {{
 *   total: number,
 *   byProject: { key: string, minutes: number }[],
 *   byTask: { key: string, minutes: number }[],
 *   estimated: { task: any, estimate: number, actual: number }[],
 *   estimateSum: number, actualSum: number,
 * }}
 */
export function effortReport({ tasks, timeEntries, from, to, completedInRange }) {
  const byId = new Map((tasks ?? []).map((t) => [t.id, t]))
  const inRange = entriesInRange(timeEntries, from, to).filter((e) => byId.has(e.task_id))
  const total = inRange.reduce((s, e) => s + (Number(e.minutes) || 0), 0)
  const byProject = sumMinutesBy(inRange, (e) => byId.get(e.task_id)?.project_id ?? '')
  const byTask = sumMinutesBy(inRange, (e) => e.task_id)

  // 見積精度: 期間内に完了し、見積があるタスク（子孫込み）。親子の二重計上を避けるため、
  // 対象タスクの祖先が同じく対象なら祖先側だけ数える。
  const rollup = rollupEffort(tasks, timeEntries)
  const candidates = (tasks ?? []).filter((t) => completedInRange(t) && rollup.get(t.id)?.estimate != null)
  const candidateIds = new Set(candidates.map((t) => t.id))
  const hasCandidateAncestor = (t) => {
    const seen = new Set()
    let p = t.parent_id ?? null
    while (p && !seen.has(p)) {
      if (candidateIds.has(p)) return true
      seen.add(p)
      p = byId.get(p)?.parent_id ?? null
    }
    return false
  }
  const estimated = candidates
    .filter((t) => !hasCandidateAncestor(t))
    .map((t) => ({ task: t, estimate: rollup.get(t.id).estimate, actual: rollup.get(t.id).actual }))
    .sort((a, b) => b.actual - b.estimate - (a.actual - a.estimate))
  const estimateSum = estimated.reduce((s, r) => s + r.estimate, 0)
  const actualSum = estimated.reduce((s, r) => s + r.actual, 0)

  return { total, byProject, byTask, estimated, estimateSum, actualSum }
}
