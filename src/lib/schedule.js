// クリティカルパスと後続タスクの自動調整（純関数。React・DB に依存しない）。
// 依存は「前が終わったら次を始める」（終了→開始）のみ。日数は営業日（土日・祝日を除く）で数える。
// 仕様: docs/features/critical_path_specification.md

import { addDays } from './date.js'
import { getJapaneseHolidays, isJapaneseBusinessDay } from './holidays.js'

const holidayCache = new Map()
function holidaysOf(year) {
  if (!holidayCache.has(year)) holidayCache.set(year, getJapaneseHolidays(year))
  return holidayCache.get(year)
}

export function isBizDay(d) {
  return isJapaneseBusinessDay(d, holidaysOf(Number(d.slice(0, 4))))
}

/** [a, b] に含まれる営業日数（a > b なら 0）。 */
export function countBizDays(a, b) {
  if (!a || !b || a > b) return 0
  let n = 0
  for (let d = a; d <= b; d = addDays(d, 1)) if (isBizDay(d)) n++
  return n
}

/** d 以降で最初の営業日（d を含む）。 */
export function firstBizDayOnOrAfter(d) {
  let cur = d
  for (let i = 0; i < 30 && !isBizDay(cur); i++) cur = addDays(cur, 1)
  return cur
}

/** start（営業日）から営業日で n 日目（n=1 なら start 自身）。 */
export function addBizDays(start, n) {
  let cur = firstBizDayOnOrAfter(start)
  for (let left = Math.max(1, n) - 1; left > 0; ) {
    cur = addDays(cur, 1)
    if (isBizDay(cur)) left--
  }
  return cur
}

/**
 * 前の終了 a と次の開始 b のあいだの余裕（営業日）。
 * 0 = 前の翌営業日に始まる（ぴったり）。負 = 重なっている。
 */
export function bizGap(endA, startB) {
  if (startB > endA) return countBizDays(addDays(endA, 1), addDays(startB, -1))
  return -Math.max(1, countBizDays(startB, endA))
}

function adjacency(dependencies) {
  const succ = new Map()
  const pred = new Map()
  for (const d of dependencies ?? []) {
    if (!succ.has(d.predecessor_id)) succ.set(d.predecessor_id, [])
    succ.get(d.predecessor_id).push(d.successor_id)
    if (!pred.has(d.successor_id)) pred.set(d.successor_id, [])
    pred.get(d.successor_id).push(d.predecessor_id)
  }
  return { succ, pred }
}

/**
 * いまの日付のままで、各タスクの余裕（トータルフロート・営業日）とクリティカルパスを求める。
 * 余裕 = min(プロジェクト終了までの営業日, 後続ごとの（後続の余裕 + あいだの余裕）)。0 以下がクリティカル。
 * @param {{
 *   items: { id: string, start: string, end: string, projectId: string|null }[],  // 未完了で日付のある作業
 *   dependencies: { predecessor_id: string, successor_id: string }[],
 * }} args
 * @returns {{ critical: Set<string>, float: Map<string, number>, criticalLinks: Set<string> }}
 *   criticalLinks は "pred->succ"（両方クリティカルで、あいだの余裕が 0 以下）
 */
export function criticalPath({ items, dependencies }) {
  const byId = new Map((items ?? []).map((i) => [i.id, i]))
  const projectEnd = new Map()
  for (const i of byId.values()) {
    const k = i.projectId ?? null
    if (!projectEnd.has(k) || i.end > projectEnd.get(k)) projectEnd.set(k, i.end)
  }
  const { succ } = adjacency(dependencies)
  const float = new Map()
  const visiting = new Set()

  function tf(id) {
    if (float.has(id)) return float.get(id)
    const it = byId.get(id)
    if (visiting.has(id)) return Infinity // 循環は無視
    visiting.add(id)
    let best = countBizDays(addDays(it.end, 1), projectEnd.get(it.projectId ?? null))
    for (const s of succ.get(id) ?? []) {
      const si = byId.get(s)
      if (!si) continue
      best = Math.min(best, tf(s) + bizGap(it.end, si.start))
    }
    visiting.delete(id)
    float.set(id, best)
    return best
  }

  for (const id of byId.keys()) tf(id)
  const critical = new Set([...float].filter(([, v]) => v <= 0).map(([k]) => k))
  const criticalLinks = new Set()
  for (const d of dependencies ?? []) {
    const a = byId.get(d.predecessor_id)
    const b = byId.get(d.successor_id)
    if (a && b && critical.has(a.id) && critical.has(b.id) && bizGap(a.end, b.start) <= 0) {
      criticalLinks.add(`${a.id}->${b.id}`)
    }
  }
  return { critical, float, criticalLinks }
}

/**
 * 前のタスクと重なっている（後続の開始 ≦ 前の終了）依存の一覧。完了済みの後続は除く。
 * @param {Map<string, {start: string, end: string}>} spans
 * @returns {{ predecessorId: string, successorId: string }[]}
 */
export function dependencyConflicts(dependencies, spans, doneIds = new Set()) {
  const out = []
  for (const d of dependencies ?? []) {
    const a = spans.get(d.predecessor_id)
    const b = spans.get(d.successor_id)
    if (!a || !b || doneIds.has(d.successor_id)) continue
    if (b.start <= a.end) out.push({ predecessorId: d.predecessor_id, successorId: d.successor_id })
  }
  return out
}

/**
 * 重なっている後続を、前の終了の翌営業日から始まるよう後ろへずらす案（連鎖して伝わる）。
 * 期間（営業日数）は保つ。動かせるのは自分で日付を持つタスク（movable）だけ。前へは動かさない。
 * @param {{
 *   spans: Map<string, {start: string, end: string}>,
 *   dependencies: { predecessor_id: string, successor_id: string }[],
 *   movable: Set<string>,
 *   doneIds?: Set<string>,
 *   from?: string[]|null,   // 起点（省略時は全依存）
 * }} args
 * @returns {{ id: string, start: string, end: string, prevStart: string, prevEnd: string }[]}
 */
export function planSuccessorShift({ spans, dependencies, movable, doneIds = new Set(), from = null }) {
  const { succ } = adjacency(dependencies)
  const cur = new Map([...spans].map(([k, v]) => [k, { start: v.start, end: v.end }]))
  const changed = new Map()
  const queue = from ? [...from] : [...new Set((dependencies ?? []).map((d) => d.predecessor_id))]
  let guard = 0

  while (queue.length && guard++ < 10000) {
    const id = queue.shift()
    const a = cur.get(id)
    if (!a) continue
    for (const s of succ.get(id) ?? []) {
      const b = cur.get(s)
      if (!b || doneIds.has(s) || !movable.has(s)) continue
      const required = firstBizDayOnOrAfter(addDays(a.end, 1))
      if (b.start >= required) continue
      const dur = Math.max(1, countBizDays(b.start, b.end))
      const next = { start: required, end: addBizDays(required, dur) }
      cur.set(s, next)
      const orig = spans.get(s)
      changed.set(s, { id: s, start: next.start, end: next.end, prevStart: orig.start, prevEnd: orig.end })
      queue.push(s)
    }
  }
  return [...changed.values()]
}
