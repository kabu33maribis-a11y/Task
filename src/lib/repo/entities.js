// 永続化するエンティティの定義（state のキー ↔ テーブル ↔ 列 ↔ 行への変換）。
// どのバックエンド（SQLite / サーバー API など）でも共通で使う。
// 列を追加するときは、ここ・マイグレーション・StoreContext の normalize* を揃えて更新する。

import { coerceLeadMinutes } from '../notifications.js'

const nn = (v) => v ?? null
const bool01 = (v) => (v ? 1 : 0)

/**
 * @typedef {Object} EntityDef
 * @property {string} key      state 上のキー（例: 'tasks'）
 * @property {string} table    保存先テーブル名
 * @property {string[]} columns 保存する列（順序は toRow と一致）
 * @property {(item: any) => any[]} toRow  state の1件 → 列値の配列
 */

/** @type {EntityDef[]} */
export const ENTITIES = [
  {
    key: 'tasks',
    table: 'tasks',
    columns: [
      'id', 'title', 'status', 'scheduled_date', 'completed_at', 'category_id', 'project_id',
      'parent_id', 'start_date', 'end_date', 'console_end_date', 'priority', 'sort_order', 'recurrence',
      'created_at', 'updated_at', 'tag_id', 'start_time', 'end_time', 'due_at', 'reminder_enabled',
      'reminder_lead_minutes', 'reminder_sent_at', 'start_reminder_sent_at',
      'waiting_since', 'waiting_for', 'follow_up_date', 'today_pick_date', 'today_pick_order',
      'estimate_minutes', 'workflow_state', 'baseline_start', 'baseline_end', 'is_milestone', 'task_no',
    ],
    toRow: (t) => [
      t.id, t.title, t.status, nn(t.scheduled_date), nn(t.completed_at), nn(t.category_id),
      nn(t.project_id), nn(t.parent_id), nn(t.start_date), nn(t.end_date), nn(t.console_end_date),
      nn(t.priority), nn(t.sort_order), nn(t.recurrence), nn(t.created_at), nn(t.updated_at),
      nn(t.tag_id), nn(t.start_time), nn(t.end_time), nn(t.due_at), bool01(t.reminder_enabled),
      coerceLeadMinutes(t.reminder_lead_minutes), nn(t.reminder_sent_at), nn(t.start_reminder_sent_at),
      nn(t.waiting_since), nn(t.waiting_for), nn(t.follow_up_date), nn(t.today_pick_date), nn(t.today_pick_order),
      nn(t.estimate_minutes), nn(t.workflow_state), nn(t.baseline_start), nn(t.baseline_end), bool01(t.is_milestone), nn(t.task_no),
    ],
  },
  {
    key: 'categories',
    table: 'categories',
    columns: ['id', 'name', 'sort_order', 'created_at', 'updated_at', 'color'],
    toRow: (c) => [c.id, c.name, nn(c.sort_order), nn(c.created_at), nn(c.updated_at), nn(c.color)],
  },
  {
    key: 'projects',
    table: 'projects',
    columns: ['id', 'name', 'color', 'sort_order', 'created_at', 'updated_at', 'hidden', 'baseline_at', 'key'],
    toRow: (p) => [
      p.id, p.name, nn(p.color), nn(p.sort_order), nn(p.created_at), nn(p.updated_at), bool01(p.hidden), nn(p.baseline_at),
      nn(p.key),
    ],
  },
  {
    key: 'activities',
    table: 'activities',
    columns: ['id', 'task_id', 'body', 'created_at', 'updated_at'],
    toRow: (a) => [a.id, a.task_id, a.body, nn(a.created_at), nn(a.updated_at)],
  },
  {
    key: 'checklistItems',
    table: 'checklist_items',
    columns: ['id', 'task_id', 'title', 'done', 'sort_order', 'created_at', 'updated_at'],
    toRow: (i) => [i.id, i.task_id, i.title, bool01(i.done), nn(i.sort_order), nn(i.created_at), nn(i.updated_at)],
  },
  {
    key: 'dependencies',
    table: 'task_dependencies',
    columns: ['id', 'predecessor_id', 'successor_id', 'created_at'],
    toRow: (d) => [d.id, d.predecessor_id, d.successor_id, nn(d.created_at)],
  },
  {
    key: 'tags',
    table: 'tags',
    columns: ['id', 'name', 'color', 'sort_order', 'created_at', 'updated_at'],
    toRow: (g) => [g.id, g.name, nn(g.color), nn(g.sort_order), nn(g.created_at), nn(g.updated_at)],
  },
  {
    key: 'members',
    table: 'members',
    columns: ['id', 'name', 'color', 'sort_order', 'created_at', 'updated_at'],
    toRow: (m) => [m.id, m.name, nn(m.color), m.sort_order ?? 0, m.created_at, m.updated_at ?? m.created_at],
  },
  {
    key: 'projectMembers',
    table: 'project_members',
    columns: ['id', 'project_id', 'member_id', 'sort_order', 'created_at'],
    toRow: (pm) => [pm.id, pm.project_id, pm.member_id, pm.sort_order ?? 0, pm.created_at],
  },
  {
    key: 'taskAssignees',
    table: 'task_assignees',
    columns: ['id', 'task_id', 'member_id', 'created_at'],
    toRow: (a) => [a.id, a.task_id, a.member_id, a.created_at],
  },
  {
    key: 'taskTemplates',
    table: 'task_templates',
    columns: [
      'id', 'name', 'title', 'category_id', 'project_id', 'priority', 'day_of_month',
      'subtasks', 'checklist', 'sort_order', 'created_at', 'updated_at',
    ],
    toRow: (t) => [
      t.id, t.name, t.title, nn(t.category_id), nn(t.project_id), nn(t.priority), nn(t.day_of_month),
      JSON.stringify(t.subtasks ?? []), JSON.stringify(t.checklist ?? []),
      t.sort_order ?? 0, t.created_at, nn(t.updated_at),
    ],
  },
  {
    key: 'taskLinks',
    table: 'task_links',
    columns: ['id', 'task_id', 'url', 'title', 'sort_order', 'created_at'],
    toRow: (l) => [l.id, l.task_id, l.url, nn(l.title), l.sort_order ?? 0, l.created_at],
  },
  {
    key: 'recurringRules',
    table: 'recurring_rules',
    columns: [
      'id', 'title', 'weekdays', 'start_time', 'end_time', 'project_id', 'category_id', 'tag_id', 'priority',
      'start_date', 'end_date', 'active', 'generated_until', 'sort_order', 'created_at', 'updated_at', 'kind',
    ],
    toRow: (r) => [
      r.id, r.title, (r.weekdays ?? []).join(','), nn(r.start_time), nn(r.end_time), nn(r.project_id),
      nn(r.category_id), nn(r.tag_id), nn(r.priority), nn(r.start_date), nn(r.end_date), bool01(r.active),
      nn(r.generated_until), r.sort_order ?? 0, r.created_at, nn(r.updated_at), r.kind === 'event' ? 'event' : 'task',
    ],
  },
  {
    key: 'daysOff',
    table: 'days_off',
    columns: ['id', 'date', 'part', 'name', 'created_at', 'updated_at'],
    toRow: (d) => [d.id, d.date, d.part === 'am' || d.part === 'pm' ? d.part : 'full', nn(d.name), nn(d.created_at), nn(d.updated_at)],
  },
  {
    key: 'timeEntries',
    table: 'time_entries',
    columns: ['id', 'task_id', 'work_date', 'minutes', 'started_at', 'ended_at', 'note', 'created_at', 'updated_at'],
    toRow: (e) => [
      e.id, e.task_id, e.work_date, e.minutes, nn(e.started_at), nn(e.ended_at), nn(e.note),
      e.created_at, nn(e.updated_at),
    ],
  },
]

export const ENTITY_BY_KEY = Object.fromEntries(ENTITIES.map((e) => [e.key, e]))
