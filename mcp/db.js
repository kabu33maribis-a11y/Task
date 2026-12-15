// Read-only access to the タスク管理 SQLite database.
//
// The app (Tauri, sqlx) owns the file and keeps it in WAL mode. This module
// opens a short-lived read-only connection per tool call so that it never
// holds locks and always sees the latest committed data.

import { DatabaseSync } from 'node:sqlite'
import fs from 'node:fs'
import path from 'node:path'

const APP_ID = 'jp.local.task-manager'

function appConfigDir() {
  const appData = process.env.APPDATA
  return appData ? path.join(appData, APP_ID) : null
}

/** Same rule as normalize_custom_db_path in src-tauri/src/db.rs. */
function normalizeDbPath(p) {
  if (fs.existsSync(p) && fs.statSync(p).isDirectory()) return path.join(p, 'tasks.db')
  if (!path.extname(p)) return path.join(p, 'tasks.db')
  return p
}

/**
 * Resolve the DB the app is actually using:
 * 1. TASKS_DB_PATH env  2. dbPath in the app's config.json  3. app default
 */
export function resolveDbPath() {
  const fromEnv = process.env.TASKS_DB_PATH?.trim()
  if (fromEnv) return { path: normalizeDbPath(fromEnv), source: 'TASKS_DB_PATH' }

  const dir = appConfigDir()
  if (dir) {
    try {
      const config = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'))
      const custom = typeof config.dbPath === 'string' ? config.dbPath.trim() : ''
      if (custom) return { path: normalizeDbPath(custom), source: 'app config.json' }
    } catch {
      // no config.json / unreadable → fall through to the default
    }
    return { path: path.join(dir, 'tasks.db'), source: 'app default' }
  }
  throw new Error('DB の場所を特定できません。TASKS_DB_PATH を設定してください。')
}

/** Open read-only, run fn(db), always close. */
export function withDb(fn) {
  const { path: dbPath } = resolveDbPath()
  if (!fs.existsSync(dbPath)) {
    throw new Error(`DB ファイルが見つかりません: ${dbPath}`)
  }
  let db
  try {
    db = new DatabaseSync(dbPath, { readOnly: true })
  } catch (e) {
    throw new Error(`DB を開けません: ${dbPath} (${e.message})`)
  }
  try {
    return fn(db)
  } finally {
    db.close()
  }
}

// node:sqlite returns null-prototype rows; convert to plain objects.
const plain = (rows) => rows.map((r) => ({ ...r }))

function tableExists(db, name) {
  return !!db.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name)
}

function all(db, table, orderBy = '') {
  if (!tableExists(db, table)) return []
  return plain(db.prepare(`SELECT * FROM "${table}" ${orderBy}`).all())
}

/** Load everything the tools need in one pass (the dataset is small). */
export function loadSnapshot() {
  return withDb((db) => ({
    tasks: all(db, 'tasks'),
    projects: all(db, 'projects', 'ORDER BY sort_order'),
    categories: all(db, 'categories', 'ORDER BY sort_order'),
    tags: all(db, 'tags', 'ORDER BY sort_order'),
    members: all(db, 'members', 'ORDER BY sort_order'),
    assignees: all(db, 'task_assignees'),
    checklist: all(db, 'checklist_items', 'ORDER BY sort_order'),
    activities: all(db, 'activities', 'ORDER BY created_at'),
    dependencies: all(db, 'task_dependencies'),
    timeEntries: all(db, 'time_entries', 'ORDER BY work_date'),
    links: all(db, 'task_links', 'ORDER BY sort_order'),
  }))
}
