// 毎月くり返している完了タスクを見つけ、月次テンプレートの候補にする。
// タイトルから「12月分」「2026/05」などの月表記を除いて同じものをまとめ、
// 直近 lookbackMonths か月のうち minMonths か月以上で完了していれば候補とする。

import { isoToDateStr } from './date.js'

const MONTH_PATTERNS = [
  /\d{4}\s*年\s*\d{1,2}\s*月\s*(分|度)?/g,
  /\d{4}\s*[/.-]\s*\d{1,2}(\s*[/.-]\s*\d{1,2})?/g,
  /\d{1,2}\s*[/]\s*\d{1,2}/g,
  /\d{1,2}\s*月\s*(分|度)?/g,
  /\d{4}\s*年\s*(度)?/g,
  /(今月|先月|来月|当月|翌月|前月)(分)?/g,
]

/** タイトルから月表記を取り除いた表示用タイトル */
export function stripMonthWords(title) {
  let s = String(title ?? '').normalize('NFKC')
  for (const re of MONTH_PATTERNS) s = s.replace(re, ' ')
  return s
    .replace(/[(（[【]\s*[)）\]】]/g, ' ')
    .replace(/^[\s・:：_-]+|[\s・:：_-]+$/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim()
}

/** まとめるためのキー */
export function recurringKey(title) {
  return stripMonthWords(title).toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '')
}

const monthOf = (dateStr) => dateStr?.slice(0, 7) ?? null

function monthsBack(today, n) {
  const [y, m] = today.split('-').map(Number)
  const d = new Date(y, m - 1 - n, 1)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
}

function lastDayOfMonth(dateStr) {
  const [y, m] = dateStr.split('-').map(Number)
  return new Date(y, m, 0).getDate()
}

/** 各回の予定日（なければ完了日）から「毎月◯日」を推定。月末に寄っていれば 0（=月末） */
function typicalDay(dates) {
  if (!dates.length) return null
  if (dates.filter((d) => lastDayOfMonth(d) - Number(d.slice(8)) <= 1).length * 2 > dates.length) return 0
  const days = dates.map((d) => Number(d.slice(8))).sort((a, b) => a - b)
  return days[Math.floor(days.length / 2)]
}

/**
 * @param {{ tasks: object[], checklistItems?: object[], taskTemplates?: object[] }} state
 * @param {string} today YYYY-MM-DD
 * @param {{ minMonths?: number, lookbackMonths?: number }} [opts]
 * @returns {Array<{ key: string, title: string, months: string[], count: number,
 *   input: { name: string, title: string, category_id: string|null, project_id: string|null,
 *            priority: string|null, day_of_month: number|null, subtasks: string[], checklist: string[] } }>}
 */
export function findRecurringCandidates(state, today, { minMonths = 3, lookbackMonths = 6 } = {}) {
  const tasks = state.tasks ?? []
  const since = monthsBack(today, lookbackMonths - 1)
  const current = monthOf(today)

  const templateKeys = new Set()
  for (const tpl of state.taskTemplates ?? []) {
    for (const s of [tpl.title, tpl.name]) {
      const k = recurringKey(s)
      if (k) templateKeys.add(k)
    }
  }

  const groups = new Map()
  for (const t of tasks) {
    if (t.status !== 'DONE' || !t.completed_at) continue
    const done = isoToDateStr(t.completed_at)
    const date = t.scheduled_date ?? done
    const month = monthOf(date)
    if (!month || month < since || month > current) continue
    const key = recurringKey(t.title)
    if (key.length < 2 || templateKeys.has(key)) continue
    if (!groups.has(key)) groups.set(key, [])
    groups.get(key).push({ task: t, date, month })
  }

  const childrenOf = (id) =>
    tasks.filter((c) => c.parent_id === id).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))

  const out = []
  for (const [key, list] of groups) {
    const months = [...new Set(list.map((x) => x.month))].sort()
    if (months.length < minMonths) continue
    // 同じ月に複数回あるものは「月次」ではないので除外（週次などは別の仕組みで扱う）
    if (list.length > months.length * 1.5) continue
    list.sort((a, b) => (a.date < b.date ? 1 : -1))
    const latest = list[0].task
    const title = stripMonthWords(latest.title) || latest.title
    out.push({
      key,
      title,
      months,
      count: list.length,
      input: {
        name: title,
        title,
        category_id: latest.category_id ?? null,
        project_id: latest.project_id ?? null,
        priority: latest.priority ?? null,
        day_of_month: typicalDay(list.map((x) => x.date)),
        subtasks: childrenOf(latest.id).map((c) => c.title).filter(Boolean),
        checklist: (state.checklistItems ?? [])
          .filter((i) => i.task_id === latest.id)
          .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
          .map((i) => i.title)
          .filter(Boolean),
      },
    })
  }
  return out.sort((a, b) => b.months.length - a.months.length || a.title.localeCompare(b.title, 'ja'))
}
