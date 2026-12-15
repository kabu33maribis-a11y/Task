// タスク横断検索（Ctrl+K パレット用）。純関数のみ。
// 正規化: NFKC（全角英数→半角）+ 小文字化 + カタカナ→ひらがな + 空白の畳み込み。

import { buildTaskIndex } from './wbs.js'
import { parseTaskKey, taskKey } from './taskKeys.js'

const KATA_START = 0x30a1
const KATA_END = 0x30f6

function kataToHira(str) {
  let out = ''
  for (const ch of str) {
    const c = ch.codePointAt(0)
    out += c >= KATA_START && c <= KATA_END ? String.fromCodePoint(c - 0x60) : ch
  }
  return out
}

function normalizeChars(str) {
  return kataToHira(String(str).normalize('NFKC').toLowerCase())
}

/** 検索用の正規化（カナ/かな・全角/半角・大文字/小文字を同一視）。 */
export function normalizeForSearch(str) {
  if (str == null) return ''
  return normalizeChars(str).replace(/\s+/g, ' ').trim()
}

/** クエリを AND 検索用のトークンに分ける。 */
export function tokenize(query) {
  return normalizeForSearch(query).split(' ').filter(Boolean)
}

// タイトル内で「語の頭」とみなす直前文字（空白・記号・括弧類）
const WORD_BOUNDARY = /[\s\-_/.,:;!?()[\]{}「」『』【】（）・、。]/

function titleTokenScore(title, token) {
  if (title === token) return 120
  if (title.startsWith(token)) return 100
  let idx = title.indexOf(token)
  if (idx < 0) return 0
  while (idx >= 0) {
    if (WORD_BOUNDARY.test(title[idx - 1] ?? ' ')) return 60
    idx = title.indexOf(token, idx + 1)
  }
  return 40
}

function otherTokenScore(fields, token) {
  let best = 0
  for (const f of fields) {
    if (!f) continue
    if (f.startsWith(token)) best = Math.max(best, 20)
    else if (f.includes(token)) best = Math.max(best, 15)
  }
  return best
}

const DONE_PENALTY = 20

/**
 * タスクを複数トークンの AND で検索する。
 * 対象: タイトル / プロジェクト名 / タグ名 / WBS 番号 / 待ち相手 / タスク番号（#12・WEB-12）。
 * クエリ全体がタスク番号ならそのタスクだけを返す。
 * 並び: スコア（タイトル前方一致 > 語頭・部分一致 > 他フィールド）→ 未完了優先 → 更新が新しい順。
 * @param {{ tasks: object[], projects?: object[], tags?: object[] }} state
 * @param {string} query
 * @param {{ hiddenIds?: Set<string>, limit?: number, index?: Map }} [opts]
 *   index: buildTaskIndex の結果を使い回す場合に渡す
 * @returns {{ task: object, project: object|null, wbsNo: string, score: number }[]}
 */
export function searchTasks(state, query, { hiddenIds, limit = 50, index } = {}) {
  const tokens = tokenize(query)
  if (tokens.length === 0) return []
  const tasks = state?.tasks ?? []
  const projects = state?.projects ?? []
  const idx = index ?? buildTaskIndex(tasks, projects)
  const projectById = new Map(projects.map((p) => [p.id, p]))
  const tagById = new Map((state?.tags ?? []).map((t) => [t.id, t]))

  const byKey = parseTaskKey(query)
  if (byKey) {
    const hit = tasks.find((t) => {
      if (t.task_no !== byKey.no) return false
      if (t.project_id && hiddenIds?.has(t.project_id)) return false
      if (!byKey.key) return true
      return (projectById.get(t.project_id)?.key ?? '').toUpperCase() === byKey.key
    })
    if (hit) {
      const meta = idx.get(hit.id)
      const project = projectById.get(hit.project_id) ?? null
      return [{ task: hit, project, wbsNo: meta?.wbsNo ?? '', score: 1000 }]
    }
  }

  const results = []
  for (const task of tasks) {
    if (task.project_id && hiddenIds?.has(task.project_id)) continue
    const meta = idx.get(task.id)
    const project =
      (meta?.project?.id != null ? meta.project : null) ?? projectById.get(task.project_id) ?? null
    const wbsNo = meta?.wbsNo ?? ''
    const title = normalizeForSearch(task.title)
    const others = [
      project ? normalizeForSearch(project.name) : '',
      task.tag_id ? normalizeForSearch(tagById.get(task.tag_id)?.name) : '',
      wbsNo,
      normalizeForSearch(task.waiting_for),
      normalizeForSearch(taskKey(task, project)),
    ]
    let score = 0
    let ok = true
    for (const token of tokens) {
      const s = Math.max(titleTokenScore(title, token), otherTokenScore(others, token))
      if (s === 0) {
        ok = false
        break
      }
      score += s
    }
    if (!ok) continue
    if (task.status === 'DONE') score -= DONE_PENALTY
    results.push({ task, project, wbsNo, score })
  }

  results.sort(compareResults)
  return results.slice(0, limit)
}

function compareResults(a, b) {
  if (b.score !== a.score) return b.score - a.score
  const ad = a.task.status === 'DONE' ? 1 : 0
  const bd = b.task.status === 'DONE' ? 1 : 0
  if (ad !== bd) return ad - bd
  return String(b.task.updated_at ?? '').localeCompare(String(a.task.updated_at ?? ''))
}

/**
 * 元の文字列のうちクエリトークンに一致する範囲を返す（ハイライト用）。
 * 1 文字ずつ正規化して元の位置に対応づける。重なりは結合。
 * @returns {[number, number][]} [start, end) の配列（元文字列の UTF-16 位置）
 */
export function matchRanges(text, query) {
  const tokens = tokenize(query)
  if (!text || tokens.length === 0) return []
  const src = String(text)
  let norm = ''
  const starts = [] // norm の各位置 → 元の開始位置
  const ends = [] // norm の各位置 → 元の終了位置
  let i = 0
  for (const ch of src) {
    const n = normalizeChars(ch)
    for (let k = 0; k < n.length; k++) {
      starts.push(i)
      ends.push(i + ch.length)
    }
    norm += n
    i += ch.length
  }
  const ranges = []
  for (const token of tokens) {
    let idx = norm.indexOf(token)
    while (idx >= 0) {
      ranges.push([starts[idx], ends[idx + token.length - 1]])
      idx = norm.indexOf(token, idx + token.length)
    }
  }
  ranges.sort((a, b) => a[0] - b[0])
  const merged = []
  for (const r of ranges) {
    const last = merged[merged.length - 1]
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1])
    else merged.push([...r])
  }
  return merged
}
