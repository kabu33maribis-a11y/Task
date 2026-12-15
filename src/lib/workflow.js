// 作業の状態（未着手 → 進行中 → レビュー → 完了）とかんばんの純関数。React・DB に依存しない。
// 完了は従来どおり status = 'DONE' で表し、workflow_state は未完了タスクの細分（null = 未着手）。
// 既存の `status === 'DONE'` 判定はそのまま使える。仕様: docs/features/workflow_board_specification.md

import { CLEAR_WAITING, isWaiting } from './dailyFlow.js'

/** @typedef {'todo'|'doing'|'review'|'done'} WorkflowStateId */

export const WORKFLOW_STATES = Object.freeze([
  { id: 'todo', label: '未着手', short: '未' },
  { id: 'doing', label: '進行中', short: '進' },
  { id: 'review', label: 'レビュー', short: 'レ' },
  { id: 'done', label: '完了', short: '済' },
])

export const WORKFLOW_LABEL = Object.freeze(Object.fromEntries(WORKFLOW_STATES.map((s) => [s.id, s.label])))

const OPEN_STATES = new Set(['doing', 'review'])

/** DB に保存する値として正しい形にする（todo / 不正値は null）。 */
export function coerceWorkflowState(v) {
  return OPEN_STATES.has(v) ? v : null
}

/** @returns {WorkflowStateId} */
export function workflowStateOf(task) {
  if (!task) return 'todo'
  if (task.status === 'DONE') return 'done'
  return coerceWorkflowState(task.workflow_state) ?? 'todo'
}

/**
 * 状態を変えるときのタスク patch。
 * done へ: status DONE・完了日時・待ち解除。done から戻す: status TODO・完了日時を消す。
 * @param {any} task
 * @param {WorkflowStateId} next
 * @param {string} nowIso
 * @returns {object|null} 変化がなければ null
 */
export function workflowPatch(task, next, nowIso) {
  if (!task || !WORKFLOW_LABEL[next]) return null
  if (workflowStateOf(task) === next) return null
  if (next === 'done') {
    return {
      status: 'DONE',
      completed_at: task.completed_at ?? nowIso,
      ...CLEAR_WAITING,
    }
  }
  return {
    status: 'TODO',
    completed_at: null,
    workflow_state: coerceWorkflowState(next),
  }
}

/** 取り組み（タイマー）を始めたとき: 未着手なら進行中にする patch。 */
export function startWorkPatch(task) {
  if (!task || workflowStateOf(task) !== 'todo') return null
  return { workflow_state: 'doing' }
}

const PRIORITY_RANK = { high: 0, medium: 1, low: 2 }

function dueKey(task) {
  return task.due_at?.slice(0, 10) || task.end_date || task.console_end_date || task.scheduled_date || '9999-99-99'
}

/** かんばんのカード順: 優先度 → 期限（終了日）→ 並び順 → タイトル */
export function compareBoardCards(a, b) {
  return (
    (PRIORITY_RANK[a.priority] ?? 3) - (PRIORITY_RANK[b.priority] ?? 3)
    || dueKey(a).localeCompare(dueKey(b))
    || (a.sort_order ?? 0) - (b.sort_order ?? 0)
    || String(a.title ?? '').localeCompare(String(b.title ?? ''), 'ja')
  )
}

/**
 * かんばんの列を作る。子を持つタスク（WBS の親）は除き、作業の単位である葉だけを並べる。
 * @param {any[]} tasks
 * @param {{
 *   hiddenProjectIds?: Set<string>,
 *   projectFilter?: string,            // 'all' | project id
 *   assigneeTaskIds?: Set<string>|null, // 担当者で絞るときの対象 task id
 *   query?: string,
 *   doneSince?: string|null,           // 'YYYY-MM-DD'。完了列はこの日以降に完了したものだけ
 * }} opts
 * @returns {Record<WorkflowStateId, any[]>}
 */
export function boardColumns(tasks, opts = {}) {
  const { hiddenProjectIds, projectFilter = 'all', assigneeTaskIds = null, query = '', doneSince = null } = opts
  const parents = new Set()
  for (const t of tasks ?? []) if (t.parent_id) parents.add(t.parent_id)
  const q = query.trim().toLowerCase()

  const cols = { todo: [], doing: [], review: [], done: [] }
  for (const t of tasks ?? []) {
    if (parents.has(t.id)) continue
    if (t.project_id && hiddenProjectIds?.has(t.project_id)) continue
    if (projectFilter !== 'all' && (t.project_id ?? null) !== projectFilter) continue
    if (assigneeTaskIds && !assigneeTaskIds.has(t.id)) continue
    if (q && !String(t.title ?? '').toLowerCase().includes(q)) continue
    const s = workflowStateOf(t)
    if (s === 'done' && doneSince && (t.completed_at ?? '').slice(0, 10) < doneSince) continue
    cols[s].push(t)
  }
  for (const k of Object.keys(cols)) {
    cols[k].sort(
      k === 'done'
        ? (a, b) => String(b.completed_at ?? '').localeCompare(String(a.completed_at ?? ''))
        : compareBoardCards,
    )
  }
  return cols
}

/** 列ごとの補足（待ちの件数など）。 */
export function columnStats(cards) {
  let waiting = 0
  for (const t of cards) if (isWaiting(t)) waiting++
  return { count: cards.length, waiting }
}
