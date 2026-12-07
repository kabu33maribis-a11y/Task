// 追加しようとしているタイトルと似た未完了タスクを探す（重複登録の警告用）。
// 毎回の追加で即時に動かすため AI は使わず、文字 2-gram の Dice 係数で判定する。

/** 比較用に正規化: 全角半角統一・小文字化・空白と記号を除去 */
export function normalizeTitle(s) {
  return String(s ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s\p{P}\p{S}]+/gu, '')
}

function bigrams(s) {
  if (s.length < 2) return s ? [s] : []
  const out = []
  for (let i = 0; i < s.length - 1; i++) out.push(s.slice(i, i + 2))
  return out
}

/** 0〜1 の類似度。片方がもう片方を含む場合は高めに出す */
export function titleSimilarity(a, b) {
  const x = normalizeTitle(a)
  const y = normalizeTitle(b)
  if (!x || !y) return 0
  if (x === y) return 1
  const bx = bigrams(x)
  const by = bigrams(y)
  const counts = new Map()
  for (const g of by) counts.set(g, (counts.get(g) ?? 0) + 1)
  let hit = 0
  for (const g of bx) {
    const n = counts.get(g)
    if (n) {
      hit++
      counts.set(g, n - 1)
    }
  }
  const dice = (2 * hit) / (bx.length + by.length)
  // 「請求書発行」と「12月分の請求書発行」のような包含は、短い側が 3 文字以上なら強めに扱う
  const [short, long] = x.length <= y.length ? [x, y] : [y, x]
  const contained = short.length >= 3 && long.includes(short) ? 0.4 + 0.5 * (short.length / long.length) : 0
  return Math.max(dice, contained)
}

/**
 * 似た未完了タスクを類似度の高い順に返す。
 * @param {string} title
 * @param {Array<{ id: string, title: string, status: string }>} tasks
 * @param {{ threshold?: number, limit?: number, excludeIds?: Iterable<string> }} [opts]
 * @returns {Array<{ task: object, score: number }>}
 */
export function findSimilarTasks(title, tasks, { threshold = 0.6, limit = 3, excludeIds = [] } = {}) {
  if (normalizeTitle(title).length < 2) return []
  const skip = new Set(excludeIds)
  return (tasks ?? [])
    .filter((t) => t.status !== 'DONE' && !skip.has(t.id))
    .map((task) => ({ task, score: titleSimilarity(title, task.title) }))
    .filter((r) => r.score >= threshold)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}
