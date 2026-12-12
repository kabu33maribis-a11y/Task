// 複数タスクの一括登録: テキスト（1 行 1 タスク）を解析してタスク入力の配列にする純関数。
// React・DB に依存しない（node --test で検証）。
//
// 書き方:
//   - 1 行 = 1 タスク。空行は無視
//   - 字下げ（半角/全角スペース・タブ）すると直前の浅い行の子タスクになる
//   - 先頭の箇条書き記号は取り除く（- * ・ • □ ☐ [ ] 1. 1) ① など）
//   - 行内の語（空白区切り）で属性を指定できる。どこに書いてもよい
//       日付   12/15  2026/12/15  2026-12-15  12月15日  今日  明日  明後日
//       期間   12/15-12/20  12/15〜20  12/15~12/20
//       優先度 !高 !中 !低（!high / !medium / !low も可）
//       カテゴリ #名前（既存のカテゴリ名と一致したときだけ）
//   - Excel から貼り付けたタブ区切りの行は、セルをつなげて 1 行として読む

const BULLET_RE = /^(?:[-*+・•●○◯■□☐▪▫]|\[[ xX]?\]|[0-9０-９]+[.)．、](?![0-9０-９])|[①-⑳])\s*/u

const PRIORITY_WORDS = {
  高: 'high', high: 'high', h: 'high',
  中: 'medium', medium: 'medium', mid: 'medium', m: 'medium',
  低: 'low', low: 'low', l: 'low',
}

// 年なしの日付が「今日より PAST_WINDOW_DAYS 日以上前」なら来年とみなす
const PAST_WINDOW_DAYS = 60

function pad(n) {
  return String(n).padStart(2, '0')
}

function ymd(y, m, d) {
  if (!(m >= 1 && m <= 12 && d >= 1 && d <= 31)) return null
  const dt = new Date(y, m - 1, d)
  if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null
  return `${y}-${pad(m)}-${pad(d)}`
}

function addDaysStr(str, n) {
  const [y, m, d] = str.split('-').map(Number)
  const dt = new Date(y, m - 1, d + n)
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())}`
}

/** 年なし M/D を today 基準で補う */
function inferYear(m, d, today) {
  const y = Number(today.slice(0, 4))
  const cur = ymd(y, m, d)
  if (!cur) return null
  return cur < addDaysStr(today, -PAST_WINDOW_DAYS) ? ymd(y + 1, m, d) : cur
}

const RELATIVE = { 今日: 0, きょう: 0, 明日: 1, あした: 1, あす: 1, 明後日: 2, あさって: 2 }

/**
 * 単一の日付語を 'YYYY-MM-DD' に。解釈できなければ null。
 * base: 期間の終わり側で「20」のように日だけ書いたときの月・年の基準
 */
export function parseDateWord(word, today, base = null) {
  const w = word.normalize('NFKC').trim()
  if (w in RELATIVE) return addDaysStr(today, RELATIVE[w])
  let m = w.match(/^(\d{4})[/.-](\d{1,2})[/.-](\d{1,2})$/) || w.match(/^(\d{4})年(\d{1,2})月(\d{1,2})日?$/)
  if (m) return ymd(Number(m[1]), Number(m[2]), Number(m[3]))
  m = w.match(/^(\d{1,2})[/.](\d{1,2})$/) || w.match(/^(\d{1,2})月(\d{1,2})日?$/)
  if (m) {
    const mm = Number(m[1])
    const dd = Number(m[2])
    if (base) {
      // 期間の終わり: 開始日以降で最も近い年にする
      const y = Number(base.slice(0, 4))
      const s = ymd(y, mm, dd)
      return s && s < base ? ymd(y + 1, mm, dd) : s
    }
    return inferYear(mm, dd, today)
  }
  if (base) {
    m = w.match(/^(\d{1,2})日?$/)
    if (m) {
      const [y, mo] = base.split('-').map(Number)
      const s = ymd(y, mo, Number(m[1]))
      if (!s) return null
      return s < base ? ymd(mo === 12 ? y + 1 : y, mo === 12 ? 1 : mo + 1, Number(m[1])) : s
    }
  }
  return null
}

/** 日付または期間の語を { start, end } に。日付でなければ null */
export function parseDateToken(word, today) {
  const w = word.normalize('NFKC')
  const single = parseDateWord(w, today)
  if (single) return { start: single, end: null }
  // 期間: 区切りは 〜 ~ ～ ― -。2026-12-15-2026-12-20 のように - が複数あっても、
  // 両側が日付として読める位置で切る
  for (let i = 1; i < w.length - 1; i++) {
    if (!'~〜～―-'.includes(w[i])) continue
    const start = parseDateWord(w.slice(0, i), today)
    if (!start) continue
    const end = parseDateWord(w.slice(i + 1), today, start)
    if (!end) continue
    return { start, end: end > start ? end : null }
  }
  return null
}

function indentWidth(s) {
  let w = 0
  for (const ch of s) {
    if (ch === ' ') w += 1
    else if (ch === '　') w += 2
    else if (ch === '\t') w += 4
    else break
  }
  return w
}

/**
 * テキストを解析する。
 * @param {string} text
 * @param {{ today: string, categories?: Array<{id:string,name:string}> }} opts
 * @returns {Array<{
 *   lineNo: number, raw: string, title: string, depth: number, parentIndex: number|null,
 *   scheduled_date: string|null, console_end_date: string|null,
 *   priority: string|null, category_id: string|null, warnings: string[]
 * }>}
 */
export function parseBulkText(text, { today, categories = [] } = {}) {
  const catByName = new Map(categories.map((c) => [c.name.normalize('NFKC').toLowerCase(), c.id]))
  const items = []
  // 祖先のスタック: { indent, index }
  const stack = []
  const lines = String(text ?? '').split(/\r?\n/)
  lines.forEach((rawLine, i) => {
    if (!rawLine.trim()) return
    const indent = indentWidth(rawLine)
    let body = rawLine.slice(rawLine.length - rawLine.trimStart().length).trim()
    body = body.replace(BULLET_RE, '').replace(/\t+/g, ' ').trim()

    const warnings = []
    let dates = null
    let priority = null
    let category_id = null
    const titleWords = []
    for (const word of body.split(/[ 　]+/).filter(Boolean)) {
      const pm = word.normalize('NFKC').match(/^!(.+)$/)
      if (pm && PRIORITY_WORDS[pm[1].toLowerCase()]) {
        priority = PRIORITY_WORDS[pm[1].toLowerCase()]
        continue
      }
      const cm = word.normalize('NFKC').match(/^#(.+)$/)
      if (cm) {
        const id = catByName.get(cm[1].toLowerCase())
        if (id) {
          category_id = id
          continue
        }
        warnings.push(`カテゴリ「${cm[1]}」が見つからないためタイトルに残しました`)
      }
      if (!dates) {
        const d = parseDateToken(word, today)
        if (d) {
          dates = d
          continue
        }
      }
      titleWords.push(word)
    }
    const title = titleWords.join(' ').trim()
    if (!title) return // 記号や日付だけの行は登録しない

    while (stack.length && stack.at(-1).indent >= indent) stack.pop()
    const parentIndex = stack.length ? stack.at(-1).index : null
    const index = items.length
    stack.push({ indent, index })

    items.push({
      lineNo: i + 1,
      raw: rawLine,
      title,
      depth: stack.length - 1,
      parentIndex,
      scheduled_date: dates?.start ?? null,
      console_end_date: dates?.end ?? null,
      priority,
      category_id,
      warnings,
    })
  })
  return items
}

const PRIORITY_MARK = { high: '!高', medium: '!中', low: '!低' }

/**
 * 階層つきのタスク配列（AI の抽出結果など）を一括登録の書式テキストに戻す。
 * 日付は年つき（YYYY-MM-DD）で書くので、parseBulkText で読み直しても年がずれない。
 * @param {Array<{ title: string, scheduled_date?: string|null, console_end_date?: string|null, priority?: string|null, category?: string|null, children?: any[] }>} tasks
 * @returns {string}
 */
export function tasksToBulkText(tasks) {
  const lines = []
  function walk(list, depth) {
    for (const t of list ?? []) {
      // タイトル中の空白・改行は 1 つにし、行頭の記号は書式と紛れないよう落とす
      const title = String(t.title ?? '').replace(/\s+/g, ' ').trim().replace(BULLET_RE, '')
      if (!title) continue
      const parts = [title]
      if (t.scheduled_date) {
        parts.push(t.console_end_date ? `${t.scheduled_date}〜${t.console_end_date}` : t.scheduled_date)
      }
      if (PRIORITY_MARK[t.priority]) parts.push(PRIORITY_MARK[t.priority])
      // 空白を含むカテゴリ名は # 書式で表せないので書かない
      if (t.category && !/\s/.test(t.category)) parts.push(`#${t.category}`)
      lines.push(`${'  '.repeat(depth)}${parts.join(' ')}`)
      walk(t.children, depth + 1)
    }
  }
  walk(tasks, 0)
  return lines.join('\n')
}
