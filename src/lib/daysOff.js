// 有給などの「お休み」。タスクではなく、日付に付ける印（自分の休みだけを持つ）。
// 仕様: docs/features/days_off_specification.md
//
// - state.daysOff（days_off テーブル）。1 日 1 件
// - part = 'full'（終日）| 'am'（午前休）| 'pm'（午後休）
// - name は「有給」「夏季休暇」など自由入力。空なら「有給」と表示する
// - 表示専用。営業日の計算（schedule.js・decompose.js・dailyFlow.js・月の営業日数）には使わない

import { addDays } from './date.js'
import { getJapaneseHolidays, isJapaneseBusinessDay } from './holidays.js'

export const DAY_OFF_PARTS = ['full', 'am', 'pm']
export const DAY_OFF_PART_LABEL = { full: '終日', am: '午前休', pm: '午後休' }
export const DEFAULT_DAY_OFF_NAME = '有給'
export const DAY_OFF_NAME_MAX = 20
/** 一度に登録できる期間の上限（日） */
export const DAY_OFF_RANGE_MAX = 366

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const isDateStr = (v) => typeof v === 'string' && DATE_RE.test(v)

/** 不明な値は終日 */
export function normalizeDayOffPart(v) {
  return v === 'am' || v === 'pm' ? v : 'full'
}

/** 名前の前後の空白を除き、長さを切る。空なら null（表示は「有給」） */
export function normalizeDayOffName(v) {
  const s = String(v ?? '').trim().slice(0, DAY_OFF_NAME_MAX)
  return s || null
}

/** 読み込み・取り込み時の正規化。id か日付が無いものは null（捨てる） */
export function normalizeDayOff(r) {
  if (!r?.id || !isDateStr(r.date)) return null
  return {
    id: String(r.id),
    date: r.date,
    part: normalizeDayOffPart(r.part),
    name: normalizeDayOffName(r.name),
    created_at: r.created_at ?? null,
    updated_at: r.updated_at ?? null,
  }
}

/** 表示名: 終日「有給」、半休「有給（午前）」「有給（午後）」 */
export function dayOffText(d) {
  if (!d) return ''
  const name = d.name || DEFAULT_DAY_OFF_NAME
  const part = normalizeDayOffPart(d.part)
  if (part === 'am') return `${name}（午前）`
  if (part === 'pm') return `${name}（午後）`
  return name
}

/** date → 休み。同じ日に複数あれば後から更新した方を使う */
export function dayOffMap(list) {
  const map = new Map()
  for (const d of list ?? []) {
    if (!d?.date) continue
    const cur = map.get(d.date)
    if (!cur || (d.updated_at ?? '') >= (cur.updated_at ?? '')) map.set(d.date, d)
  }
  return map
}

/**
 * 期間 [start, end] のうち休みとして登録する日。土日・祝日は休みを取る必要がないので除く。
 * end が無い・start より前なら start の 1 日だけ。長すぎる期間は DAY_OFF_RANGE_MAX 日で打ち切る。
 */
export function dayOffDatesInRange(start, end) {
  if (!isDateStr(start)) return []
  const last = isDateStr(end) && end >= start ? end : start
  const holidays = new Map()
  const out = []
  let d = start
  for (let i = 0; i < DAY_OFF_RANGE_MAX && d <= last; i++) {
    const y = Number(d.slice(0, 4))
    if (!holidays.has(y)) holidays.set(y, getJapaneseHolidays(y))
    if (isJapaneseBusinessDay(d, holidays.get(y))) out.push(d)
    d = addDays(d, 1)
  }
  return out
}

/**
 * dates の各日に休みを置いた一覧を返す。その日にすでにあれば中身を置き換える（id・作成日時は引き継ぐ）。
 * @param {object[]} list 現在の state.daysOff
 * @param {string[]} dates
 * @param {{ part?: string, name?: string|null }} input
 * @param {{ now: string, makeId: () => string }} ctx
 */
export function upsertDaysOff(list, dates, input, { now, makeId }) {
  const targets = [...new Set((dates ?? []).filter(isDateStr))]
  if (!targets.length) return list ?? []
  const part = normalizeDayOffPart(input?.part)
  const name = normalizeDayOffName(input?.name)
  const byDate = dayOffMap(list)
  const targetSet = new Set(targets)
  // 置き換える日の古い行（重複していた分も含む）は消す
  const kept = (list ?? []).filter((d) => !targetSet.has(d.date))
  const placed = targets.map((date) => {
    const cur = byDate.get(date)
    return {
      id: cur?.id ?? makeId(),
      date,
      part,
      name,
      created_at: cur?.created_at ?? now,
      updated_at: now,
    }
  })
  return [...kept, ...placed].sort((a, b) => a.date.localeCompare(b.date))
}

/** dates の休みを外した一覧を返す（該当が無ければ同じ配列） */
export function removeDaysOff(list, dates) {
  const set = new Set(dates ?? [])
  const src = list ?? []
  const next = src.filter((d) => !set.has(d.date))
  return next.length === src.length ? src : next
}
