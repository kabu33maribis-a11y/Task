import { createContext, useContext, useEffect, useMemo, useReducer, useRef, useState, useCallback } from 'react'
import { uid } from '../lib/id.js'
import { todayStr, addDays, normalizeConsoleDateRange, syncedDateFields, unifyTaskDates, syncDatePatch, dateInMonthClamped } from '../lib/date.js'
import { needsDbSetup, prepareDefaultDb, reconnectDb } from '../lib/db.js'
import { getRepository, diffState, replaceAllChangeSet, upsertChangeSet, isEmptyChangeSet } from '../lib/repo/index.js'
import { pickDbFile } from '../lib/appConfig.js'
import { isTauri } from '../lib/tauri.js'
import DbSetupScreen from '../components/DbSetupScreen.jsx'
import { hasLink, wouldCreateCycle } from '../lib/dependencies.js'
import { seedSortOrderFromStartDate, isSelfOrDescendant, descendantIds, orderWithInsert } from '../lib/wbs.js'
import { coerceLeadMinutes } from '../lib/notifications.js'
import { CLEAR_WAITING, applyTodayPicks, todayPicks, togglePickIds } from '../lib/dailyFlow.js'
import { coerceMinutes, localDateOf } from '../lib/timeTracking.js'
import { coerceWorkflowState, workflowPatch } from '../lib/workflow.js'
import { coerceTaskNo, ensureTaskNumbers, normalizeProjectKey } from '../lib/taskKeys.js'
import { normalizeRecurringRule, occurrencesToCreate, withdrawableOccurrenceIds } from '../lib/recurringRules.js'
import { normalizeDayOff, upsertDaysOff, removeDaysOff } from '../lib/daysOff.js'

const EMPTY_DAILY_FIELDS = Object.freeze({
  waiting_since: null,
  waiting_for: null,
  follow_up_date: null,
  today_pick_date: null,
  today_pick_order: null,
})

const WBS_SORT_MIGRATED_KEY = 'taskmanager.wbs.sort_order_v1'

// ---- initial data ------------------------------------------------------

const DEFAULT_CATEGORY_NAMES = ['開発']
const DEFAULT_TAGS = [{ name: '本番', color: '#C0402E' }]

function makeInitialState() {
  const now = new Date().toISOString()
  const categories = DEFAULT_CATEGORY_NAMES.map((name, i) => ({
    id: uid('c'),
    name,
    color: null,
    sort_order: i,
    created_at: now,
    updated_at: now,
  }))
  const tags = DEFAULT_TAGS.map((t, i) => ({
    id: uid('g'),
    name: t.name,
    color: t.color,
    sort_order: i,
    created_at: now,
    updated_at: now,
  }))
  return {
    version: 1, tasks: [], categories, projects: [], activities: [], checklistItems: [], dependencies: [], tags,
    members: [], projectMembers: [], taskAssignees: [], taskTemplates: [], timeEntries: [], taskLinks: [],
    recurringRules: [], daysOff: [],
  }
}

async function loadState() {
  try {
    const repo = getRepository()
    const {
      tasks, categories, projects, activities, checklistItems, dependencies, tags,
      members, projectMembers, taskAssignees, taskTemplates, timeEntries, taskLinks, recurringRules, daysOff,
    } = await repo.loadAll()

    // 初回起動: カテゴリもタスクも空ならデフォルトを挿入
    if (categories.length === 0 && tasks.length === 0) {
      const initial = makeInitialState()
      await repo.applyChanges(upsertChangeSet('categories', initial.categories))
      await repo.applyChanges(upsertChangeSet('tags', initial.tags))
      return { ...initial, tasks: [], projects: [], activities: [], checklistItems: [], dependencies: [] }
    }

    let loadedCategories = categories
    if (loadedCategories.length === 0) {
      const now = new Date().toISOString()
      loadedCategories = DEFAULT_CATEGORY_NAMES.map((name, i) => ({
        id: uid('c'),
        name,
        color: null,
        sort_order: i,
        created_at: now,
        updated_at: now,
      }))
      await repo.applyChanges(upsertChangeSet('categories', loadedCategories))
    }

    let loadedTags = (tags ?? []).map(normalizeTag)
    if (loadedTags.length === 0) {
      const now = new Date().toISOString()
      loadedTags = DEFAULT_TAGS.map((t, i) => ({
        id: uid('g'),
        name: t.name,
        color: t.color,
        sort_order: i,
        created_at: now,
        updated_at: now,
      }))
      await repo.applyChanges(upsertChangeSet('tags', loadedTags))
    }

    const mappedTasks = tasks.map((t) => ({
      ...t,
      parent_id: t.parent_id ?? null,
      start_date: t.start_date ?? null,
      end_date: t.end_date ?? null,
      console_end_date: t.console_end_date ?? null,
      start_time: t.start_time ?? null,
      end_time: t.end_time ?? null,
      tag_id: t.tag_id ?? null,
      sort_order: t.sort_order ?? 0,
      due_at: t.due_at ?? null,
      reminder_enabled: t.reminder_enabled === true || t.reminder_enabled === 1 || t.reminder_enabled === '1',
      reminder_lead_minutes: coerceLeadMinutes(t.reminder_lead_minutes),
      reminder_sent_at: t.reminder_sent_at ?? null,
      start_reminder_sent_at: t.start_reminder_sent_at ?? null,
      waiting_since: t.waiting_since ?? null,
      waiting_for: t.waiting_for ?? null,
      follow_up_date: t.follow_up_date ?? null,
      today_pick_date: t.today_pick_date ?? null,
      today_pick_order: t.today_pick_order ?? null,
      estimate_minutes: coerceMinutes(t.estimate_minutes),
      workflow_state: coerceWorkflowState(t.workflow_state),
      baseline_start: t.baseline_start ?? null,
      baseline_end: t.baseline_end ?? null,
      is_milestone: t.is_milestone === true || t.is_milestone === 1 || t.is_milestone === '1',
      task_no: coerceTaskNo(t.task_no),
    }))
    const unifiedTasks = mappedTasks.map(unifyTaskDates)
    const dateFixed = unifiedTasks.filter((next, i) => {
      const prev = mappedTasks[i]
      return (
        prev.scheduled_date !== next.scheduled_date ||
        prev.console_end_date !== next.console_end_date ||
        prev.start_date !== next.start_date ||
        prev.end_date !== next.end_date
      )
    })
    if (dateFixed.length) await repo.applyChanges(upsertChangeSet('tasks', dateFixed))

    let tasksOut = unifiedTasks
    // タスク番号のない行（既存データ・他 PC で古い版が作った行）に通し番号を振って保存する
    const numbered = ensureTaskNumbers(tasksOut)
    if (numbered !== tasksOut) {
      const fresh = numbered.filter((t, i) => t !== tasksOut[i])
      tasksOut = numbered
      await repo.applyChanges(upsertChangeSet('tasks', fresh))
    }
    if (!localStorage.getItem(WBS_SORT_MIGRATED_KEY)) {
      const { tasks: seeded, changed } = seedSortOrderFromStartDate(unifiedTasks)
      if (changed) {
        const now = new Date().toISOString()
        tasksOut = seeded.map((t) => {
          const prev = unifiedTasks.find((p) => p.id === t.id)
          if (!prev || prev.sort_order === t.sort_order) return t
          const next = { ...t, updated_at: now }
          return next
        })
        const reordered = tasksOut.filter((t) => {
          const prev = unifiedTasks.find((p) => p.id === t.id)
          return prev && prev.sort_order !== t.sort_order
        })
        if (reordered.length) await repo.applyChanges(upsertChangeSet('tasks', reordered))
      }
      try {
        localStorage.setItem(WBS_SORT_MIGRATED_KEY, '1')
      } catch {
        /* ignore quota / private mode */
      }
    }

    return {
      version: 1,
      tasks: tasksOut,
      categories: loadedCategories.map((c) => ({
        ...c,
        color: c.color ?? null,
      })),
      projects: projects.map((p) => ({
        ...p,
        hidden: Boolean(p.hidden),
        baseline_at: p.baseline_at ?? null,
        key: normalizeProjectKey(p.key),
      })),
      activities,
      checklistItems: (checklistItems ?? []).map(normalizeChecklistItem),
      dependencies: (dependencies ?? []).map(normalizeDependency),
      tags: loadedTags,
      members: (members ?? []).map(normalizeMember),
      projectMembers: (projectMembers ?? []).map(normalizeProjectMember),
      taskAssignees: (taskAssignees ?? []).map(normalizeTaskAssignee),
      taskTemplates: (taskTemplates ?? []).map(normalizeTemplate),
      timeEntries: (timeEntries ?? []).map(normalizeTimeEntry).filter(Boolean),
      taskLinks: (taskLinks ?? []).map(normalizeTaskLink).filter(Boolean),
      recurringRules: (recurringRules ?? []).map(normalizeRecurringRule),
      daysOff: (daysOff ?? []).map(normalizeDayOff).filter(Boolean),
    }
  } catch (e) {
    console.error('loadState error', e)
    throw e
  }
}

// ---- helpers -----------------------------------------------------------

function nextSortOrder(tasks, predicate) {
  const group = tasks.filter(predicate)
  return group.length ? Math.max(...group.map((t) => t.sort_order ?? 0)) + 1 : 0
}

function sameParentGroup(a, parentId, projectId) {
  return (a.parent_id ?? null) === (parentId ?? null) && (a.project_id ?? null) === (projectId ?? null)
}

function nextSiblingSortOrder(tasks, parentId, projectId, excludeId = null) {
  return nextSortOrder(
    tasks,
    (t) => sameParentGroup(t, parentId, projectId) && t.id !== excludeId,
  )
}

function normalizeChecklistItem(item) {
  return {
    ...item,
    title: item.title ?? '',
    done: Boolean(item.done),
    sort_order: item.sort_order ?? 0,
  }
}

function normalizeTaskLink(l) {
  if (!l?.id || !l.task_id || !l.url) return null
  return {
    id: l.id,
    task_id: l.task_id,
    url: String(l.url),
    title: l.title ?? null,
    sort_order: Number(l.sort_order) || 0,
    created_at: l.created_at ?? new Date().toISOString(),
  }
}

/** reducer の結果に、番号のないタスク（新規作成・貼り付け）の通し番号を振る。 */
function withTaskNumbers(state) {
  const tasks = ensureTaskNumbers(state.tasks)
  return tasks === state.tasks ? state : { ...state, tasks }
}

function normalizeTimeEntry(e) {
  const minutes = coerceMinutes(e?.minutes)
  if (!e?.id || !e.task_id || minutes == null) return null
  return {
    id: e.id,
    task_id: e.task_id,
    work_date: e.work_date || localDateOf(e.started_at ?? e.created_at) || todayStr(),
    minutes,
    started_at: e.started_at ?? null,
    ended_at: e.ended_at ?? null,
    note: e.note ?? null,
    created_at: e.created_at ?? new Date().toISOString(),
    updated_at: e.updated_at ?? null,
  }
}

function normalizeDependency(d) {
  return {
    id: d.id,
    predecessor_id: d.predecessor_id,
    successor_id: d.successor_id,
    created_at: d.created_at ?? null,
  }
}

function makeDependency(predecessorId, successorId) {
  return {
    id: uid('dep'),
    predecessor_id: predecessorId,
    successor_id: successorId,
    created_at: new Date().toISOString(),
  }
}

/** 削除したタスクの親も消えるとき、残るタスクを生きている祖先へ付け替える。 */
function survivingParentId(task, tasksById, idSet) {
  let p = task.parent_id ?? null
  const seen = new Set()
  while (p && idSet.has(p) && !seen.has(p)) {
    seen.add(p)
    const parent = tasksById.get(p)
    p = parent ? (parent.parent_id ?? null) : null
  }
  return p
}

/**
 * コピーしたタスク群を、選択位置の直後（未選択なら各プロジェクトの末尾）へ挿入する。
 * コピー同士の親子関係は保ち、外の親は貼り付け先の親に付け替える。
 */
function pasteTaskBundle(state, action, now) {
  const items = action.items ?? []
  if (!items.length || !action.idMap) return state
  const idMap = action.idMap
  const copiedIds = new Set(items.map((i) => i.task.id))
  const anchor = action.anchor ?? null

  const drafts = items.map((item) => {
    const src = item.task
    const parentInSet = !!(src.parent_id && copiedIds.has(src.parent_id))
    const projectId = anchor ? (anchor.project_id ?? null) : (src.project_id ?? null)
    const parentId = parentInSet ? idMap[src.parent_id] : (anchor ? (anchor.parent_id ?? null) : null)
    const draft = unifyTaskDates({
      id: idMap[src.id],
      title: src.title ?? '',
      status: 'TODO',
      scheduled_date: src.scheduled_date ?? null,
      start_date: src.start_date ?? null,
      end_date: src.end_date ?? null,
      console_end_date: src.console_end_date ?? null,
      start_time: src.start_time ?? null,
      end_time: src.end_time ?? null,
      due_at: src.due_at ?? null,
      reminder_enabled: false,
      reminder_lead_minutes: coerceLeadMinutes(src.reminder_lead_minutes),
      reminder_sent_at: null,
      start_reminder_sent_at: null,
      ...EMPTY_DAILY_FIELDS,
      completed_at: null,
      category_id: src.category_id ?? null,
      project_id: projectId,
      parent_id: parentId,
      tag_id: src.tag_id ?? null,
      priority: src.priority ?? null,
      sort_order: src.sort_order ?? 0,
      recurrence: src.recurrence ?? null,
      estimate_minutes: coerceMinutes(src.estimate_minutes),
      workflow_state: null,
      baseline_start: null,
      baseline_end: null,
      is_milestone: !!src.is_milestone,
      created_at: now,
      updated_at: now,
    })
    draft._parentInSet = parentInSet
    return draft
  })

  const byNewId = new Map(drafts.map((d) => [d.id, d]))
  for (const draft of drafts) {
    if (!draft._parentInSet) continue
    const parent = byNewId.get(draft.parent_id)
    if (parent) draft.project_id = parent.project_id
  }

  const groups = new Map()
  for (const draft of drafts) {
    if (draft._parentInSet) continue
    const key = `${draft.parent_id ?? ''}\0${draft.project_id ?? ''}`
    const list = groups.get(key) ?? []
    list.push(draft.id)
    groups.set(key, list)
  }

  let tasks = state.tasks.slice()
  for (const [key, newIds] of groups) {
    const [parentKey, projectKey] = key.split('\0')
    const parentId = parentKey || null
    const projectId = projectKey || null
    const siblingIds = tasks
      .filter((t) => (t.parent_id ?? null) === parentId && (t.project_id ?? null) === projectId)
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || String(a.id).localeCompare(String(b.id)))
      .map((t) => t.id)
    let insertAt = siblingIds.length
    if (
      anchor &&
      (anchor.parent_id ?? null) === parentId &&
      (anchor.project_id ?? null) === projectId
    ) {
      const at = siblingIds.indexOf(anchor.id)
      insertAt = at < 0 ? siblingIds.length : at + 1
    }
    const merged = siblingIds.slice()
    merged.splice(insertAt, 0, ...newIds)
    const order = new Map(merged.map((id, i) => [id, i]))
    tasks = tasks.map((t) => {
      const so = order.get(t.id)
      if (so == null || (t.sort_order ?? 0) === so) return t
      return { ...t, sort_order: so, updated_at: now }
    })
    for (const draft of drafts) {
      if (order.has(draft.id)) draft.sort_order = order.get(draft.id)
    }
  }

  const nested = new Map()
  for (const draft of drafts) {
    if (!draft._parentInSet) continue
    const list = nested.get(draft.parent_id) ?? []
    list.push(draft)
    nested.set(draft.parent_id, list)
  }
  for (const list of nested.values()) {
    list.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    list.forEach((draft, i) => {
      draft.sort_order = i
    })
  }

  const placed = drafts.map(({ _parentInSet, ...task }) => task)
  const memberIds = new Set((state.members ?? []).map((m) => m.id))
  const newChecklist = []
  const newAssignees = []
  for (const item of items) {
    const newTaskId = idMap[item.task.id]
    for (const c of item.checklistItems ?? []) {
      newChecklist.push({
        id: uid('cl'),
        task_id: newTaskId,
        title: c.title ?? '',
        done: false,
        sort_order: c.sort_order ?? 0,
        created_at: now,
        updated_at: now,
      })
    }
    for (const a of item.assignees ?? []) {
      if (!memberIds.has(a.member_id)) continue
      newAssignees.push({
        id: uid('a'),
        task_id: newTaskId,
        member_id: a.member_id,
        created_at: now,
      })
    }
  }
  const newDeps = []
  for (const d of action.dependencies ?? []) {
    const predecessorId = idMap[d.predecessor_id]
    const successorId = idMap[d.successor_id]
    if (!predecessorId || !successorId) continue
    newDeps.push(makeDependency(predecessorId, successorId))
  }

  return {
    ...state,
    tasks: [...tasks, ...placed],
    checklistItems: [...(state.checklistItems ?? []), ...newChecklist],
    taskAssignees: [...(state.taskAssignees ?? []), ...newAssignees],
    dependencies: [...(state.dependencies ?? []), ...newDeps],
  }
}

function normalizeTag(tag) {
  return {
    id: tag.id,
    name: tag.name ?? '',
    color: tag.color ?? null,
    sort_order: tag.sort_order ?? 0,
    created_at: tag.created_at ?? null,
    updated_at: tag.updated_at ?? null,
  }
}

function parseJsonList(v) {
  if (Array.isArray(v)) return v.filter((s) => typeof s === 'string' && s.trim())
  if (typeof v !== 'string' || !v) return []
  try {
    const a = JSON.parse(v)
    return Array.isArray(a) ? a.filter((s) => typeof s === 'string' && s.trim()) : []
  } catch {
    return []
  }
}

function normalizeTemplate(t) {
  return {
    id: t.id,
    name: t.name ?? '',
    title: t.title ?? t.name ?? '',
    category_id: t.category_id ?? null,
    project_id: t.project_id ?? null,
    priority: t.priority ?? null,
    day_of_month: t.day_of_month == null || t.day_of_month === '' ? null : Number(t.day_of_month),
    subtasks: parseJsonList(t.subtasks),
    checklist: parseJsonList(t.checklist),
    sort_order: t.sort_order ?? 0,
    created_at: t.created_at ?? null,
    updated_at: t.updated_at ?? null,
  }
}

function normalizeMember(m) {
  return {
    id: m.id,
    name: m.name ?? '',
    color: m.color ?? null,
    sort_order: m.sort_order ?? 0,
    created_at: m.created_at ?? new Date().toISOString(),
    updated_at: m.updated_at ?? null,
  }
}

function normalizeProjectMember(pm) {
  return {
    id: pm.id,
    project_id: pm.project_id,
    member_id: pm.member_id,
    sort_order: pm.sort_order ?? 0,
    created_at: pm.created_at ?? new Date().toISOString(),
  }
}

function normalizeTaskAssignee(a) {
  return {
    id: a.id,
    task_id: a.task_id,
    member_id: a.member_id,
    created_at: a.created_at ?? new Date().toISOString(),
  }
}

function makeChecklistItem(taskId, title, items) {
  const now = new Date().toISOString()
  return {
    id: uid('cl'),
    task_id: taskId,
    title: title.trim(),
    done: false,
    sort_order: nextSortOrder(items, (i) => i.task_id === taskId),
    created_at: now,
    updated_at: now,
  }
}

function makeTask(input, tasks) {
  const now = new Date().toISOString()
  const dates = input.scheduled_date || input.console_end_date
    ? syncedDateFields(input.scheduled_date, input.console_end_date)
    : syncedDateFields(input.start_date, input.end_date)
  // 呼び出し側が id を決めて渡せる（ミニ窓の「今やる」で追加直後に取り組みを始めるため）。重複・不正なら振り直す。
  // 既存タスクを展開して渡す呼び出し（複製など）と混ざらないよう、id ではなく preset_id で受け取る。
  const presetId = typeof input.preset_id === 'string'
    && /^t_[\w-]+$/.test(input.preset_id)
    && !(tasks ?? []).some((t) => t.id === input.preset_id)
    ? input.preset_id
    : null
  return {
    id: presetId ?? uid('t'),
    title: input.title.trim(),
    status: 'TODO',
    ...dates,
    start_time: input.start_time ?? null,
    end_time: input.end_time ?? null,
    due_at: input.due_at ?? null,
    reminder_enabled: !!input.reminder_enabled && !!(input.due_at ?? null),
    reminder_lead_minutes: coerceLeadMinutes(input.reminder_lead_minutes),
    reminder_sent_at: null,
    start_reminder_sent_at: null,
    ...EMPTY_DAILY_FIELDS,
    completed_at: null,
    category_id: input.category_id ?? null,
    project_id: input.project_id ?? null,
    parent_id: input.parent_id ?? null,
    tag_id: input.tag_id ?? null,
    priority: input.priority ?? null,
    sort_order: input.parent_id
      ? nextSiblingSortOrder(tasks, input.parent_id, input.project_id ?? null)
      : dates.scheduled_date
        ? nextSortOrder(tasks, (t) => t.scheduled_date === dates.scheduled_date)
        : nextSiblingSortOrder(tasks, null, input.project_id ?? null),
    recurrence: input.recurrence ?? null,
    estimate_minutes: coerceMinutes(input.estimate_minutes),
    workflow_state: coerceWorkflowState(input.workflow_state),
    is_milestone: !!input.is_milestone,
    created_at: now,
    updated_at: now,
  }
}

/**
 * 定期タスクのルールから、今日〜1週間先の未生成分のタスクを作る。
 * onlyRuleId を渡すとそのルールだけ。何も変わらなければ同じ state を返す。
 */
function generateRecurringTasks(state, today, onlyRuleId = null) {
  const rules = state.recurringRules ?? []
  if (!rules.length) return state
  const has = (list, id) => !!id && (list ?? []).some((x) => x.id === id)
  let tasks = state.tasks
  let changed = false
  const nextRules = rules.map((rule) => {
    if (onlyRuleId && rule.id !== onlyRuleId) return rule
    const { dates, generatedUntil } = occurrencesToCreate(rule, today, tasks)
    if (generatedUntil === rule.generated_until && !dates.length) return rule
    for (const date of dates) {
      const task = makeTask({
        title: rule.title,
        scheduled_date: date,
        start_time: rule.start_time,
        end_time: rule.end_time,
        // 消えたマスタは参照しない
        project_id: has(state.projects, rule.project_id) ? rule.project_id : null,
        category_id: has(state.categories, rule.category_id) ? rule.category_id : null,
        tag_id: has(state.tags, rule.tag_id) ? rule.tag_id : null,
        priority: rule.priority,
        recurrence: rule.id,
      }, tasks)
      tasks = [...tasks, task]
    }
    changed = true
    return { ...rule, generated_until: generatedUntil }
  })
  return changed ? { ...state, tasks, recurringRules: nextRules } : state
}

/** ルールの今日以降・未着手の生成分を取り下げ、generated_until を昨日に戻す（作り直しの前段）。 */
function withdrawRecurringTasks(state, ruleId, today) {
  const ids = new Set(withdrawableOccurrenceIds(state, ruleId, today))
  const yesterday = addDays(today, -1)
  return {
    ...state,
    tasks: ids.size ? state.tasks.filter((t) => !ids.has(t.id)) : state.tasks,
    checklistItems: ids.size ? (state.checklistItems ?? []).filter((i) => !ids.has(i.task_id)) : state.checklistItems,
    recurringRules: (state.recurringRules ?? []).map((r) =>
      r.id === ruleId && r.generated_until && r.generated_until > yesterday ? { ...r, generated_until: yesterday } : r,
    ),
  }
}

/** 削除の取り消しで、消えた行を戻す（同じ id があれば足さない）。 */
function restoreById(current = [], items) {
  if (!items?.length) return current
  const have = new Set(current.map((x) => x.id))
  return [...current, ...items.filter((x) => !have.has(x.id))]
}

/** 削除の取り消しで、消えた作業記録を戻す。 */
function restoreTimeEntries(state, entries) {
  const current = state.timeEntries ?? []
  if (!entries?.length) return current
  const have = new Set(current.map((e) => e.id))
  return [...current, ...entries.filter((e) => !have.has(e.id))]
}

// ---- reducer -----------------------------------------------------------

function reducer(state, action) {
  const stamp = () => new Date().toISOString()
  switch (action.type) {
    case 'INIT': return action.state

    case 'ADD_TASK': {
      const draft = makeTask(action.input, state.tasks)
      let task = draft
      let tasks = state.tasks
      if (action.input.insert_before_id) {
        const ids = orderWithInsert(state.tasks, draft, action.input.insert_before_id)
        const order = new Map(ids.map((id, i) => [id, i]))
        const now = draft.updated_at
        tasks = state.tasks.map((t) => {
          const so = order.get(t.id)
          if (so == null || (t.sort_order ?? 0) === so) return t
          return { ...t, sort_order: so, updated_at: now }
        })
        task = { ...draft, sort_order: order.get(draft.id) ?? draft.sort_order }
      }
      let next = { ...state, tasks: [...tasks, task] }
      const now = stamp()
      const assigneeIds = [...new Set(action.input.assignee_ids ?? [])].filter(Boolean)
      if (assigneeIds.length) {
        next = {
          ...next,
          taskAssignees: [
            ...(next.taskAssignees ?? []),
            ...assigneeIds.map((memberId) => ({
              id: uid('a'),
              task_id: task.id,
              member_id: memberId,
              created_at: now,
            })),
          ],
        }
      }
      const checklistTitles = (action.input.checklist_titles ?? [])
        .map((t) => (typeof t === 'string' ? t.trim() : ''))
        .filter(Boolean)
      if (checklistTitles.length) {
        let items = [...(next.checklistItems ?? [])]
        for (const title of checklistTitles) {
          const item = makeChecklistItem(task.id, title, items)
          items = [...items, item]
        }
        next = { ...next, checklistItems: items }
      }
      const memo = typeof action.input.memo === 'string' ? action.input.memo.trim() : ''
      if (memo) {
        next = {
          ...next,
          activities: [
            ...next.activities,
            { id: uid('a'), task_id: task.id, body: memo, created_at: now },
          ],
        }
      }
      return next
    }

    case 'UPDATE_TASK': {
      return {
        ...state,
        tasks: state.tasks.map((t) => {
          if (t.id !== action.id) return t
          const next = { ...t, ...syncDatePatch(t, action.patch), updated_at: stamp() }
          if (Object.prototype.hasOwnProperty.call(action.patch, 'estimate_minutes')) {
            next.estimate_minutes = coerceMinutes(action.patch.estimate_minutes)
          }
          if (Object.prototype.hasOwnProperty.call(action.patch, 'is_milestone')) {
            next.is_milestone = !!action.patch.is_milestone
          }
          if (Object.prototype.hasOwnProperty.call(action.patch, 'workflow_state')) {
            next.workflow_state = coerceWorkflowState(action.patch.workflow_state)
          }
          if (Object.prototype.hasOwnProperty.call(action.patch, 'due_at') && action.patch.due_at !== t.due_at) {
            next.reminder_sent_at = null
          }
          if (!next.due_at) next.reminder_enabled = false
          const startChanged =
            next.start_time !== t.start_time
            || next.start_date !== t.start_date
            || next.scheduled_date !== t.scheduled_date
          if (startChanged) next.start_reminder_sent_at = null
          if (!next.start_time) next.start_reminder_sent_at = null
          return next
        }),
      }
    }

    case 'DELETE_TASK': {
      const removed = state.tasks.find((t) => t.id === action.id)
      const newParent = removed ? removed.parent_id ?? null : null
      return {
        ...state,
        tasks: state.tasks
          .filter((t) => t.id !== action.id)
          .map((t) => (t.parent_id === action.id ? { ...t, parent_id: newParent, updated_at: stamp() } : t)),
        activities: state.activities.filter((a) => a.task_id !== action.id),
        checklistItems: (state.checklistItems ?? []).filter((i) => i.task_id !== action.id),
        dependencies: (state.dependencies ?? []).filter(
          (d) => d.predecessor_id !== action.id && d.successor_id !== action.id,
        ),
        taskAssignees: (state.taskAssignees ?? []).filter((a) => a.task_id !== action.id),
        timeEntries: (state.timeEntries ?? []).filter((e) => e.task_id !== action.id),
        taskLinks: (state.taskLinks ?? []).filter((l) => l.task_id !== action.id),
      }
    }

    case 'DELETE_TASKS': {
      const idSet = new Set(action.ids ?? [])
      if (idSet.size === 0) return state
      const tasksById = new Map(state.tasks.map((t) => [t.id, t]))
      const now = stamp()
      return {
        ...state,
        tasks: state.tasks
          .filter((t) => !idSet.has(t.id))
          .map((t) => {
            if (!t.parent_id || !idSet.has(t.parent_id)) return t
            return { ...t, parent_id: survivingParentId(t, tasksById, idSet), updated_at: now }
          }),
        activities: state.activities.filter((a) => !idSet.has(a.task_id)),
        checklistItems: (state.checklistItems ?? []).filter((i) => !idSet.has(i.task_id)),
        dependencies: (state.dependencies ?? []).filter(
          (d) => !idSet.has(d.predecessor_id) && !idSet.has(d.successor_id),
        ),
        taskAssignees: (state.taskAssignees ?? []).filter((a) => !idSet.has(a.task_id)),
        timeEntries: (state.timeEntries ?? []).filter((e) => !idSet.has(e.task_id)),
        taskLinks: (state.taskLinks ?? []).filter((l) => !idSet.has(l.task_id)),
      }
    }

    case 'SET_PARENT': {
      const moving = state.tasks.find((t) => t.id === action.id)
      if (!moving) return state
      const parentId = action.parentId ?? null
      if (parentId && isSelfOrDescendant(parentId, action.id, state.tasks)) return state
      return {
        ...state,
        tasks: state.tasks.map((t) =>
          t.id === action.id
            ? {
                ...t,
                parent_id: parentId,
                sort_order: nextSiblingSortOrder(
                  state.tasks,
                  parentId,
                  moving.project_id ?? null,
                  action.id,
                ),
                updated_at: stamp(),
              }
            : t,
        ),
      }
    }

    case 'MOVE_IN_TREE': {
      const moving = state.tasks.find((t) => t.id === action.id)
      if (!moving) return state
      const parentId = action.parentId ?? null
      const projectId =
        action.projectId !== undefined ? action.projectId : (moving.project_id ?? null)
      if (parentId && isSelfOrDescendant(parentId, action.id, state.tasks)) return state
      const orderMap = new Map((action.orderedIds ?? []).map((id, i) => [id, i]))
      if (!orderMap.has(action.id)) return state
      const now = stamp()
      return {
        ...state,
        tasks: state.tasks.map((t) => {
          if (t.id === action.id) {
            return {
              ...t,
              parent_id: parentId,
              project_id: projectId,
              sort_order: orderMap.get(t.id),
              updated_at: now,
            }
          }
          if (orderMap.has(t.id)) {
            return { ...t, sort_order: orderMap.get(t.id), updated_at: now }
          }
          return t
        }),
      }
    }

    case 'APPLY_TAG_TO_DESCENDANTS': {
      const task = state.tasks.find((t) => t.id === action.id)
      if (!task?.tag_id) return state
      const ids = new Set(descendantIds(action.id, state.tasks))
      if (ids.size === 0) return state
      const now = stamp()
      let changed = false
      const tasks = state.tasks.map((t) => {
        if (!ids.has(t.id) || t.tag_id === task.tag_id) return t
        changed = true
        return { ...t, tag_id: task.tag_id, updated_at: now }
      })
      if (!changed) return state
      return { ...state, tasks }
    }

    case 'SET_DONE_CASCADE': {
      const byParent = new Map()
      for (const t of state.tasks) {
        const key = t.parent_id ?? '__root__'
        if (!byParent.has(key)) byParent.set(key, [])
        byParent.get(key).push(t)
      }
      const subtree = new Set()
      const walk = (id) => {
        subtree.add(id)
        for (const child of byParent.get(id) ?? []) walk(child.id)
      }
      walk(action.id)
      const now = stamp()
      return {
        ...state,
        tasks: state.tasks.map((t) =>
          subtree.has(t.id)
            ? {
                ...t,
                status: action.done ? 'DONE' : 'TODO',
                completed_at: action.done ? t.completed_at ?? now : null,
                ...(action.done ? CLEAR_WAITING : null),
                updated_at: now,
              }
            : t,
        ),
      }
    }

    case 'ADD_ACTIVITY': {
      const now = stamp()
      const activity = { id: uid('a'), task_id: action.taskId, body: action.body, created_at: now }
      return { ...state, activities: [...state.activities, activity] }
    }

    case 'UPDATE_ACTIVITY': {
      return {
        ...state,
        activities: state.activities.map((a) =>
          a.id === action.id ? { ...a, body: action.body, updated_at: stamp() } : a,
        ),
      }
    }

    case 'DELETE_ACTIVITY': {
      return { ...state, activities: state.activities.filter((a) => a.id !== action.id) }
    }

    case 'CONVERT_ACTIVITY_TO_TASK': {
      const activity = state.activities.find((a) => a.id === action.activityId)
      if (!activity) return state
      const parent = state.tasks.find((t) => t.id === activity.task_id)
      if (!parent) return state

      const lines = activity.body.split('\n')
      let title = ''
      let restStart = 0
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].trim()) {
          title = lines[i].trim()
          restStart = i + 1
          break
        }
      }
      if (!title) return state

      const rest = lines.slice(restStart).join('\n').trim()
      const task = makeTask(
        {
          title,
          project_id: parent.project_id ?? null,
          parent_id: parent.id,
          scheduled_date: null,
        },
        state.tasks,
      )
      let activities = state.activities.filter((a) => a.id !== activity.id)
      if (rest) {
        activities = [
          ...activities,
          { id: uid('a'), task_id: task.id, body: rest, created_at: stamp() },
        ]
      }
      return { ...state, tasks: [...state.tasks, task], activities }
    }

    case 'ADD_CHECKLIST_ITEM': {
      const item = makeChecklistItem(action.taskId, action.title, state.checklistItems)
      return { ...state, checklistItems: [...state.checklistItems, item] }
    }

    case 'UPDATE_CHECKLIST_ITEM': {
      return {
        ...state,
        checklistItems: state.checklistItems.map((i) =>
          i.id === action.id ? { ...i, ...action.patch, updated_at: stamp() } : i,
        ),
      }
    }

    case 'TOGGLE_CHECKLIST_ITEM': {
      return {
        ...state,
        checklistItems: state.checklistItems.map((i) =>
          i.id === action.id ? { ...i, done: !i.done, updated_at: stamp() } : i,
        ),
      }
    }

    case 'DELETE_CHECKLIST_ITEM': {
      return { ...state, checklistItems: state.checklistItems.filter((i) => i.id !== action.id) }
    }

    case 'RESTORE_TASK': {
      if (state.tasks.some((t) => t.id === action.task.id)) return state
      const restoredItems = (action.checklistItems ?? []).filter(
        (i) => !state.checklistItems.some((x) => x.id === i.id),
      )
      const existingDepKeys = new Set(
        (state.dependencies ?? []).map((d) => `${d.predecessor_id}->${d.successor_id}`),
      )
      const restoredDeps = (action.dependencies ?? []).filter(
        (d) => !existingDepKeys.has(`${d.predecessor_id}->${d.successor_id}`),
      )
      const memberIds = new Set((state.members ?? []).map((m) => m.id))
      const restoredAssignees = (action.assignees ?? []).filter(
        (a) =>
          memberIds.has(a.member_id) &&
          !(state.taskAssignees ?? []).some((x) => x.task_id === a.task_id && x.member_id === a.member_id),
      )
      return {
        ...state,
        tasks: [...state.tasks, unifyTaskDates(action.task)],
        checklistItems: [...state.checklistItems, ...restoredItems],
        dependencies: [...(state.dependencies ?? []), ...restoredDeps],
        taskAssignees: [...(state.taskAssignees ?? []), ...restoredAssignees],
        timeEntries: restoreTimeEntries(state, action.timeEntries),
        taskLinks: restoreById(state.taskLinks, action.taskLinks),
      }
    }

    case 'PASTE_TASK': {
      const { source, target } = action
      const overrides = target
        ? {
            scheduled_date: target.scheduled_date ?? null,
            console_end_date: target.console_end_date ?? null,
            start_date: target.start_date ?? null,
            end_date: target.end_date ?? null,
            parent_id: target.parent_id ?? null,
            project_id: target.project_id ?? null,
          }
        : {}
      const task = makeTask({ ...source.task, ...overrides }, state.tasks)
      const newChecklist = (source.checklistItems ?? []).map((c) => ({
        id: uid('cl'),
        task_id: task.id,
        title: c.title,
        done: false,
        sort_order: c.sort_order,
        created_at: task.created_at,
        updated_at: task.created_at,
      }))
      return {
        ...state,
        tasks: [...state.tasks, task],
        checklistItems: [...state.checklistItems, ...newChecklist],
      }
    }

    case 'PASTE_TASKS':
      return pasteTaskBundle(state, action, stamp())

    case 'RESTORE_TASKS': {
      const existing = new Set(state.tasks.map((t) => t.id))
      const restored = (action.tasks ?? []).filter((t) => !existing.has(t.id)).map(unifyTaskDates)
      const restoredItems = (action.checklistItems ?? []).filter(
        (i) => !(state.checklistItems ?? []).some((x) => x.id === i.id),
      )
      const existingDepKeys = new Set(
        (state.dependencies ?? []).map((d) => `${d.predecessor_id}->${d.successor_id}`),
      )
      const restoredDeps = (action.dependencies ?? []).filter(
        (d) => !existingDepKeys.has(`${d.predecessor_id}->${d.successor_id}`),
      )
      const memberIds = new Set((state.members ?? []).map((m) => m.id))
      const restoredAssignees = (action.assignees ?? []).filter(
        (a) =>
          memberIds.has(a.member_id) &&
          !(state.taskAssignees ?? []).some((x) => x.task_id === a.task_id && x.member_id === a.member_id),
      )
      const parentPatches = new Map((action.reparented ?? []).map((r) => [r.id, r.parent_id ?? null]))
      const now = stamp()
      return {
        ...state,
        tasks: [
          ...state.tasks.map((t) =>
            parentPatches.has(t.id) ? { ...t, parent_id: parentPatches.get(t.id), updated_at: now } : t,
          ),
          ...restored,
        ],
        checklistItems: [...(state.checklistItems ?? []), ...restoredItems],
        dependencies: [...(state.dependencies ?? []), ...restoredDeps],
        taskAssignees: [...(state.taskAssignees ?? []), ...restoredAssignees],
        timeEntries: restoreTimeEntries(state, action.timeEntries),
        taskLinks: restoreById(state.taskLinks, action.taskLinks),
      }
    }

    case 'ADD_TIME_ENTRY': {
      const input = action.input ?? {}
      const minutes = coerceMinutes(input.minutes)
      if (!input.task_id || minutes == null) return state
      if (!state.tasks.some((t) => t.id === input.task_id)) return state
      const now = stamp()
      const entry = normalizeTimeEntry({
        id: uid('te'),
        task_id: input.task_id,
        work_date: input.work_date || localDateOf(input.started_at) || todayStr(),
        minutes,
        started_at: input.started_at ?? null,
        ended_at: input.ended_at ?? null,
        note: typeof input.note === 'string' && input.note.trim() ? input.note.trim() : null,
        created_at: now,
        updated_at: now,
      })
      return { ...state, timeEntries: [...(state.timeEntries ?? []), entry] }
    }

    case 'UPDATE_TIME_ENTRY': {
      let changed = false
      const timeEntries = (state.timeEntries ?? []).map((e) => {
        if (e.id !== action.id) return e
        const merged = normalizeTimeEntry({ ...e, ...action.patch, updated_at: stamp() })
        if (!merged) return e
        changed = true
        return merged
      })
      return changed ? { ...state, timeEntries } : state
    }

    case 'SET_WORKFLOW_STATE': {
      const now = stamp()
      let changed = false
      const tasks = state.tasks.map((t) => {
        if (t.id !== action.id) return t
        const patch = workflowPatch(t, action.state, now)
        if (!patch) return t
        changed = true
        return { ...t, ...patch, updated_at: now }
      })
      return changed ? { ...state, tasks } : state
    }

    case 'SET_BASELINE': {
      // action: { projectIds: (string|null)[], entries: {id,start,end}[] }
      // 対象プロジェクトのタスクを entries で上書きし、entries にないもの（日付なし）は消す。
      const scope = new Set((action.projectIds ?? []).map((id) => id ?? null))
      const byId = new Map((action.entries ?? []).map((e) => [e.id, e]))
      const now = stamp()
      const tasks = state.tasks.map((t) => {
        if (!scope.has(t.project_id ?? null)) return t
        const e = byId.get(t.id)
        const start = e?.start ?? null
        const end = e?.end ?? null
        if ((t.baseline_start ?? null) === start && (t.baseline_end ?? null) === end) return t
        return { ...t, baseline_start: start, baseline_end: end, updated_at: now }
      })
      const projects = state.projects.map((p) =>
        scope.has(p.id) ? { ...p, baseline_at: action.clear ? null : now, updated_at: now } : p,
      )
      return { ...state, tasks, projects }
    }

    case 'APPLY_SCHEDULE_SHIFT': {
      // plan: { id, start, end }[]（WBS の日付を書き換える。時刻はそのまま）
      const byId = new Map((action.plan ?? []).map((p) => [p.id, p]))
      if (!byId.size) return state
      const now = stamp()
      return {
        ...state,
        tasks: state.tasks.map((t) => {
          const p = byId.get(t.id)
          if (!p) return t
          return { ...t, ...syncDatePatch(t, { start_date: p.start, end_date: p.end }), updated_at: now }
        }),
      }
    }

    case 'ADD_TASK_LINK': {
      if (!action.taskId || !action.url || !state.tasks.some((t) => t.id === action.taskId)) return state
      const links = state.taskLinks ?? []
      const order = links.filter((l) => l.task_id === action.taskId).length
      const link = {
        id: uid('ln'),
        task_id: action.taskId,
        url: action.url,
        title: action.title?.trim() || null,
        sort_order: order,
        created_at: stamp(),
      }
      return { ...state, taskLinks: [...links, link] }
    }

    case 'DELETE_TASK_LINK':
      return { ...state, taskLinks: (state.taskLinks ?? []).filter((l) => l.id !== action.id) }

    case 'DELETE_TIME_ENTRY':
      return { ...state, timeEntries: (state.timeEntries ?? []).filter((e) => e.id !== action.id) }

    case 'IMPORT': {
      return {
        ...action.state,
        tasks: (action.state.tasks ?? []).map(unifyTaskDates),
        checklistItems: (action.state.checklistItems ?? []).map(normalizeChecklistItem),
        dependencies: (action.state.dependencies ?? []).map(normalizeDependency),
        tags: (action.state.tags ?? []).map(normalizeTag),
        members: (action.state.members ?? []).map(normalizeMember),
        projectMembers: (action.state.projectMembers ?? []).map(normalizeProjectMember),
        taskAssignees: (action.state.taskAssignees ?? []).map(normalizeTaskAssignee),
        taskTemplates: (action.state.taskTemplates ?? []).map(normalizeTemplate),
        timeEntries: (action.state.timeEntries ?? []).map(normalizeTimeEntry).filter(Boolean),
        taskLinks: (action.state.taskLinks ?? []).map(normalizeTaskLink).filter(Boolean),
        recurringRules: (action.state.recurringRules ?? []).map(normalizeRecurringRule),
        daysOff: (action.state.daysOff ?? []).map(normalizeDayOff).filter(Boolean),
      }
    }

    case 'ADD_TEMPLATE': {
      const now = stamp()
      const tpl = normalizeTemplate({
        ...action.input,
        id: uid('tp'),
        sort_order: (state.taskTemplates ?? []).length,
        created_at: now,
        updated_at: now,
      })
      return { ...state, taskTemplates: [...(state.taskTemplates ?? []), tpl] }
    }

    case 'UPDATE_TEMPLATE': {
      return {
        ...state,
        taskTemplates: (state.taskTemplates ?? []).map((t) =>
          t.id === action.id ? normalizeTemplate({ ...t, ...action.patch, updated_at: stamp() }) : t,
        ),
      }
    }

    case 'DELETE_TEMPLATE': {
      return { ...state, taskTemplates: (state.taskTemplates ?? []).filter((t) => t.id !== action.id) }
    }

    // ---- 定期タスク（docs/features/recurring_tasks_specification.md） ----
    case 'ADD_RECURRING_RULE': {
      const now = stamp()
      const rule = normalizeRecurringRule({
        ...action.input,
        id: uid('rr'),
        active: action.input.active ?? true,
        generated_until: null,
        sort_order: (state.recurringRules ?? []).length,
        created_at: now,
        updated_at: now,
      })
      if (!rule.title || !rule.weekdays.length) return state
      const added = { ...state, recurringRules: [...(state.recurringRules ?? []), rule] }
      return generateRecurringTasks(added, action.today, rule.id)
    }

    case 'UPDATE_RECURRING_RULE': {
      const current = (state.recurringRules ?? []).find((r) => r.id === action.id)
      if (!current) return state
      const merged = normalizeRecurringRule({
        ...current,
        ...action.patch,
        id: current.id,
        created_at: current.created_at,
        updated_at: stamp(),
      })
      if (!merged.title || !merged.weekdays.length) return state
      // 未着手の今日以降分を作り直す（停止中なら取り下げのみ）
      const withdrawn = withdrawRecurringTasks(state, current.id, action.today)
      const updated = {
        ...withdrawn,
        recurringRules: withdrawn.recurringRules.map((r) =>
          r.id === current.id ? { ...merged, generated_until: r.generated_until } : r,
        ),
      }
      return generateRecurringTasks(updated, action.today, current.id)
    }

    case 'DELETE_RECURRING_RULE': {
      // 完了・着手済みの回は残す。残った回は recurrence を外して通常タスクにする
      const withdrawn = withdrawRecurringTasks(state, action.id, action.today)
      return {
        ...withdrawn,
        tasks: withdrawn.tasks.map((t) => (t.recurrence === action.id ? { ...t, recurrence: null } : t)),
        recurringRules: withdrawn.recurringRules.filter((r) => r.id !== action.id),
      }
    }

    case 'GENERATE_RECURRING': {
      return generateRecurringTasks(state, action.today)
    }

    // ---- お休み（docs/features/days_off_specification.md）。タスクとは別の日付の印 ----
    case 'SET_DAYS_OFF': {
      const current = state.daysOff ?? []
      const daysOff = upsertDaysOff(current, action.dates, action.input, { now: stamp(), makeId: () => uid('do') })
      return daysOff === current ? state : { ...state, daysOff }
    }

    case 'REMOVE_DAYS_OFF': {
      const current = state.daysOff ?? []
      const daysOff = removeDaysOff(current, action.dates)
      return daysOff === current ? state : { ...state, daysOff }
    }

    // 選択したテンプレートを対象月に展開（親 + サブタスク + チェックリスト）
    case 'ADD_FROM_TEMPLATES': {
      let tasks = state.tasks
      let items = state.checklistItems ?? []
      for (const id of action.ids) {
        const tpl = (state.taskTemplates ?? []).find((t) => t.id === id)
        if (!tpl) continue
        const date = dateInMonthClamped(action.month, tpl.day_of_month)
        const parent = makeTask({
          title: tpl.title || tpl.name,
          scheduled_date: date,
          category_id: tpl.category_id,
          project_id: tpl.project_id,
          priority: tpl.priority,
        }, tasks)
        tasks = [...tasks, parent]
        for (const title of tpl.checklist) {
          items = [...items, makeChecklistItem(parent.id, title, items)]
        }
        for (const title of tpl.subtasks) {
          const child = makeTask({
            title,
            project_id: parent.project_id ?? null,
            category_id: parent.category_id ?? null,
            parent_id: parent.id,
            scheduled_date: null,
          }, tasks)
          tasks = [...tasks, child]
        }
      }
      return { ...state, tasks, checklistItems: items }
    }

    case 'TOGGLE_COMPLETE': {
      return {
        ...state,
        tasks: state.tasks.map((t) => {
          if (t.id !== action.id) return t
          const done = t.status === 'DONE'
          return {
            ...t,
            status: done ? 'TODO' : 'DONE',
            completed_at: done ? null : stamp(),
            ...(done ? null : CLEAR_WAITING),
            updated_at: stamp(),
          }
        }),
      }
    }

    case 'MOVE_TO_DATE': {
      return {
        ...state,
        tasks: state.tasks.map((t) => {
          if (t.id !== action.id) return t
          return {
            ...t,
            ...syncedDateFields(action.date, null),
            sort_order: nextSortOrder(state.tasks, (x) => x.scheduled_date === action.date && x.id !== t.id),
            updated_at: stamp(),
          }
        }),
      }
    }

    case 'BULK_MOVE_TO_DATE': {
      const ids = new Set(action.ids ?? [])
      if (ids.size === 0) return state
      let order = nextSortOrder(state.tasks, (x) => x.scheduled_date === action.date && !ids.has(x.id))
      return {
        ...state,
        tasks: state.tasks.map((t) => {
          if (!ids.has(t.id)) return t
          const next = {
            ...t,
            ...syncedDateFields(action.date, null),
            sort_order: order++,
            updated_at: stamp(),
          }
          return next
        }),
      }
    }

    case 'BULK_COMPLETE': {
      const ids = new Set(action.ids ?? [])
      if (ids.size === 0) return state
      const now = stamp()
      return {
        ...state,
        tasks: state.tasks.map((t) => {
          if (!ids.has(t.id) || t.status === 'DONE') return t
          return {
            ...t,
            status: 'DONE',
            completed_at: now,
            ...CLEAR_WAITING,
            updated_at: now,
          }
        }),
      }
    }

    case 'SET_TODAY_PICKS': {
      const tasks = applyTodayPicks(state.tasks, action.ids ?? [], action.date, stamp())
      return tasks === state.tasks ? state : { ...state, tasks }
    }

    case 'REORDER': {
      const orderMap = new Map(action.orderedIds.map((id, i) => [id, i]))
      return {
        ...state,
        tasks: state.tasks.map((t) =>
          orderMap.has(t.id) ? { ...t, sort_order: orderMap.get(t.id), updated_at: stamp() } : t,
        ),
      }
    }

    case 'ADD_CATEGORY': {
      const now = stamp()
      const cat = {
        id: uid('c'),
        name: action.name.trim(),
        color: null,
        sort_order: state.categories.length,
        created_at: now,
        updated_at: now,
      }
      return { ...state, categories: [...state.categories, cat] }
    }

    case 'UPDATE_CATEGORY': {
      const patch = typeof action.patch === 'string' ? { name: action.patch.trim() } : action.patch
      return {
        ...state,
        categories: state.categories.map((c) =>
          c.id === action.id ? { ...c, ...patch, updated_at: stamp() } : c,
        ),
      }
    }

    case 'DELETE_CATEGORY': {
      return {
        ...state,
        categories: state.categories.filter((c) => c.id !== action.id),
        tasks: state.tasks.map((t) => (t.category_id === action.id ? { ...t, category_id: null } : t)),
      }
    }

    case 'ADD_PROJECT': {
      const now = stamp()
      const project = {
        id: uid('p'),
        name: action.name.trim(),
        color: action.color ?? null,
        sort_order: state.projects.length,
        hidden: false,
        created_at: now,
        updated_at: now,
      }
      return { ...state, projects: [...state.projects, project] }
    }

    case 'UPDATE_PROJECT': {
      let patch = typeof action.patch === 'string' ? { name: action.patch.trim() } : action.patch
      if (patch && Object.prototype.hasOwnProperty.call(patch, 'key')) {
        patch = { ...patch, key: normalizeProjectKey(patch.key) }
      }
      return {
        ...state,
        projects: state.projects.map((p) =>
          p.id === action.id ? { ...p, ...patch, updated_at: stamp() } : p,
        ),
      }
    }

    case 'REORDER_PROJECTS': {
      // orderedIds = 表示中プロジェクトの新しい並び。非表示プロジェクトは今の位置に残す。
      const moving = new Set(action.orderedIds)
      const sorted = [...state.projects].sort(
        (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0),
      )
      const queue = action.orderedIds
        .map((id) => sorted.find((p) => p.id === id))
        .filter(Boolean)
      const merged = sorted.map((p) => (moving.has(p.id) ? queue.shift() ?? p : p))
      const orderMap = new Map(merged.map((p, i) => [p.id, i]))
      const now = stamp()
      return {
        ...state,
        projects: state.projects.map((p) => {
          const so = orderMap.get(p.id)
          if (so == null || p.sort_order === so) return p
          return { ...p, sort_order: so, updated_at: now }
        }),
      }
    }

    case 'DELETE_PROJECT': {
      return {
        ...state,
        projects: state.projects.filter((p) => p.id !== action.id),
        tasks: state.tasks.map((t) => (t.project_id === action.id ? { ...t, project_id: null } : t)),
        projectMembers: (state.projectMembers ?? []).filter((pm) => pm.project_id !== action.id),
      }
    }

    case 'ADD_TAG': {
      const now = stamp()
      const tag = {
        id: uid('g'),
        name: action.name.trim(),
        color: action.color ?? '#C0402E',
        sort_order: (state.tags ?? []).length,
        created_at: now,
        updated_at: now,
      }
      return { ...state, tags: [...(state.tags ?? []), tag] }
    }

    case 'UPDATE_TAG': {
      const patch = typeof action.patch === 'string' ? { name: action.patch.trim() } : action.patch
      return {
        ...state,
        tags: (state.tags ?? []).map((t) =>
          t.id === action.id ? { ...t, ...patch, updated_at: stamp() } : t,
        ),
      }
    }

    case 'DELETE_TAG': {
      return {
        ...state,
        tags: (state.tags ?? []).filter((t) => t.id !== action.id),
        tasks: state.tasks.map((t) => (t.tag_id === action.id ? { ...t, tag_id: null, updated_at: stamp() } : t)),
      }
    }

    case 'ADD_MEMBER': {
      const now = stamp()
      const member = {
        id: uid('m'),
        name: action.name.trim(),
        color: action.color ?? null,
        sort_order: (state.members ?? []).length,
        created_at: now,
        updated_at: now,
      }
      return { ...state, members: [...(state.members ?? []), member] }
    }

    case 'UPDATE_MEMBER': {
      const patch = typeof action.patch === 'string' ? { name: action.patch.trim() } : action.patch
      return {
        ...state,
        members: (state.members ?? []).map((m) =>
          m.id === action.id ? { ...m, ...patch, updated_at: stamp() } : m,
        ),
      }
    }

    case 'DELETE_MEMBER': {
      return {
        ...state,
        members: (state.members ?? []).filter((m) => m.id !== action.id),
        projectMembers: (state.projectMembers ?? []).filter((pm) => pm.member_id !== action.id),
        taskAssignees: (state.taskAssignees ?? []).filter((a) => a.member_id !== action.id),
      }
    }

    case 'ADD_PROJECT_MEMBER': {
      const list = state.projectMembers ?? []
      if (list.some((pm) => pm.project_id === action.projectId && pm.member_id === action.memberId)) return state
      const pm = {
        id: uid('pm'),
        project_id: action.projectId,
        member_id: action.memberId,
        sort_order: nextSortOrder(list, (x) => x.project_id === action.projectId),
        created_at: stamp(),
      }
      return { ...state, projectMembers: [...list, pm] }
    }

    case 'REMOVE_PROJECT_MEMBER': {
      // プロジェクトから外したメンバーは、そのプロジェクトのタスクの担当からも外す
      const projectTaskIds = new Set(
        state.tasks.filter((t) => (t.project_id ?? null) === action.projectId).map((t) => t.id),
      )
      return {
        ...state,
        projectMembers: (state.projectMembers ?? []).filter(
          (pm) => !(pm.project_id === action.projectId && pm.member_id === action.memberId),
        ),
        taskAssignees: (state.taskAssignees ?? []).filter(
          (a) => !(a.member_id === action.memberId && projectTaskIds.has(a.task_id)),
        ),
      }
    }

    case 'TOGGLE_TASK_ASSIGNEE': {
      const list = state.taskAssignees ?? []
      const exists = list.some((a) => a.task_id === action.taskId && a.member_id === action.memberId)
      return {
        ...state,
        taskAssignees: exists
          ? list.filter((a) => !(a.task_id === action.taskId && a.member_id === action.memberId))
          : [...list, { id: uid('a'), task_id: action.taskId, member_id: action.memberId, created_at: stamp() }],
      }
    }

    // 複数タスクのタグを一括で設定（tagId=null で外す）
    case 'SET_TASKS_TAG': {
      const ids = new Set(action.ids)
      const now = stamp()
      let changed = false
      const tasks = state.tasks.map((t) => {
        if (!ids.has(t.id) || (t.tag_id ?? null) === action.tagId) return t
        changed = true
        return { ...t, tag_id: action.tagId, updated_at: now }
      })
      return changed ? { ...state, tasks } : state
    }

    // 複数タスクに担当者を一括で付ける（on=true）／外す（on=false）
    case 'SET_TASKS_ASSIGNEE': {
      const ids = new Set(action.ids)
      const list = state.taskAssignees ?? []
      if (!action.on) {
        const next = list.filter((a) => !(a.member_id === action.memberId && ids.has(a.task_id)))
        return next.length === list.length ? state : { ...state, taskAssignees: next }
      }
      const has = new Set(list.filter((a) => a.member_id === action.memberId).map((a) => a.task_id))
      const now = stamp()
      const added = action.ids
        .filter((id) => !has.has(id))
        .map((id) => ({ id: uid('a'), task_id: id, member_id: action.memberId, created_at: now }))
      return added.length ? { ...state, taskAssignees: [...list, ...added] } : state
    }

    case 'ADD_TASK_WITH_CHILDREN': {
      const parent = makeTask(action.parentInput, state.tasks)
      let tasks = [...state.tasks, parent]
      for (const title of action.childTitles) {
        const child = makeTask(
          { title, project_id: parent.project_id ?? null, parent_id: parent.id, scheduled_date: null },
          tasks,
        )
        tasks = [...tasks, child]
      }
      return { ...state, tasks }
    }

    // AI 分解の結果を子タスクとして追加（期間・担当・順番の依存線つき）
    case 'ADD_DECOMPOSED_CHILDREN': {
      const parent = state.tasks.find((t) => t.id === action.parentId)
      if (!parent) return state
      const now = stamp()
      let tasks = state.tasks
      const assignees = []
      const deps = []
      let prevId = null
      for (const c of action.children) {
        const child = makeTask(
          {
            title: c.title,
            project_id: parent.project_id ?? null,
            category_id: parent.category_id ?? null,
            tag_id: parent.tag_id ?? null,
            parent_id: parent.id,
            start_date: c.start_date ?? null,
            end_date: c.end_date ?? null,
          },
          tasks,
        )
        tasks = [...tasks, child]
        if (c.member_id) assignees.push({ id: uid('a'), task_id: child.id, member_id: c.member_id, created_at: now })
        if (action.chain && prevId) deps.push(makeDependency(prevId, child.id))
        prevId = child.id
      }
      return {
        ...state,
        tasks,
        taskAssignees: [...(state.taskAssignees ?? []), ...assignees],
        dependencies: [...(state.dependencies ?? []), ...deps],
      }
    }

    case 'ADD_DEPENDENCY': {
      const predecessorId = action.predecessorId
      const successorId = action.successorId
      const deps = state.dependencies ?? []
      if (hasLink(deps, predecessorId, successorId)) return state
      if (wouldCreateCycle(deps, predecessorId, successorId)) return state
      if (!state.tasks.some((t) => t.id === predecessorId) || !state.tasks.some((t) => t.id === successorId)) {
        return state
      }
      return { ...state, dependencies: [...deps, makeDependency(predecessorId, successorId)] }
    }

    case 'REMOVE_DEPENDENCY': {
      return {
        ...state,
        dependencies: (state.dependencies ?? []).filter(
          (d) => !(d.predecessor_id === action.predecessorId && d.successor_id === action.successorId),
        ),
      }
    }

    case 'ADD_SUCCESSOR_TASK': {
      const predecessor = state.tasks.find((t) => t.id === action.predecessorId)
      if (!predecessor) return state
      const title = (action.title ?? '').trim()
      if (!title) return state
      const task = makeTask(
        {
          title,
          project_id: predecessor.project_id ?? null,
          parent_id: predecessor.parent_id ?? null,
          scheduled_date: null,
        },
        state.tasks,
      )
      const dep = makeDependency(predecessor.id, task.id)
      return {
        ...state,
        tasks: [...state.tasks, task],
        dependencies: [...(state.dependencies ?? []), dep],
      }
    }

    case 'RESET': {
      const initial = makeInitialState()
      return { ...initial }
    }

    default: return state
  }
}

// ---- DB sync (state diff → Repository) ---------------------------------

let syncChain = Promise.resolve()
let syncEpoch = 0

async function doSyncToDb(prevState, nextState, action) {
  // IMPORT / RESET は state を丸ごと入れ替えるので、保存先も丸ごと置き換える
  const cs = action.type === 'IMPORT' || action.type === 'RESET'
    ? replaceAllChangeSet(nextState)
    : diffState(prevState, nextState)
  if (isEmptyChangeSet(cs)) return
  await getRepository().applyChanges(cs)
}

function syncToDb(prevState, nextState, action) {
  const epoch = syncEpoch
  syncChain = syncChain
    .then(() => {
      if (epoch !== syncEpoch) return
      return doSyncToDb(prevState, nextState, action)
    })
    .catch((e) => console.error('syncToDb error', action.type, e))
}

export function flushSync() {
  return syncChain
}

/** Drop queued DB writes so a reload can take the file contents as source of truth. */
export function discardPendingDbSync() {
  syncEpoch += 1
  syncChain = Promise.resolve()
}

const CLOSE_FLUSH_TIMEOUT_MS = 3000

function flushSyncWithTimeout(ms = CLOSE_FLUSH_TIMEOUT_MS) {
  return Promise.race([
    flushSync(),
    new Promise((resolve) => setTimeout(resolve, ms)),
  ])
}

// ---- context -----------------------------------------------------------

const StoreContext = createContext(null)

export function StoreProvider({ children }) {
  const [state, dispatch] = useReducer(reducer, { version: 1, tasks: [], categories: [], projects: [], activities: [], checklistItems: [], dependencies: [], tags: [], taskTemplates: [], timeEntries: [], taskLinks: [], recurringRules: [], daysOff: [] })
  const [ready, setReady] = useState(false)
  const [loadError, setLoadError] = useState(null)
  const [gate, setGate] = useState('check') // 'check' | 'setup' | 'app'
  const [defaultDbPath, setDefaultDbPath] = useState('')
  const [setupBusy, setSetupBusy] = useState(false)
  const [setupError, setSetupError] = useState('')
  const [toast, setToast] = useState(null)
  const toastTimer = useRef(null)
  const prevStateRef = useRef(state)
  const [clipboardTask, setClipboardTaskState] = useState(null)
  const clipboardRef = useRef(null)
  function setClipboardTask(v) {
    clipboardRef.current = v
    setClipboardTaskState(v)
  }

  const reloadFromDb = useCallback(async () => {
    const s = await loadState()
    dispatch({ type: 'INIT', state: s })
    prevStateRef.current = s
  }, [])

  const startLoad = useCallback(() => {
    setGate('app')
    setReady(false)
    setLoadError(null)
    loadState()
      .then((s) => {
        dispatch({ type: 'INIT', state: s })
        prevStateRef.current = s
        setLoadError(null)
        setReady(true)
      })
      .catch((e) => {
        setLoadError(String(e))
        setReady(true)
      })
  }, [])

  // 初回: 保存先が未定ならセットアップ。決まっていれば DB からロード
  useEffect(() => {
    let cancelled = false
    needsDbSetup()
      .then((status) => {
        if (cancelled) return
        if (status.needed) {
          setDefaultDbPath(status.defaultPath)
          setGate('setup')
          return
        }
        startLoad()
      })
      .catch(() => {
        if (!cancelled) startLoad()
      })
    return () => {
      cancelled = true
    }
  }, [startLoad])

  async function handleSetupDefault() {
    setSetupBusy(true)
    setSetupError('')
    try {
      await prepareDefaultDb()
      startLoad()
    } catch (e) {
      setSetupError(e?.message || String(e))
      setSetupBusy(false)
    }
  }

  async function handleSetupPick() {
    let file
    try {
      file = await pickDbFile()
    } catch (e) {
      setSetupError(e?.message || String(e))
      return
    }
    if (!file) return
    setSetupBusy(true)
    setSetupError('')
    try {
      await reconnectDb(file)
      startLoad()
    } catch (e) {
      setSetupError(e?.message || String(e))
      setSetupBusy(false)
    }
  }

  async function handlePickOnError() {
    let file
    try {
      file = await pickDbFile()
    } catch (e) {
      setLoadError(e?.message || String(e))
      return
    }
    if (!file) return
    setReady(false)
    setLoadError(null)
    try {
      await reconnectDb(file)
      const s = await loadState()
      dispatch({ type: 'INIT', state: s })
      prevStateRef.current = s
      setLoadError(null)
      setReady(true)
    } catch (e) {
      setLoadError(e?.message || String(e))
      setReady(true)
    }
  }

  // × はウィンドウを隠すだけ。トレイの「終了」で flush してプロセス終了する。
  useEffect(() => {
    let unlistenClose
    let unlistenQuit
    import('@tauri-apps/api/window').then(({ getCurrentWindow }) => {
      getCurrentWindow().onCloseRequested(async (event) => {
        event.preventDefault()
        try {
          await getCurrentWindow().hide()
        } catch (e) {
          console.error('hide failed', e)
        }
      }).then((fn) => { unlistenClose = fn })
    })
    import('@tauri-apps/api/event').then(({ listen }) => {
      listen('app-quit-requested', async () => {
        try {
          await flushSyncWithTimeout()
        } finally {
          try {
            const { exit } = await import('@tauri-apps/plugin-process')
            await exit(0)
          } catch (e) {
            console.error('exit failed', e)
          }
        }
      }).then((fn) => { unlistenQuit = fn })
    })
    return () => {
      unlistenClose?.()
      unlistenQuit?.()
    }
  }, [])

  // dispatch をラップして DB sync
  // reducer は1回だけ実行し、その結果を React と DB の両方に使う
  // （2回実行すると uid() がずれ、画面の ID と DB の ID が不一致になる）
  const dispatchWithSync = useMemo(() => (action) => {
    if (action.type === 'INIT') {
      dispatch(action)
      prevStateRef.current = action.state
      return
    }
    const prevState = prevStateRef.current
    const nextState = withTaskNumbers(reducer(prevState, action))
    prevStateRef.current = nextState
    dispatch({ type: 'INIT', state: nextState })
    syncToDb(prevState, nextState, action)
  }, [])

  // 定期タスク: 読み込み完了時と日付が変わった時（トレイ常駐で日をまたぐ）に今日〜1週間先分を作る
  useEffect(() => {
    if (!ready || loadError) return
    let lastDay = null
    const run = () => {
      const today = todayStr()
      if (today === lastDay) return
      lastDay = today
      dispatchWithSync({ type: 'GENERATE_RECURRING', today })
    }
    run()
    const timer = setInterval(run, 60_000)
    window.addEventListener('focus', run)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', run)
    }
  }, [ready, loadError, dispatchWithSync])

  function showToast(message, undo) {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    setToast({ message, undo })
    toastTimer.current = setTimeout(() => setToast(null), 6000)
  }

  function dismissToast() {
    if (toastTimer.current) clearTimeout(toastTimer.current)
    setToast(null)
  }

  const actions = useMemo(() => {
    function pasteBundle(clip, anchor) {
      const idMap = {}
      for (const item of clip.bundle.items) idMap[item.task.id] = uid('t')
      dispatchWithSync({
        type: 'PASTE_TASKS',
        items: clip.bundle.items,
        dependencies: clip.bundle.dependencies ?? [],
        anchor: anchor
          ? { id: anchor.id, parent_id: anchor.parent_id ?? null, project_id: anchor.project_id ?? null }
          : null,
        idMap,
      })
      const n = clip.bundle.items.length
      showToast(n === 1 ? 'タスクを貼り付けました' : `${n}件のタスクを貼り付けました`)
      return Object.values(idMap)
    }
    return {
    addTask: (input) => dispatchWithSync({ type: 'ADD_TASK', input }),
    addTaskWithChildren: (parentInput, childTitles) =>
      dispatchWithSync({ type: 'ADD_TASK_WITH_CHILDREN', parentInput, childTitles }),
    /** children: [{ title, start_date, end_date, member_id }]、chain=true で上から順に依存線を引く */
    addDecomposedChildren: (parentId, children, { chain = false } = {}) =>
      dispatchWithSync({ type: 'ADD_DECOMPOSED_CHILDREN', parentId, children, chain }),
    updateTask: (id, patch) => dispatchWithSync({ type: 'UPDATE_TASK', id, patch }),
    toggleComplete: (id) => dispatchWithSync({ type: 'TOGGLE_COMPLETE', id }),
    // ---- 待ち状態 ----
    setWaiting: (id, { waiting_for = null, follow_up_date = null } = {}) => {
      const cur = prevStateRef.current.tasks.find((t) => t.id === id)
      if (!cur) return
      const who = typeof waiting_for === 'string' ? waiting_for.trim() || null : null
      const wasWaiting = !!cur.waiting_since
      dispatchWithSync({
        type: 'UPDATE_TASK',
        id,
        patch: {
          waiting_since: cur.waiting_since ?? new Date().toISOString(),
          waiting_for: who,
          follow_up_date: follow_up_date || null,
        },
      })
      if (!wasWaiting) {
        dispatchWithSync({ type: 'ADD_ACTIVITY', taskId: id, body: who ? `待ち開始: ${who}` : '待ち開始' })
      }
    },
    clearWaiting: (id) => {
      const cur = prevStateRef.current.tasks.find((t) => t.id === id)
      if (!cur?.waiting_since) return
      dispatchWithSync({ type: 'UPDATE_TASK', id, patch: { ...CLEAR_WAITING } })
      dispatchWithSync({ type: 'ADD_ACTIVITY', taskId: id, body: '待ち解除' })
    },
    // ---- 今日の3つ ----
    setTodayPicks: (ids, date = todayStr()) => dispatchWithSync({ type: 'SET_TODAY_PICKS', ids, date }),
    togglePick: (id, date = todayStr()) => {
      const current = todayPicks(prevStateRef.current.tasks, date).map((t) => t.id)
      const next = togglePickIds(current, id)
      if (next === current) {
        showToast('今日の3つは3件までです')
        return false
      }
      dispatchWithSync({ type: 'SET_TODAY_PICKS', ids: next, date })
      return true
    },
    setTaskParent: (id, parentId) => dispatchWithSync({ type: 'SET_PARENT', id, parentId }),
    moveInTree: (id, { parentId, projectId, orderedIds }) =>
      dispatchWithSync({ type: 'MOVE_IN_TREE', id, parentId, projectId, orderedIds }),
    setTaskDates: (id, start_date, end_date) => {
      const patch = { start_date, end_date }
      if (!start_date && !end_date) {
        patch.start_time = null
        patch.end_time = null
      }
      dispatchWithSync({ type: 'UPDATE_TASK', id, patch })
    },
    setTaskSchedule: (id, start_date, end_date, start_time, end_time) =>
      dispatchWithSync({
        type: 'UPDATE_TASK',
        id,
        patch: { start_date, end_date, start_time, end_time },
      }),
    setSubtreeDone: (id, done) => dispatchWithSync({ type: 'SET_DONE_CASCADE', id, done }),
    applyTagToDescendants: (id) => {
      const cur = prevStateRef.current
      const task = cur.tasks.find((t) => t.id === id)
      if (!task?.tag_id) return
      const n = descendantIds(id, cur.tasks).filter((cid) => {
        const child = cur.tasks.find((t) => t.id === cid)
        return child && child.tag_id !== task.tag_id
      }).length
      if (n === 0) return
      dispatchWithSync({ type: 'APPLY_TAG_TO_DESCENDANTS', id })
      showToast(`子タスク ${n} 件にタグを付けました`)
    },
    addSubtask: (parent, title) =>
      dispatchWithSync({
        type: 'ADD_TASK',
        input: { title, project_id: parent.project_id ?? null, parent_id: parent.id, scheduled_date: null },
      }),
    moveToDate: (id, date) => dispatchWithSync({ type: 'MOVE_TO_DATE', id, date }),
    bulkMoveToDate: (ids, date) => {
      if (!ids?.length) return
      dispatchWithSync({ type: 'BULK_MOVE_TO_DATE', ids, date })
      const label = !date ? 'Inboxへ移しました' : date === todayStr() ? '今日へ移動しました' : '移動しました'
      showToast(`${ids.length}件を${label}`)
    },
    bulkComplete: (ids) => {
      if (!ids?.length) return
      dispatchWithSync({ type: 'BULK_COMPLETE', ids })
      showToast(`${ids.length}件を完了しました`)
    },
    setConsoleDateRange: (id, start, end) => {
      const patch = normalizeConsoleDateRange(start, end)
      dispatchWithSync({ type: 'UPDATE_TASK', id, patch })
    },
    reorder: (orderedIds) => dispatchWithSync({ type: 'REORDER', orderedIds }),
    addCategory: (name) => dispatchWithSync({ type: 'ADD_CATEGORY', name }),
    updateCategory: (id, patch) => dispatchWithSync({ type: 'UPDATE_CATEGORY', id, patch }),
    deleteCategory: (id) => dispatchWithSync({ type: 'DELETE_CATEGORY', id }),
    addProject: (name, color) => dispatchWithSync({ type: 'ADD_PROJECT', name, color }),
    updateProject: (id, patch) => dispatchWithSync({ type: 'UPDATE_PROJECT', id, patch }),
    deleteProject: (id) => dispatchWithSync({ type: 'DELETE_PROJECT', id }),
    reorderProjects: (orderedIds) => dispatchWithSync({ type: 'REORDER_PROJECTS', orderedIds }),
    addTag: (name, color) => dispatchWithSync({ type: 'ADD_TAG', name, color }),
    updateTag: (id, patch) => dispatchWithSync({ type: 'UPDATE_TAG', id, patch }),
    deleteTag: (id) => dispatchWithSync({ type: 'DELETE_TAG', id }),
    addTemplate: (input) => dispatchWithSync({ type: 'ADD_TEMPLATE', input }),
    updateTemplate: (id, patch) => dispatchWithSync({ type: 'UPDATE_TEMPLATE', id, patch }),
    deleteTemplate: (id) => dispatchWithSync({ type: 'DELETE_TEMPLATE', id }),
    addFromTemplates: (ids, month) => dispatchWithSync({ type: 'ADD_FROM_TEMPLATES', ids, month }),
    addRecurringRule: (input) => dispatchWithSync({ type: 'ADD_RECURRING_RULE', input, today: todayStr() }),
    updateRecurringRule: (id, patch) => dispatchWithSync({ type: 'UPDATE_RECURRING_RULE', id, patch, today: todayStr() }),
    deleteRecurringRule: (id) => dispatchWithSync({ type: 'DELETE_RECURRING_RULE', id, today: todayStr() }),
    generateRecurring: () => dispatchWithSync({ type: 'GENERATE_RECURRING', today: todayStr() }),
    // お休み: dates は 'YYYY-MM-DD' の配列（土日祝の除外は呼び出し側で dayOffDatesInRange）
    setDaysOff: (dates, input) => dispatchWithSync({ type: 'SET_DAYS_OFF', dates, input }),
    removeDaysOff: (dates) => dispatchWithSync({ type: 'REMOVE_DAYS_OFF', dates }),
    addMember: (name, color) => dispatchWithSync({ type: 'ADD_MEMBER', name, color }),
    updateMember: (id, patch) => dispatchWithSync({ type: 'UPDATE_MEMBER', id, patch }),
    deleteMember: (id) => dispatchWithSync({ type: 'DELETE_MEMBER', id }),
    addProjectMember: (projectId, memberId) =>
      dispatchWithSync({ type: 'ADD_PROJECT_MEMBER', projectId, memberId }),
    removeProjectMember: (projectId, memberId) =>
      dispatchWithSync({ type: 'REMOVE_PROJECT_MEMBER', projectId, memberId }),
    toggleTaskAssignee: (taskId, memberId) =>
      dispatchWithSync({ type: 'TOGGLE_TASK_ASSIGNEE', taskId, memberId }),
    setTasksTag: (ids, tagId) => {
      const cur = prevStateRef.current
      const idSet = new Set(ids ?? [])
      const targets = cur.tasks.filter((t) => idSet.has(t.id) && (t.tag_id ?? null) !== tagId)
      if (targets.length === 0) return
      dispatchWithSync({ type: 'SET_TASKS_TAG', ids: targets.map((t) => t.id), tagId })
      const tag = tagId ? (cur.tags ?? []).find((g) => g.id === tagId) : null
      // 取り消しは元のタグごとにまとめて戻す
      const byPrev = new Map()
      for (const t of targets) {
        const k = t.tag_id ?? null
        if (!byPrev.has(k)) byPrev.set(k, [])
        byPrev.get(k).push(t.id)
      }
      showToast(
        tag ? `${targets.length}件にタグ「${tag.name}」を付けました` : `${targets.length}件のタグを外しました`,
        () => {
          for (const [prevTagId, prevIds] of byPrev) {
            dispatchWithSync({ type: 'SET_TASKS_TAG', ids: prevIds, tagId: prevTagId })
          }
        },
      )
    },
    setTasksAssignee: (ids, memberId, on) => {
      const cur = prevStateRef.current
      const assigned = new Set(
        (cur.taskAssignees ?? []).filter((a) => a.member_id === memberId).map((a) => a.task_id),
      )
      const targets = (ids ?? []).filter((id) => (on ? !assigned.has(id) : assigned.has(id)))
      if (targets.length === 0) return
      dispatchWithSync({ type: 'SET_TASKS_ASSIGNEE', ids: targets, memberId, on })
      const name = (cur.members ?? []).find((m) => m.id === memberId)?.name ?? '担当者'
      showToast(
        on ? `${targets.length}件に「${name}」を担当に付けました` : `${targets.length}件から「${name}」を外しました`,
        () => dispatchWithSync({ type: 'SET_TASKS_ASSIGNEE', ids: targets, memberId, on: !on }),
      )
    },
    importState: (s) => dispatchWithSync({ type: 'IMPORT', state: s }),
    resetAllData: () => dispatchWithSync({ type: 'RESET' }),
    reloadFromDb,
    addActivity: (taskId, body) => dispatchWithSync({ type: 'ADD_ACTIVITY', taskId, body }),
    updateActivity: (id, body) => dispatchWithSync({ type: 'UPDATE_ACTIVITY', id, body }),
    deleteActivity: (id) => dispatchWithSync({ type: 'DELETE_ACTIVITY', id }),
    convertActivityToTask: (activityId) =>
      dispatchWithSync({ type: 'CONVERT_ACTIVITY_TO_TASK', activityId }),
    addTimeEntry: (input) => dispatchWithSync({ type: 'ADD_TIME_ENTRY', input }),
    updateTimeEntry: (id, patch) => dispatchWithSync({ type: 'UPDATE_TIME_ENTRY', id, patch }),
    deleteTimeEntry: (id) => dispatchWithSync({ type: 'DELETE_TIME_ENTRY', id }),
    setWorkflowState: (id, workflowState) => dispatchWithSync({ type: 'SET_WORKFLOW_STATE', id, state: workflowState }),
    saveBaseline: (projectIds, entries) => dispatchWithSync({ type: 'SET_BASELINE', projectIds, entries }),
    clearBaseline: (projectIds) => dispatchWithSync({ type: 'SET_BASELINE', projectIds, entries: [], clear: true }),
    addTaskLink: (taskId, url, title) => dispatchWithSync({ type: 'ADD_TASK_LINK', taskId, url, title }),
    deleteTaskLink: (id) => dispatchWithSync({ type: 'DELETE_TASK_LINK', id }),
    applyScheduleShift: (plan) => {
      if (!plan?.length) return
      dispatchWithSync({ type: 'APPLY_SCHEDULE_SHIFT', plan })
      showToast(`後続タスク ${plan.length}件を後ろへずらしました`, () =>
        dispatchWithSync({
          type: 'APPLY_SCHEDULE_SHIFT',
          plan: plan.map((p) => ({ id: p.id, start: p.prevStart, end: p.prevEnd })),
        }),
      )
    },
    setEstimate: (id, minutes) =>
      dispatchWithSync({ type: 'UPDATE_TASK', id, patch: { estimate_minutes: coerceMinutes(minutes) } }),
    addChecklistItem: (taskId, title) => dispatchWithSync({ type: 'ADD_CHECKLIST_ITEM', taskId, title }),
    updateChecklistItem: (id, patch) => dispatchWithSync({ type: 'UPDATE_CHECKLIST_ITEM', id, patch }),
    toggleChecklistItem: (id) => dispatchWithSync({ type: 'TOGGLE_CHECKLIST_ITEM', id }),
    deleteChecklistItem: (id) => dispatchWithSync({ type: 'DELETE_CHECKLIST_ITEM', id }),
    addDependency: (predecessorId, successorId) =>
      dispatchWithSync({ type: 'ADD_DEPENDENCY', predecessorId, successorId }),
    removeDependency: (predecessorId, successorId) =>
      dispatchWithSync({ type: 'REMOVE_DEPENDENCY', predecessorId, successorId }),
    addSuccessorTask: (predecessor, title) =>
      dispatchWithSync({ type: 'ADD_SUCCESSOR_TASK', predecessorId: predecessor.id, title }),
    togglePriority: (task) => {
      dispatchWithSync({
        type: 'UPDATE_TASK',
        id: task.id,
        patch: { priority: task.priority === 'high' ? null : 'high' },
      })
    },
    copyTask: (task) => {
      const checklistItems = (prevStateRef.current.checklistItems ?? []).filter((i) => i.task_id === task.id)
      setClipboardTask({ task, checklistItems })
    },
    copyTasks: (tasks) => {
      const s = prevStateRef.current
      const list = []
      const seen = new Set()
      for (const task of tasks ?? []) {
        if (!task || seen.has(task.id)) continue
        seen.add(task.id)
        list.push(task)
      }
      if (!list.length) return 0
      const ids = new Set(list.map((t) => t.id))
      const items = list.map((task) => ({
        task: { ...task },
        checklistItems: (s.checklistItems ?? []).filter((i) => i.task_id === task.id).map((i) => ({ ...i })),
        assignees: (s.taskAssignees ?? []).filter((a) => a.task_id === task.id).map((a) => ({ ...a })),
      }))
      const dependencies = (s.dependencies ?? [])
        .filter((d) => ids.has(d.predecessor_id) && ids.has(d.successor_id))
        .map((d) => ({ predecessor_id: d.predecessor_id, successor_id: d.successor_id }))
      setClipboardTask({
        task: items[0].task,
        checklistItems: items[0].checklistItems,
        bundle: { items, dependencies },
      })
      showToast(items.length === 1 ? 'タスクをコピーしました' : `${items.length}件のタスクをコピーしました`)
      return items.length
    },
    pasteTask: (target = null) => {
      const clip = clipboardRef.current
      if (!clip) return []
      if (clip.bundle?.items?.length) return pasteBundle(clip, target)
      dispatchWithSync({ type: 'PASTE_TASK', source: clip, target })
      return []
    },
    pasteCopiedTasks: (anchor = null) => {
      const clip = clipboardRef.current
      if (!clip) return []
      if (clip.bundle?.items?.length) return pasteBundle(clip, anchor)
      dispatchWithSync({ type: 'PASTE_TASK', source: clip, target: anchor })
      showToast('タスクを貼り付けました')
      return []
    },
    deleteTask: (task) => {
      const checklistItems = (prevStateRef.current.checklistItems ?? []).filter((i) => i.task_id === task.id)
      const assignees = (prevStateRef.current.taskAssignees ?? []).filter((a) => a.task_id === task.id)
      const dependencies = (prevStateRef.current.dependencies ?? []).filter(
        (d) => d.predecessor_id === task.id || d.successor_id === task.id,
      )
      const timeEntries = (prevStateRef.current.timeEntries ?? []).filter((e) => e.task_id === task.id)
      const taskLinks = (prevStateRef.current.taskLinks ?? []).filter((l) => l.task_id === task.id)
      dispatchWithSync({ type: 'DELETE_TASK', id: task.id })
      showToast('タスクを削除しました', () =>
        dispatchWithSync({ type: 'RESTORE_TASK', task, checklistItems, dependencies, assignees, timeEntries, taskLinks }),
      )
    },
    deleteTasks: (tasks) => {
      const s = prevStateRef.current
      const idSet = new Set((tasks ?? []).map((t) => t?.id).filter(Boolean))
      const removed = s.tasks.filter((t) => idSet.has(t.id))
      if (!removed.length) return 0
      const ids = removed.map((t) => t.id)
      const removedSet = new Set(ids)
      const checklistItems = (s.checklistItems ?? []).filter((i) => removedSet.has(i.task_id))
      const assignees = (s.taskAssignees ?? []).filter((a) => removedSet.has(a.task_id))
      const dependencies = (s.dependencies ?? []).filter(
        (d) => removedSet.has(d.predecessor_id) || removedSet.has(d.successor_id),
      )
      const timeEntries = (s.timeEntries ?? []).filter((e) => removedSet.has(e.task_id))
      const taskLinks = (s.taskLinks ?? []).filter((l) => removedSet.has(l.task_id))
      const reparented = s.tasks
        .filter((t) => !removedSet.has(t.id) && t.parent_id && removedSet.has(t.parent_id))
        .map((t) => ({ id: t.id, parent_id: t.parent_id }))
      dispatchWithSync({ type: 'DELETE_TASKS', ids })
      const n = removed.length
      showToast(n === 1 ? 'タスクを削除しました' : `${n}件のタスクを削除しました`, () =>
        dispatchWithSync({
          type: 'RESTORE_TASKS',
          tasks: removed,
          checklistItems,
          dependencies,
          assignees,
          reparented,
          timeEntries,
          taskLinks,
        }),
      )
      return n
    },
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (gate === 'check') return null

  if (gate === 'setup') {
    return (
      <DbSetupScreen
        defaultPath={defaultDbPath}
        busy={setupBusy}
        error={setupError}
        onUseDefault={handleSetupDefault}
        onPickFile={handleSetupPick}
      />
    )
  }

  if (!ready) return null

  if (loadError) {
    const inBrowser = typeof window !== 'undefined' && !window.__TAURI_INTERNALS__
    return (
      <div style={{ padding: 32, maxWidth: 520, margin: '10vh auto', fontFamily: 'sans-serif' }}>
        <h2 style={{ marginTop: 0 }}>データの読み込みに失敗しました</h2>
        <p style={{ color: '#666', lineHeight: 1.6 }}>{loadError}</p>
        {inBrowser && (
          <p style={{ color: '#666', lineHeight: 1.6 }}>
            このアプリは Tauri デスクトップ版です。ターミナルで <code>npm run tauri dev</code> を実行し、
            表示されるアプリウィンドウから開いてください（ブラウザの localhost タブでは動作しません）。
          </p>
        )}
        <div className="db-setup-actions">
          <button type="button" className="btn btn-primary" onClick={startLoad}>
            再試行
          </button>
          {isTauri() && (
            <button type="button" className="btn" onClick={handlePickOnError}>
              別のファイルを開く
            </button>
          )}
        </div>
      </div>
    )
  }

  const value = { state, actions, toast, dismissToast, clipboardTask }
  return <StoreContext.Provider value={value}>{children}</StoreContext.Provider>
}

export function useStore() {
  const ctx = useContext(StoreContext)
  if (!ctx) throw new Error('useStore must be used within StoreProvider')
  return ctx
}

export function useCategoryMap() {
  const { state } = useStore()
  return useMemo(() => {
    const m = new Map()
    for (const c of state.categories) m.set(c.id, c)
    return m
  }, [state.categories])
}

export function useProjectMap() {
  const { state } = useStore()
  return useMemo(() => {
    const m = new Map()
    for (const p of state.projects) m.set(p.id, p)
    return m
  }, [state.projects])
}

export function useTagMap() {
  const { state } = useStore()
  return useMemo(() => {
    const m = new Map()
    for (const t of state.tags ?? []) m.set(t.id, t)
    return m
  }, [state.tags])
}

/** Projects that should appear in console / WBS / filters (not hidden). */
export function useVisibleProjects() {
  const { state } = useStore()
  return useMemo(
    () => [...state.projects].filter((p) => !p.hidden).sort((a, b) => a.sort_order - b.sort_order),
    [state.projects],
  )
}

/** Set of project ids marked hidden in settings. */
export function useHiddenProjectIds() {
  const { state } = useStore()
  return useMemo(
    () => new Set(state.projects.filter((p) => p.hidden).map((p) => p.id)),
    [state.projects],
  )
}

export { todayStr }
