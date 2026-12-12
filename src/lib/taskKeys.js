// タスク番号（#123 / WEB-123）とリンクの純関数。React・DB に依存しない。
// 番号は全タスク通しの連番（プロジェクトを移っても変わらない）。プロジェクトにキーがあれば「キー-番号」で表示する。
// 仕様: docs/features/task_key_links_specification.md

/** プロジェクトキーとして使える形（英大文字・数字、先頭は英字、最大 8 文字）。不正なら null。 */
export function normalizeProjectKey(input) {
  const s = String(input ?? '')
    .normalize('NFKC')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8)
  return /^[A-Z][A-Z0-9]*$/.test(s) ? s : null
}

/** 表示用のタスク番号。番号がなければ空文字。 */
export function taskKey(task, project) {
  const n = task?.task_no
  if (!Number.isInteger(n) || n <= 0) return ''
  const key = project?.key ? normalizeProjectKey(project.key) : null
  return key ? `${key}-${n}` : `#${n}`
}

/**
 * 番号のないタスクに通し番号を振る（作成日時の古い順）。変化がなければ同じ配列を返す。
 * @returns {any[]}
 */
export function ensureTaskNumbers(tasks) {
  let max = 0
  let missing = false
  for (const t of tasks ?? []) {
    const n = t.task_no
    if (Number.isInteger(n) && n > 0) max = Math.max(max, n)
    else missing = true
  }
  if (!missing) return tasks
  const order = (tasks ?? [])
    .map((t, i) => ({ t, i }))
    .filter(({ t }) => !(Number.isInteger(t.task_no) && t.task_no > 0))
    .sort((a, b) => String(a.t.created_at ?? '').localeCompare(String(b.t.created_at ?? '')) || a.i - b.i)
  const assigned = new Map()
  for (const { t } of order) assigned.set(t.id, ++max)
  return tasks.map((t) => (assigned.has(t.id) ? { ...t, task_no: assigned.get(t.id) } : t))
}

/** DB から読んだ番号を整数に（不正は null）。 */
export function coerceTaskNo(v) {
  const n = Number(v)
  return Number.isInteger(n) && n > 0 ? n : null
}

/**
 * 「#12」「WEB-12」「web12」のような入力からタスク番号を取り出す。数字だけは番号とみなさない（タイトル検索と衝突するため）。
 * @returns {{ no: number, key: string|null } | null}
 */
export function parseTaskKey(input) {
  const s = String(input ?? '').normalize('NFKC').trim()
  let m = s.match(/^#(\d+)$/)
  if (m) return { no: Number(m[1]), key: null }
  m = s.match(/^([A-Za-z][A-Za-z0-9]{0,7}?)-?(\d+)$/)
  if (m) return { no: Number(m[2]), key: m[1].toUpperCase() }
  return null
}

/** http(s) の URL として妥当か。 */
export function isWebUrl(input) {
  try {
    const u = new URL(String(input ?? '').trim())
    return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname
  } catch {
    return false
  }
}

/** 入力を URL に整える（スキームなしは https を補う）。不正なら null。 */
export function normalizeUrl(input) {
  const s = String(input ?? '').trim()
  if (!s) return null
  if (isWebUrl(s)) return s
  if (/^[\w.-]+\.[a-z]{2,}(\/|$)/i.test(s) && isWebUrl(`https://${s}`)) return `https://${s}`
  return null
}

/**
 * リンクの種類と短い表示名。GitHub の PR / Issue / コミットは番号で表す。
 * @returns {{ kind: 'github-pr'|'github-issue'|'github-commit'|'github'|'web', label: string }}
 */
export function describeLink(url) {
  let u
  try {
    u = new URL(url)
  } catch {
    return { kind: 'web', label: String(url ?? '') }
  }
  if (u.hostname === 'github.com') {
    const [owner, repo, type, id] = u.pathname.split('/').filter(Boolean)
    if (owner && repo && type === 'pull' && id) return { kind: 'github-pr', label: `${repo} PR #${id}` }
    if (owner && repo && type === 'issues' && id) return { kind: 'github-issue', label: `${repo} Issue #${id}` }
    if (owner && repo && type === 'commit' && id) return { kind: 'github-commit', label: `${repo} ${id.slice(0, 7)}` }
    if (owner && repo) return { kind: 'github', label: `${owner}/${repo}` }
  }
  const path = u.pathname && u.pathname !== '/' ? u.pathname : ''
  const short = path.length > 24 ? `${path.slice(0, 23)}…` : path
  return { kind: 'web', label: `${u.hostname.replace(/^www\./, '')}${short}` }
}
