// データアクセス層の入口。アプリはここ経由でのみ共有データを読み書きする。
// バックエンド（SQLite / サーバー API など）を差し替えるときは、Repository を実装して
// getRepository() が返すものを切り替える。詳細: docs/features/data_access_layer_specification.md

import { getDb } from '../db.js'
import { createSqliteRepository } from './sqliteRepository.js'

export { diffState, replaceAllChangeSet, upsertChangeSet, isEmptyChangeSet } from './changeset.js'
export { ENTITIES, ENTITY_BY_KEY } from './entities.js'

/**
 * @typedef {Object} Repository
 * @property {string} kind  実装の種類（'sqlite' など）
 * @property {() => Promise<Record<string, any[]>>} loadAll
 *   全エンティティを生の行で返す（キーは ENTITIES の key）。正規化は呼び出し側で行う。
 * @property {(cs: import('./changeset.js').ChangeSet) => Promise<void>} applyChanges
 *   ChangeSet を保存先に反映する。reset → deletes → upserts の順に適用する。
 */

let _repo = null

/** @returns {Repository} */
export function getRepository() {
  if (!_repo) _repo = createSqliteRepository(getDb)
  return _repo
}
