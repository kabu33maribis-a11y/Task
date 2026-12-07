// Repository の SQLite 実装（Tauri の app_db_select / app_db_execute 経由）。

import { ENTITIES, ENTITY_BY_KEY } from './entities.js'

function upsertSql({ table, columns }) {
  return `INSERT OR REPLACE INTO ${table} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`
}

/**
 * @param {() => Promise<{ select: Function, execute: Function }>} getDb
 * @returns {import('./index.js').Repository}
 */
export function createSqliteRepository(getDb) {
  const sqlByKey = Object.fromEntries(ENTITIES.map((e) => [e.key, upsertSql(e)]))

  return {
    kind: 'sqlite',

    async loadAll() {
      const db = await getDb()
      const rows = await Promise.all(ENTITIES.map((e) => db.select(`SELECT * FROM ${e.table}`)))
      return Object.fromEntries(ENTITIES.map((e, i) => [e.key, rows[i] ?? []]))
    },

    async applyChanges(cs) {
      const db = await getDb()
      if (cs.reset) {
        for (const e of ENTITIES) await db.execute(`DELETE FROM ${e.table}`)
      }
      for (const [key, ids] of Object.entries(cs.deletes ?? {})) {
        const { table } = ENTITY_BY_KEY[key]
        for (const id of ids) await db.execute(`DELETE FROM ${table} WHERE id = ?`, [id])
      }
      for (const [key, items] of Object.entries(cs.upserts ?? {})) {
        const entity = ENTITY_BY_KEY[key]
        const sql = sqlByKey[key]
        for (const item of items) await db.execute(sql, entity.toRow(item))
      }
    },
  }
}
