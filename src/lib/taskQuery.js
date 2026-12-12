// タスクの問い合わせロジック（MCP サーバーとアプリ内 AI チャットで共用）。
// snapshot（tasks / projects / categories / tags / members / assignees / checklist / activities / dependencies）を受け取り、
// 画面と同じ日付・WBS ヘルパーで集計したテキストを返す。DB や React には依存しない。

import {
  todayStr,
  addDays,
  diffDays,
  daysUntil,
  formatDeadlineLabel,
  formatWeekdayJP,
  isoToDateStr,
  taskConsoleEndDate,
  taskCoversDate,
} from './date.js'
import { buildTree, filterTreeToRange, filterVisibleInboxTasks, parentIdSet } from './wbs.js'
import { isWaiting, isFollowUpDue, waitingLabel, todayPicks } from './dailyFlow.js'
import { rollupEffort, formatMinutes } from './timeTracking.js'
import { WORKFLOW_LABEL, workflowStateOf } from './workflow.js'
import { baselineSlip, slipLabel, taskBaseline } from './baseline.js'
import { taskKey } from './taskKeys.js'

const UNASSIGNED = 'プロジェクト未設定'
const MAX_AGENDA_DAYS = 31

// ---------------------------------------------------------------------------
// Context: snapshot + indexes, rebuilt on every call (data is small).

function buildContext(s) {
  const today = todayStr()
  const byId = (list) => new Map(list.map((x) => [x.id, x]))

  const taskById = byId(s.tasks)
  const projectById = byId(s.projects)
  const categoryById = byId(s.categories)
  const tagById = byId(s.tags)
  const memberById = byId(s.members)
  const hiddenIds = new Set(s.projects.filter((p) => p.hidden).map((p) => p.id))
  const parentIds = parentIdSet(s.tasks)

  const membersByTask = new Map()
  for (const a of s.assignees) {
    const m = memberById.get(a.member_id)
    if (!m) continue
    if (!membersByTask.has(a.task_id)) membersByTask.set(a.task_id, [])
    membersByTask.get(a.task_id).push(m)
  }

  const childrenByParent = new Map()
  for (const t of s.tasks) {
    if (!t.parent_id) continue
    if (!childrenByParent.has(t.parent_id)) childrenByParent.set(t.parent_id, [])
    childrenByParent.get(t.parent_id).push(t)
  }

  // WBS nodes per project (wbsNo, rollup, span) indexed by task id.
  const tasksByProject = new Map()
  for (const t of s.tasks) {
    const key = t.project_id ?? null
    if (!tasksByProject.has(key)) tasksByProject.set(key, [])
    tasksByProject.get(key).push(t)
  }
  const nodeById = new Map()
  const treeByProject = new Map()
  for (const [pid, list] of tasksByProject) {
    const roots = buildTree(list, 0)
    treeByProject.set(pid, roots)
    const walk = (nodes) => {
      for (const n of nodes) {
        nodeById.set(n.task.id, n)
        walk(n.children)
      }
    }
    walk(roots)
  }

  return {
    ...s,
    today,
    taskById,
    projectById,
    categoryById,
    tagById,
    memberById,
    hiddenIds,
    parentIds,
    membersByTask,
    childrenByParent,
    nodeById,
    treeByProject,
  }
}

// ---------------------------------------------------------------------------
// Helpers

/** Resolve a master record by id, exact name, or unique partial name. */
function resolveRef(list, value, kind) {
  if (value == null || value === '') return null
  const v = String(value).trim()
  const byId = list.find((x) => x.id === v)
  if (byId) return byId
  const lower = v.toLowerCase()
  const exact = list.filter((x) => (x.name || '').toLowerCase() === lower)
  if (exact.length === 1) return exact[0]
  // Case-sensitive first so "AI" picks "AI推進" rather than also matching "CC Air".
  const sensitive = list.filter((x) => (x.name || '').includes(v))
  if (sensitive.length === 1) return sensitive[0]
  const partial = list.filter((x) => (x.name || '').toLowerCase().includes(lower))
  if (partial.length === 1) return partial[0]
  const names = (partial.length ? partial : list).map((x) => `${x.name} (${x.id})`).join(', ')
  throw new Error(
    partial.length
      ? `${kind}「${v}」が複数に一致しました: ${names}`
      : `${kind}「${v}」が見つかりません。候補: ${names || 'なし'}`,
  )
}

/** Project filter value → project id, or null for "unassigned". */
function resolveProjectId(ctx, value) {
  if (value === UNASSIGNED || value === 'none') return null
  return resolveRef(ctx.projects, value, 'プロジェクト').id
}

const range = (a, b) => (!a ? '' : !b || a === b ? a : `${a}〜${b}`)

function consoleRange(t) {
  return t.scheduled_date ? range(t.scheduled_date, taskConsoleEndDate(t)) : ''
}

function wbsSpan(ctx, t) {
  return ctx.nodeById.get(t.id)?.span ?? null
}

function ancestorPath(ctx, t) {
  const names = []
  let cur = t.parent_id ? ctx.taskById.get(t.parent_id) : null
  const seen = new Set()
  while (cur && !seen.has(cur.id)) {
    seen.add(cur.id)
    names.unshift(cur.title)
    cur = cur.parent_id ? ctx.taskById.get(cur.parent_id) : null
  }
  return names.join(' > ')
}

function projectName(ctx, t) {
  return t.project_id ? (ctx.projectById.get(t.project_id)?.name ?? '(不明なプロジェクト)') : UNASSIGNED
}

function deadlineLabel(ctx, t) {
  if (t.status === 'DONE') return ''
  const end = wbsSpan(ctx, t)?.end
  const left = daysUntil(end, ctx.today)
  if (left == null || left > 7) return ''
  return formatDeadlineLabel(left)
}

function isVisible(ctx, t, includeHidden) {
  return includeHidden || !t.project_id || !ctx.hiddenIds.has(t.project_id)
}

const pct = (done, total) => (total ? Math.round((done / total) * 100) : 0)

/** One compact line per task — the main token-saving format. */
function taskLine(ctx, t, { showProject = true } = {}) {
  const parts = [`[${t.status}] ${t.title}`, `id:${t.id}`]
  if (showProject) parts.push(`PJ:${projectName(ctx, t)}`)
  const path = ancestorPath(ctx, t)
  if (path) parts.push(`親:${path}`)
  const c = consoleRange(t)
  if (c) parts.push(`コンソール:${c}`)
  const span = wbsSpan(ctx, t)
  if (span) parts.push(`WBS:${range(span.start, span.end)}`)
  const members = ctx.membersByTask.get(t.id)
  if (members?.length) parts.push(`担当:${members.map((m) => m.name).join('・')}`)
  if (t.priority) parts.push(`優先度:${t.priority}`)
  if (isWaiting(t)) parts.push(waitingLabel(t, ctx.today) + (t.follow_up_date ? ` フォロー:${t.follow_up_date}` : ''))
  if (t.today_pick_date === ctx.today && t.today_pick_order) parts.push(`今日の3つ:${t.today_pick_order}`)
  const dl = deadlineLabel(ctx, t)
  if (dl) parts.push(`期限:${dl}`)
  if (ctx.parentIds.has(t.id)) {
    const n = ctx.nodeById.get(t.id)
    if (n) parts.push(`進捗:${n.rollup.done}/${n.rollup.total}`)
  }
  return '- ' + parts.join(' | ')
}

function consoleOverdue(ctx, t) {
  return t.status === 'TODO' && !isWaiting(t) && t.scheduled_date && taskConsoleEndDate(t) < ctx.today
}

function wbsOverdue(ctx, t) {
  const end = wbsSpan(ctx, t)?.end
  return t.status === 'TODO' && !ctx.parentIds.has(t.id) && !!end && end < ctx.today
}

function todayHeader(ctx) {
  return `今日: ${ctx.today}（${formatWeekdayJP(ctx.today)}）`
}

// ---------------------------------------------------------------------------
// Tools

export function getOverview(snapshot) {
  const ctx = buildContext(snapshot)
  const leaves = ctx.tasks.filter((t) => !ctx.parentIds.has(t.id))
  const visibleLeaves = leaves.filter((t) => isVisible(ctx, t, false))
  const open = visibleLeaves.filter((t) => t.status === 'TODO')
  const inbox = filterVisibleInboxTasks(ctx.tasks, { hiddenIds: ctx.hiddenIds })

  const lines = [todayHeader(ctx), '']
  lines.push('## 件数（非表示プロジェクトを除く、葉タスク）')
  lines.push(`- 未完了: ${open.length} / 全体: ${visibleLeaves.length}`)
  lines.push(`- 今日のコンソール帯: ${visibleLeaves.filter((t) => taskCoversDate(t, ctx.today)).length}`)
  lines.push(`- 期限超過（コンソール）: ${open.filter((t) => consoleOverdue(ctx, t)).length}`)
  lines.push(`- 期限超過（WBS終了日）: ${open.filter((t) => wbsOverdue(ctx, t)).length}`)
  lines.push(`- Inbox（日付未定）: ${inbox.length}`)

  lines.push('', '## プロジェクト')
  const projects = [...ctx.projects, ...(ctx.treeByProject.has(null) ? [{ id: null, name: UNASSIGNED }] : [])]
  for (const p of projects) {
    const roots = ctx.treeByProject.get(p.id ?? null) ?? []
    const done = roots.reduce((s, n) => s + n.rollup.done, 0)
    const total = roots.reduce((s, n) => s + n.rollup.total, 0)
    const flag = p.hidden ? ' [非表示]' : ''
    lines.push(`- ${p.name}${flag} (id:${p.id ?? 'none'}) 進捗 ${done}/${total} (${pct(done, total)}%)`)
  }

  const master = (title, list) => {
    lines.push('', `## ${title}`)
    lines.push(list.length ? list.map((x) => `${x.name} (id:${x.id})`).join(', ') : 'なし')
  }
  master('カテゴリ', ctx.categories)
  master('タグ', ctx.tags)
  master('担当者', ctx.members)
  return lines.join('\n')
}

export function searchTasks(snapshot, args) {
  const ctx = buildContext(snapshot)
  const {
    query,
    status = 'all',
    project,
    category,
    tag,
    assignee,
    from,
    to,
    dateAxis = 'console',
    overdueOnly = false,
    leafOnly = false,
    includeHidden = false,
    limit = 50,
  } = args

  const projectId = project != null && project !== '' ? resolveProjectId(ctx, project) : undefined
  const categoryId = category ? resolveRef(ctx.categories, category, 'カテゴリ').id : undefined
  const tagId = tag ? resolveRef(ctx.tags, tag, 'タグ').id : undefined
  const memberId = assignee ? resolveRef(ctx.members, assignee, '担当者').id : undefined
  const q = query?.trim().toLowerCase()
  const lo = from ?? to
  const hi = to ?? from

  const spanOf = (t) => {
    if (dateAxis === 'wbs') {
      const s = wbsSpan(ctx, t)
      return s ? [s.start, s.end] : null
    }
    return t.scheduled_date ? [t.scheduled_date, taskConsoleEndDate(t)] : null
  }

  const matched = ctx.tasks.filter((t) => {
    if (!isVisible(ctx, t, includeHidden)) return false
    if (status !== 'all' && t.status !== status) return false
    if (leafOnly && ctx.parentIds.has(t.id)) return false
    if (projectId !== undefined && (t.project_id ?? null) !== projectId) return false
    if (categoryId && t.category_id !== categoryId) return false
    if (tagId && t.tag_id !== tagId) return false
    if (memberId && !(ctx.membersByTask.get(t.id) ?? []).some((m) => m.id === memberId)) return false
    if (q && !(t.title || '').toLowerCase().includes(q)) return false
    if (overdueOnly && !(dateAxis === 'wbs' ? wbsOverdue(ctx, t) : consoleOverdue(ctx, t))) return false
    if (lo) {
      const s = spanOf(t)
      if (!s || s[1] < lo || s[0] > hi) return false
    }
    return true
  })

  matched.sort((a, b) => {
    const sa = spanOf(a)?.[0] ?? '9999'
    const sb = spanOf(b)?.[0] ?? '9999'
    return sa === sb ? (a.title || '').localeCompare(b.title || '', 'ja') : sa < sb ? -1 : 1
  })

  const shown = matched.slice(0, limit)
  const lines = [todayHeader(ctx), `該当 ${matched.length} 件${matched.length > shown.length ? `（先頭 ${shown.length} 件を表示）` : ''}`]
  for (const t of shown) lines.push(taskLine(ctx, t))
  return lines.join('\n')
}

export function getTask(snapshot, { id }) {
  const ctx = buildContext(snapshot)
  const t = ctx.taskById.get(id)
  if (!t) throw new Error(`タスク id「${id}」が見つかりません。search_tasks で id を確認してください。`)

  const node = ctx.nodeById.get(t.id)
  const lines = [`# ${t.title}`, `id: ${t.id}`, `状態: ${t.status}（${WORKFLOW_LABEL[workflowStateOf(t)]}）${t.completed_at ? `（完了: ${isoToDateStr(t.completed_at)}）` : ''}`]
  const key = taskKey(t, (snapshot.projects ?? []).find((p) => p.id === t.project_id))
  if (key) lines.push(`番号: ${key}`)
  lines.push(`プロジェクト: ${projectName(ctx, t)}`)
  const path = ancestorPath(ctx, t)
  if (path) lines.push(`親: ${path}`)
  if (node?.wbsNo) lines.push(`WBS番号: ${node.wbsNo}`)
  if (t.category_id) lines.push(`カテゴリ: ${ctx.categoryById.get(t.category_id)?.name ?? t.category_id}`)
  if (t.tag_id) lines.push(`タグ: ${ctx.tagById.get(t.tag_id)?.name ?? t.tag_id}`)
  const members = ctx.membersByTask.get(t.id)
  if (members?.length) lines.push(`担当: ${members.map((m) => m.name).join('・')}`)
  if (t.priority) lines.push(`優先度: ${t.priority}`)
  lines.push(`コンソール期間: ${consoleRange(t) || '未設定（Inbox）'}`)
  lines.push(`WBS計画: ${range(t.start_date, t.end_date) || '未設定'}${t.start_time || t.end_time ? ` ${t.start_time ?? ''}〜${t.end_time ?? ''}` : ''}`)
  if (node?.span && ctx.parentIds.has(t.id)) lines.push(`子タスクを含む期間: ${range(node.span.start, node.span.end)}`)
  const base = taskBaseline(t)
  if (base) {
    const sl = baselineSlip(base, node?.span)
    lines.push(`ベースライン: ${range(base.start, base.end)}${sl?.endSlip ? `（終了 ${slipLabel(sl.endSlip)}）` : ''}`)
  }
  if (node && ctx.parentIds.has(t.id)) lines.push(`進捗: ${node.rollup.done}/${node.rollup.total} (${pct(node.rollup.done, node.rollup.total)}%)`)
  const dl = deadlineLabel(ctx, t)
  if (dl) lines.push(`期限: ${dl}`)
  if (t.due_at) lines.push(`リマインダ時刻: ${t.due_at}${t.reminder_enabled ? '（通知オン）' : ''}`)
  if (isWaiting(t)) {
    lines.push(`${waitingLabel(t, ctx.today)}（開始: ${isoToDateStr(t.waiting_since)}）${t.follow_up_date ? ` フォロー日: ${t.follow_up_date}` : ''}`)
  }
  if (t.today_pick_date) lines.push(`今日の3つ: ${t.today_pick_date} の ${t.today_pick_order ?? '?'} 番目`)
  const effort = rollupEffort(snapshot.tasks ?? [], snapshot.timeEntries ?? []).get(t.id)
  if (effort && (effort.estimate != null || effort.actual > 0)) {
    const est = effort.estimate != null ? `見積 ${formatMinutes(effort.estimate)}` : '見積なし'
    lines.push(`工数: ${est} / 実績 ${formatMinutes(effort.actual)}${ctx.parentIds.has(t.id) ? '（子タスク込み）' : ''}`)
  }

  const children = (ctx.childrenByParent.get(t.id) ?? []).sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
  if (children.length) {
    lines.push('', '## 子タスク')
    for (const c of children) lines.push(taskLine(ctx, c, { showProject: false }))
  }

  const checklist = ctx.checklist.filter((c) => c.task_id === t.id)
  if (checklist.length) {
    lines.push('', '## チェックリスト')
    for (const c of checklist) lines.push(`- [${c.done ? 'x' : ' '}] ${c.title}`)
  }

  const preds = ctx.dependencies.filter((d) => d.successor_id === t.id).map((d) => ctx.taskById.get(d.predecessor_id)).filter(Boolean)
  const succs = ctx.dependencies.filter((d) => d.predecessor_id === t.id).map((d) => ctx.taskById.get(d.successor_id)).filter(Boolean)
  if (preds.length || succs.length) {
    lines.push('', '## 依存関係')
    for (const p of preds) lines.push(`- 先行: [${p.status}] ${p.title} (id:${p.id})`)
    for (const s of succs) lines.push(`- 後続: [${s.status}] ${s.title} (id:${s.id})`)
  }

  const links = (snapshot.links ?? []).filter((l) => l.task_id === t.id)
  if (links.length) {
    lines.push('', '## リンク')
    for (const l of links) lines.push(`- ${l.title ? `${l.title}: ` : ''}${l.url}`)
  }

  const acts = ctx.activities.filter((a) => a.task_id === t.id)
  if (acts.length) {
    lines.push('', '## メモ・アクティビティ')
    for (const a of acts) lines.push(`- ${a.created_at ? isoToDateStr(a.created_at) : ''} ${a.body}`)
  }
  return lines.join('\n')
}

export function getAgenda(snapshot, { from, to, includeOverdue = true, project, includeHidden = false }) {
  const ctx = buildContext(snapshot)
  const start = from ?? ctx.today
  const end = to ?? start
  if (end < start) throw new Error('to は from 以降の日付にしてください。')
  if (diffDays(start, end) + 1 > MAX_AGENDA_DAYS) throw new Error(`期間は最大 ${MAX_AGENDA_DAYS} 日です。`)

  const projectId = project != null && project !== '' ? resolveProjectId(ctx, project) : undefined
  const scoped = ctx.tasks.filter(
    (t) => isVisible(ctx, t, includeHidden) && (projectId === undefined || (t.project_id ?? null) === projectId),
  )

  const lines = [todayHeader(ctx)]
  if (start <= ctx.today && ctx.today <= end) {
    const picks = todayPicks(scoped, ctx.today)
    if (picks.length) {
      lines.push('', '## 今日の3つ')
      for (const t of picks) lines.push(taskLine(ctx, t))
    }
  }
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const day = scoped.filter((t) => taskCoversDate(t, d))
    const todo = day.filter((t) => t.status === 'TODO')
    const done = day.filter((t) => t.status === 'DONE')
    lines.push('', `## ${d}（${formatWeekdayJP(d)}） 未完了 ${todo.length} / 完了 ${done.length}`)
    for (const t of [...todo, ...done]) lines.push(taskLine(ctx, t))
  }

  if (includeOverdue) {
    const overdue = scoped
      .filter((t) => consoleOverdue(ctx, t))
      .sort((a, b) => a.scheduled_date.localeCompare(b.scheduled_date))
    lines.push('', `## 期限超過・持ち越し（${ctx.today} 時点） ${overdue.length} 件`)
    for (const t of overdue) lines.push(taskLine(ctx, t))
  }

  const waiting = scoped.filter((t) => isWaiting(t))
  if (waiting.length) {
    const due = waiting.filter((t) => isFollowUpDue(t, ctx.today))
    lines.push('', `## 待ち ${waiting.length} 件（うちフォロー日到来 ${due.length} 件）`)
    for (const t of [...due, ...waiting.filter((t) => !due.includes(t))]) lines.push(taskLine(ctx, t))
  }
  return lines.join('\n')
}

export function getWbs(snapshot, { project, from, to, maxDepth, hideDone = false, includeHidden = false }) {
  const ctx = buildContext(snapshot)

  if (project == null || project === '') {
    // Project-level summary
    const lines = [todayHeader(ctx), '', '## プロジェクト別の進捗']
    const projects = [...ctx.projects, ...(ctx.treeByProject.has(null) ? [{ id: null, name: UNASSIGNED }] : [])]
    for (const p of projects) {
      if (!includeHidden && p.hidden) continue
      const roots = ctx.treeByProject.get(p.id ?? null) ?? []
      const done = roots.reduce((s, n) => s + n.rollup.done, 0)
      const total = roots.reduce((s, n) => s + n.rollup.total, 0)
      const spans = roots.map((n) => n.span).filter(Boolean)
      const s = spans.length ? spans.map((x) => x.start).sort()[0] : ''
      const e = spans.length ? spans.map((x) => x.end).sort().at(-1) : ''
      lines.push(`- ${p.name} (id:${p.id ?? 'none'}) 進捗 ${done}/${total} (${pct(done, total)}%) 期間 ${range(s, e) || '未設定'}`)
    }
    lines.push('', '特定プロジェクトのツリーは project を指定して再度呼んでください。')
    return lines.join('\n')
  }

  const projectId = resolveProjectId(ctx, project)
  let roots = ctx.treeByProject.get(projectId) ?? []
  if (from || to) roots = filterTreeToRange(roots, { start: from ?? to, end: to ?? from })

  const name = projectId ? ctx.projectById.get(projectId)?.name : UNASSIGNED
  const done = roots.reduce((s, n) => s + n.rollup.done, 0)
  const total = roots.reduce((s, n) => s + n.rollup.total, 0)
  const lines = [todayHeader(ctx), `# ${name} 進捗 ${done}/${total} (${pct(done, total)}%)`]
  if (from || to) lines.push(`（期間 ${range(from ?? to, to ?? from)} に重なる葉とその祖先のみ）`)

  const walk = (nodes, depth) => {
    for (const n of nodes) {
      if (hideDone && n.allDone) continue
      const t = n.task
      const indent = '  '.repeat(depth)
      const status = n.isLeaf ? `[${t.status}]` : `[${n.rollup.done}/${n.rollup.total} ${pct(n.rollup.done, n.rollup.total)}%]`
      const parts = [`${indent}${n.wbsNo} ${t.title} ${status}`]
      if (n.span) parts.push(range(n.span.start, n.span.end))
      const members = ctx.membersByTask.get(t.id)
      if (members?.length) parts.push(`担当:${members.map((m) => m.name).join('・')}`)
      if (!n.allDone && n.span?.end) {
        const left = daysUntil(n.span.end, ctx.today)
        if (left != null && left <= 7) parts.push(`期限:${formatDeadlineLabel(left)}`)
      }
      parts.push(`id:${t.id}`)
      lines.push(parts.join(' | '))
      if (maxDepth == null || depth + 1 < maxDepth) walk(n.children, depth + 1)
    }
  }
  walk(roots, 0)
  if (!roots.length) lines.push('（該当タスクなし）')
  return lines.join('\n')
}

export function getStats(snapshot, { from, to, groupBy = 'day', includeHidden = false }) {
  const ctx = buildContext(snapshot)
  if (to < from) throw new Error('to は from 以降の日付にしてください。')

  // Leaf tasks only, so parents auto-completed with their children are not double-counted.
  const leaves = ctx.tasks.filter((t) => !ctx.parentIds.has(t.id) && isVisible(ctx, t, includeHidden))
  const completed = leaves.filter((t) => {
    if (t.status !== 'DONE' || !t.completed_at) return false
    const d = isoToDateStr(t.completed_at)
    return d >= from && d <= to
  })

  const keysOf = (t) => {
    switch (groupBy) {
      case 'day':
        return [isoToDateStr(t.completed_at)]
      case 'project':
        return [projectName(ctx, t)]
      case 'category':
        return [t.category_id ? (ctx.categoryById.get(t.category_id)?.name ?? t.category_id) : 'カテゴリなし']
      case 'tag':
        return [t.tag_id ? (ctx.tagById.get(t.tag_id)?.name ?? t.tag_id) : 'タグなし']
      case 'assignee': {
        const m = ctx.membersByTask.get(t.id)
        return m?.length ? m.map((x) => x.name) : ['担当なし']
      }
      default:
        return ['?']
    }
  }

  const counts = new Map()
  for (const t of completed) for (const k of keysOf(t)) counts.set(k, (counts.get(k) ?? 0) + 1)
  const rows = [...counts.entries()].sort((a, b) => (groupBy === 'day' ? a[0].localeCompare(b[0]) : b[1] - a[1]))

  const open = leaves.filter((t) => t.status === 'TODO')
  const created = leaves.filter((t) => t.created_at && isoToDateStr(t.created_at) >= from && isoToDateStr(t.created_at) <= to)

  const lines = [todayHeader(ctx), `# 集計 ${from}〜${to}（葉タスク、groupBy=${groupBy}）`]
  lines.push(`- 完了: ${completed.length} 件`)
  lines.push(`- 期間内に作成: ${created.length} 件`)
  lines.push(`- 現在の未完了: ${open.length} 件（うち期限超過 コンソール ${open.filter((t) => consoleOverdue(ctx, t)).length} / WBS ${open.filter((t) => wbsOverdue(ctx, t)).length}）`)
  lines.push('', '## 完了の内訳')
  if (!rows.length) lines.push('（なし）')
  for (const [k, n] of rows) lines.push(`- ${k}: ${n}`)
  if (groupBy === 'assignee') lines.push('', '※複数担当のタスクは各担当者に1件ずつ数えます。')
  return lines.join('\n')
}

// ---------------------------------------------------------------------------
// アプリの state → snapshot（DB のテーブル名に合わせた形）

export function snapshotFromState(state) {
  return {
    tasks: state.tasks ?? [],
    projects: [...(state.projects ?? [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)),
    categories: state.categories ?? [],
    tags: state.tags ?? [],
    members: state.members ?? [],
    assignees: state.taskAssignees ?? [],
    checklist: state.checklistItems ?? [],
    activities: state.activities ?? [],
    dependencies: state.dependencies ?? [],
    timeEntries: state.timeEntries ?? [],
    links: state.taskLinks ?? [],
  }
}

const QUERY_TOOLS = {
  get_overview: (s) => getOverview(s),
  search_tasks: searchTasks,
  get_task: getTask,
  get_agenda: getAgenda,
  get_wbs: getWbs,
  get_stats: getStats,
}

/** 名前でツールを実行する（AI チャット用）。失敗も AI が読み直せるようテキストで返す */
export function runQueryTool(snapshot, name, args = {}) {
  const fn = QUERY_TOOLS[name]
  if (!fn) return `エラー: 未知のツール「${name}」です。使えるのは ${Object.keys(QUERY_TOOLS).join(', ')} です。`
  try {
    return fn(snapshot, args ?? {})
  } catch (e) {
    return `エラー: ${e instanceof Error ? e.message : String(e)}`
  }
}
