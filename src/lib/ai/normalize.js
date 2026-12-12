// LLM の応答テキストを、アプリで使うタスク項目の形に整える。
// どのプロバイダの応答もここを通すので、多少崩れた出力（```json 囲み・前後の文章）にも耐える。

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const PRIORITIES = new Set(['high', 'medium', 'low'])

/**
 * テキストから最初の JSON オブジェクトを取り出して parse する。
 * @param {string} raw
 * @returns {object}
 */
export function extractJsonObject(raw) {
  const text = String(raw ?? '').trim()
  if (!text) throw new Error('AI の応答が空でした')
  try {
    return JSON.parse(text)
  } catch {
    // ```json ... ``` や前後の説明文を取り除いて再挑戦
  }
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start >= 0 && end > start) {
    try {
      return JSON.parse(text.slice(start, end + 1))
    } catch {
      /* 下で throw */
    }
  }
  throw new Error('AI の応答を JSON として読めませんでした')
}

function toDateOrNull(v) {
  return typeof v === 'string' && DATE_RE.test(v) ? v : null
}

/**
 * @typedef {{ title: string, scheduled_date: string|null, console_end_date: string|null, priority: 'high'|'medium'|'low'|null, subtasks: string[] }} ParsedTask
 */

/**
 * 応答テキストを ParsedTask に整える。
 * @param {string} raw モデルの応答テキスト
 * @param {string} fallbackTitle title が取れなかったときに使う入力文
 * @returns {ParsedTask}
 */
export function normalizeParsedTask(raw, fallbackTitle) {
  return normalizeParsedObject(extractJsonObject(raw), fallbackTitle)
}

/**
 * JSON 解析済みのオブジェクトを ParsedTask に整える。
 * @param {object} parsed
 * @param {string} fallbackTitle
 * @returns {ParsedTask}
 */
export function normalizeParsedObject(parsed, fallbackTitle) {
  const title = typeof parsed.title === 'string' && parsed.title.trim()
    ? parsed.title.trim()
    : String(fallbackTitle ?? '').trim()
  const scheduled_date = toDateOrNull(parsed.scheduled_date)
  // 開始日がないのに終了日だけある、開始日より前の終了日は捨てる
  let console_end_date = scheduled_date ? toDateOrNull(parsed.console_end_date) : null
  if (console_end_date && console_end_date < scheduled_date) console_end_date = null
  const priority = PRIORITIES.has(parsed.priority) ? parsed.priority : null
  const subtasks = Array.isArray(parsed.subtasks)
    ? parsed.subtasks.map((s) => String(s ?? '').trim()).filter(Boolean)
    : []
  return { title, scheduled_date, console_end_date, priority, subtasks }
}

/**
 * @typedef {{ title: string, days: number, assignee: string|null, note: string|null }} DecomposedChild
 */

/**
 * タスク分解の応答を整える。担当は members に含まれる名前だけ残す。
 * @param {object} parsed
 * @param {string[]} members
 * @returns {DecomposedChild[]}
 */
export function normalizeDecomposition(parsed, members = []) {
  const list = Array.isArray(parsed?.children) ? parsed.children : []
  const names = new Set(members)
  return list
    .map((c) => {
      const title = typeof c?.title === 'string' ? c.title.trim() : typeof c === 'string' ? c.trim() : ''
      const days = Math.min(60, Math.max(1, Math.round(Number(c?.days) || 1)))
      const assignee = typeof c?.assignee === 'string' && names.has(c.assignee.trim()) ? c.assignee.trim() : null
      const note = typeof c?.note === 'string' && c.note.trim() ? c.note.trim() : null
      return { title, days, assignee, note }
    })
    .filter((c) => c.title)
    .slice(0, 15)
}

/**
 * @typedef {{ title: string, scheduled_date: string|null, console_end_date: string|null, priority: 'high'|'medium'|'low'|null, category: string|null, children: ExtractedTask[] }} ExtractedTask
 */

const EXTRACT_MAX_DEPTH = 3
const EXTRACT_MAX_TOTAL = 100

/**
 * 文章からのタスク抽出の応答を整える。カテゴリは categories に含まれる名前だけ残す。
 * @param {object} parsed
 * @param {string[]} categories
 * @returns {ExtractedTask[]}
 */
export function normalizeExtractedTasks(parsed, categories = []) {
  const names = new Set(categories)
  let total = 0
  function walk(list, depth) {
    if (!Array.isArray(list) || depth > EXTRACT_MAX_DEPTH) return []
    const out = []
    for (const t of list) {
      if (total >= EXTRACT_MAX_TOTAL) break
      const title = (typeof t === 'string' ? t : typeof t?.title === 'string' ? t.title : '').replace(/\s+/g, ' ').trim()
      if (!title) continue
      total++
      const scheduled_date = toDateOrNull(t?.scheduled_date)
      let console_end_date = scheduled_date ? toDateOrNull(t?.console_end_date) : null
      if (console_end_date && console_end_date <= scheduled_date) console_end_date = null
      out.push({
        title,
        scheduled_date,
        console_end_date,
        priority: PRIORITIES.has(t?.priority) ? t.priority : null,
        category: typeof t?.category === 'string' && names.has(t.category.trim()) ? t.category.trim() : null,
        children: walk(t?.children, depth + 1),
      })
    }
    return out
  }
  return walk(Array.isArray(parsed?.tasks) ? parsed.tasks : [], 1)
}

/**
 * チャットの 1 手を整える。
 * @param {object} parsed
 * @returns {{ type: 'tool', tool: string, args: object } | { type: 'answer', text: string }}
 */
export function normalizeChatStep(parsed) {
  if (parsed?.type === 'tool' && typeof parsed.tool === 'string') {
    const args = parsed.args && typeof parsed.args === 'object' && !Array.isArray(parsed.args) ? parsed.args : {}
    return { type: 'tool', tool: parsed.tool, args }
  }
  const text = typeof parsed?.text === 'string' ? parsed.text.trim() : ''
  if (!text) throw new Error('AI の応答に回答がありませんでした')
  return { type: 'answer', text }
}
