// state の変更前後を比べて「何を保存/削除するか」（ChangeSet）を作る。
// バックエンドに依存しない純粋関数。アクションごとの手書き同期処理の代わりに使う。

import { ENTITIES } from './entities.js'

/**
 * @typedef {Object} ChangeSet
 * @property {boolean} reset  true のとき、保存先の全データを消してから upserts を書き込む（IMPORT / RESET 用）
 * @property {Record<string, any[]>} upserts   エンティティキー → 追加・更新する state の要素
 * @property {Record<string, string[]>} deletes エンティティキー → 削除する id
 */

function sameRow(a, b) {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

/**
 * 変更前後の state から ChangeSet を作る。
 * reducer は不変更新なので、参照が同じ要素は変更なしとみなす。
 * 参照が違っても保存列の値が同じなら書き込まない（無駄な書き込み・将来の衝突を避ける）。
 * @returns {ChangeSet}
 */
export function diffState(prevState, nextState) {
  const upserts = {}
  const deletes = {}
  for (const { key, toRow } of ENTITIES) {
    const prevArr = prevState?.[key] ?? []
    const nextArr = nextState?.[key] ?? []
    if (prevArr === nextArr) continue

    const prevById = new Map()
    for (const item of prevArr) prevById.set(item.id, item)

    const ups = []
    const seen = new Set()
    for (const item of nextArr) {
      seen.add(item.id)
      const prev = prevById.get(item.id)
      if (prev === item) continue
      if (prev && sameRow(toRow(prev), toRow(item))) continue
      ups.push(item)
    }
    const dels = []
    for (const id of prevById.keys()) if (!seen.has(id)) dels.push(id)

    if (ups.length) upserts[key] = ups
    if (dels.length) deletes[key] = dels
  }
  return { reset: false, upserts, deletes }
}

/** 保存先を state の内容で丸ごと置き換える ChangeSet（IMPORT / RESET 用）。 */
export function replaceAllChangeSet(state) {
  const upserts = {}
  for (const { key } of ENTITIES) {
    const arr = state?.[key] ?? []
    if (arr.length) upserts[key] = arr
  }
  return { reset: true, upserts, deletes: {} }
}

/** 特定エンティティの要素だけを書き込む ChangeSet。 */
export function upsertChangeSet(key, items) {
  return { reset: false, upserts: items.length ? { [key]: items } : {}, deletes: {} }
}

export function isEmptyChangeSet(cs) {
  return !cs.reset && Object.keys(cs.upserts).length === 0 && Object.keys(cs.deletes).length === 0
}
