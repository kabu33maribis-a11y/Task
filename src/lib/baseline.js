// ベースライン（計画の固定）と遅れの純関数。React・DB に依存しない。
// 仕様: docs/features/baseline_specification.md

import { diffDays } from './date.js'

/**
 * WBS ツリー（buildTree / buildProjectTrees の結果）から、各タスクの「いま見えている期間」を集める。
 * 親タスクは子から集計した期間（node.span）をそのまま保存する。プロジェクト行は含めない。
 * @returns {{ id: string, start: string, end: string }[]}
 */
export function collectBaselineEntries(roots) {
  const out = []
  const walk = (nodes) => {
    for (const n of nodes ?? []) {
      if (!n.isProject && n.span?.start && n.span?.end) {
        out.push({ id: n.task.id, start: n.span.start, end: n.span.end })
      }
      walk(n.children)
    }
  }
  walk(roots)
  return out
}

/** タスクに保存されたベースライン期間。なければ null。 */
export function taskBaseline(task) {
  if (!task?.baseline_start || !task?.baseline_end) return null
  return { start: task.baseline_start, end: task.baseline_end }
}

/**
 * ツリーのノードのベースライン期間。タスクは保存値、プロジェクト行は子の最小〜最大。
 * @returns {{ start: string, end: string } | null}
 */
export function nodeBaseline(node) {
  if (!node) return null
  if (!node.isProject) return taskBaseline(node.task)
  let start = null
  let end = null
  const walk = (nodes) => {
    for (const n of nodes ?? []) {
      const b = taskBaseline(n.task)
      if (b) {
        if (!start || b.start < start) start = b.start
        if (!end || b.end > end) end = b.end
      }
      walk(n.children)
    }
  }
  walk(node.children)
  return start && end ? { start, end } : null
}

/**
 * ベースラインに対するずれ（暦日）。正 = 遅れ、負 = 前倒し。
 * @returns {{ startSlip: number, endSlip: number } | null}
 */
export function baselineSlip(baseline, span) {
  if (!baseline || !span?.start || !span?.end) return null
  return {
    startSlip: diffDays(baseline.start, span.start),
    endSlip: diffDays(baseline.end, span.end),
  }
}

/** 終了のずれを短い表示に（0 は null）。 */
export function slipLabel(endSlip) {
  if (!endSlip) return null
  return endSlip > 0 ? `+${endSlip}日` : `${endSlip}日`
}

/**
 * ツリー全体のずれのまとめ（ツールバー・Excel の見出し用）。葉タスクだけ数える。
 * @returns {{ tracked: number, late: number, early: number, maxLate: number }}
 */
export function slipSummary(roots) {
  const res = { tracked: 0, late: 0, early: 0, maxLate: 0 }
  const walk = (nodes) => {
    for (const n of nodes ?? []) {
      if (!n.isProject && n.isLeaf) {
        const s = baselineSlip(taskBaseline(n.task), n.span)
        if (s) {
          res.tracked++
          if (s.endSlip > 0) {
            res.late++
            res.maxLate = Math.max(res.maxLate, s.endSlip)
          } else if (s.endSlip < 0) {
            res.early++
          }
        }
      }
      walk(n.children)
    }
  }
  walk(roots)
  return res
}
