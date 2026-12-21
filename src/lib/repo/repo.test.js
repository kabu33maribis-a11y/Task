// データアクセス層のテスト。実行: npm test
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { diffState, replaceAllChangeSet, upsertChangeSet, isEmptyChangeSet } from './changeset.js'
import { ENTITIES } from './entities.js'
import { createSqliteRepository } from './sqliteRepository.js'

// sqliteRepository が発行する SQL だけを解釈する、メモリ上の偽 DB
function fakeDb() {
  const tables = Object.fromEntries(ENTITIES.map((e) => [e.table, new Map()]))
  const log = []
  return {
    tables,
    log,
    async select(sql) {
      const m = sql.match(/^SELECT \* FROM (\w+)$/)
      return [...tables[m[1]].values()]
    },
    async execute(sql, values = []) {
      log.push(sql)
      let m
      if ((m = sql.match(/^INSERT OR REPLACE INTO (\w+) \(([^)]+)\) VALUES/))) {
        const cols = m[2].split(',')
        const row = Object.fromEntries(cols.map((c, i) => [c, values[i]]))
        tables[m[1]].set(row.id, row)
      } else if ((m = sql.match(/^DELETE FROM (\w+) WHERE id = \?$/))) {
        tables[m[1]].delete(values[0])
      } else if ((m = sql.match(/^DELETE FROM (\w+)$/))) {
        tables[m[1]].clear()
      } else {
        throw new Error('unexpected SQL: ' + sql)
      }
    },
  }
}

const task = (id, extra = {}) => ({
  id, title: id, status: 'TODO', sort_order: 0, created_at: 'c', updated_at: 'u',
  reminder_lead_minutes: 30, ...extra,
})

const baseState = () => ({
  tasks: [task('t1'), task('t2', { parent_id: 't1' })],
  categories: [{ id: 'c1', name: '開発', sort_order: 0, created_at: 'c', updated_at: 'u', color: null }],
  projects: [], activities: [{ id: 'a1', task_id: 't2', body: 'memo', created_at: 'c' }],
  checklistItems: [], dependencies: [{ id: 'd1', predecessor_id: 't1', successor_id: 't2', created_at: 'c' }],
  tags: [], members: [], projectMembers: [], taskAssignees: [], taskTemplates: [],
  timeEntries: [{ id: 'te1', task_id: 't2', work_date: '2026-01-01', minutes: 30, created_at: 'c' }],
})

/** DB の中身が state のシリアライズ結果と一致するか */
function assertDbMatchesState(db, state) {
  for (const e of ENTITIES) {
    const expected = new Map(
      (state[e.key] ?? []).map((item) => {
        const row = e.toRow(item)
        return [item.id, Object.fromEntries(e.columns.map((c, i) => [c, row[i]]))]
      }),
    )
    assert.deepEqual(new Map(db.tables[e.table]), expected, `table ${e.table}`)
  }
}

async function seeded(state) {
  const db = fakeDb()
  const repo = createSqliteRepository(async () => db)
  await repo.applyChanges(replaceAllChangeSet(state))
  db.log.length = 0
  return { db, repo }
}

test('参照が同じ state は変更なし', () => {
  const s = baseState()
  assert.ok(isEmptyChangeSet(diffState(s, s)))
  assert.ok(isEmptyChangeSet(diffState(s, { ...s })))
})

test('参照が変わっても保存列が同じなら書き込まない', () => {
  const s = baseState()
  const next = { ...s, tasks: s.tasks.map((t) => ({ ...t, _uiOnly: true })) }
  assert.ok(isEmptyChangeSet(diffState(s, next)))
})

test('追加・更新・削除を検出して DB に反映する', async () => {
  const prev = baseState()
  const { db, repo } = await seeded(prev)
  const next = {
    ...prev,
    tasks: [{ ...prev.tasks[0], title: '変更' }, task('t3')], // t1 更新, t2 削除, t3 追加
    activities: [], // t2 のメモも削除
    dependencies: [],
  }
  const cs = diffState(prev, next)
  assert.deepEqual(cs.upserts.tasks.map((t) => t.id), ['t1', 't3'])
  assert.deepEqual(cs.deletes.tasks, ['t2'])
  assert.deepEqual(cs.deletes.activities, ['a1'])
  assert.deepEqual(cs.deletes.dependencies, ['d1'])
  assert.equal(cs.upserts.categories, undefined)
  await repo.applyChanges(cs)
  assertDbMatchesState(db, next)
  assert.equal(db.log.length, 5) // delete×3 + upsert×2
})

test('replaceAll は既存データを消して丸ごと置き換える', async () => {
  const { db, repo } = await seeded(baseState())
  const imported = { ...baseState(), tasks: [task('x1')], activities: [], dependencies: [] }
  await repo.applyChanges(replaceAllChangeSet(imported))
  assertDbMatchesState(db, imported)
})

test('loadAll はエンティティキーごとに行を返す', async () => {
  const { repo } = await seeded(baseState())
  const all = await repo.loadAll()
  assert.deepEqual(Object.keys(all).sort(), ENTITIES.map((e) => e.key).sort())
  assert.equal(all.tasks.length, 2)
  assert.equal(all.taskAssignees.length, 0)
})

test('型変換: 真偽値は 0/1、テンプレートの配列は JSON', async () => {
  const s = {
    ...baseState(),
    projects: [{ id: 'p1', name: 'P', hidden: true, sort_order: 0, created_at: 'c', updated_at: 'u' }],
    checklistItems: [{ id: 'cl1', task_id: 't1', title: 'x', done: true, sort_order: 0, created_at: 'c' }],
    taskTemplates: [{ id: 'tp1', name: 'n', title: 't', subtasks: ['a'], checklist: [], created_at: 'c' }],
  }
  const { db } = await seeded(s)
  assert.equal(db.tables.projects.get('p1').hidden, 1)
  assert.equal(db.tables.checklist_items.get('cl1').done, 1)
  assert.equal(db.tables.task_templates.get('tp1').subtasks, '["a"]')
})

test('定期タスクのルール: 曜日は "1,3,5"、active は 0/1 で保存', async () => {
  const s = {
    ...baseState(),
    recurringRules: [
      { id: 'rr1', title: '定例', weekdays: [1, 3, 5], start_time: '10:00', end_time: '11:00', active: false, created_at: 'c' },
      { id: 'rr2', title: '朝会', weekdays: [1], kind: 'event', active: true, created_at: 'c' },
    ],
  }
  const { db } = await seeded(s)
  const row = db.tables.recurring_rules.get('rr1')
  assert.equal(row.weekdays, '1,3,5')
  assert.equal(row.active, 0)
  assert.equal(row.start_time, '10:00')
  assert.equal(row.generated_until, null)
  // 種類が無ければタスク
  assert.equal(row.kind, 'task')
  assert.equal(db.tables.recurring_rules.get('rr2').kind, 'event')
})

test('お休み: part は full/am/pm、それ以外は full、名前が無ければ null で保存', async () => {
  const s = {
    ...baseState(),
    daysOff: [
      { id: 'do1', date: '2026-12-21', part: 'am', name: '通院', created_at: 'c', updated_at: 'u' },
      { id: 'do2', date: '2026-12-22', part: 'x', created_at: 'c' },
    ],
  }
  const { db } = await seeded(s)
  assert.deepEqual(db.tables.days_off.get('do1'), {
    id: 'do1', date: '2026-12-21', part: 'am', name: '通院', created_at: 'c', updated_at: 'u',
  })
  const row = db.tables.days_off.get('do2')
  assert.equal(row.part, 'full')
  assert.equal(row.name, null)
  assert.equal(row.updated_at, null)
})

test('upsertChangeSet は空配列なら空の ChangeSet', () => {
  assert.ok(isEmptyChangeSet(upsertChangeSet('tasks', [])))
})
