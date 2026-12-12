// 複数タスクの一括登録ダイアログ。テキストを貼り付け → プレビューで確認 → まとめて追加。
// 書式の解析は src/lib/bulkAdd.js（純関数）。
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../store/StoreContext.jsx'
import { parseBulkText } from '../lib/bulkAdd.js'
import { findSimilarTasks } from '../lib/similarTasks.js'
import { formatMonthDayJP, todayStr } from '../lib/date.js'

const PRIORITY_LABEL = { high: '高', medium: '中', low: '低' }

const PLACEHOLDER = `1 行に 1 タスク。例:
企画書を作る 12/20 !高
  構成を決める 12/15
  下書き 12/16-12/18
見積もり依頼 #仕事
備品の発注`

function dateLabel(start, end) {
  if (!start) return ''
  return end ? `${formatMonthDayJP(start)}〜${formatMonthDayJP(end)}` : formatMonthDayJP(start)
}

export default function BulkAddDialog({ initialText = '', defaultDate = null, defaultProjectId = null, onClose }) {
  const { state, actions } = useStore()
  const [text, setText] = useState(initialText)
  const [date, setDate] = useState(defaultDate ?? '')
  const [projectId, setProjectId] = useState(defaultProjectId ?? '')
  const [categoryId, setCategoryId] = useState('')
  const [showHelp, setShowHelp] = useState(false)
  const textRef = useRef(null)

  const categories = useMemo(
    () => [...(state.categories ?? [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)),
    [state.categories],
  )
  const projects = useMemo(
    () => [...(state.projects ?? [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)),
    [state.projects],
  )

  const items = useMemo(() => parseBulkText(text, { today: todayStr(), categories }), [text, categories])

  // 行ごとの最終的な値（共通設定で補う）。子タスクは日付を指定しなければ日付なし（既存の子タスク追加と同じ）
  const resolved = useMemo(
    () =>
      items.map((it) => {
        const top = it.parentIndex == null
        const useDefaultDate = top && !it.scheduled_date && date
        return {
          ...it,
          scheduled_date: useDefaultDate ? date : it.scheduled_date,
          console_end_date: useDefaultDate ? null : it.console_end_date,
          category_id: it.category_id ?? (top ? categoryId || null : null),
          project_id: projectId || null,
          similar: findSimilarTasks(it.title, state.tasks, { limit: 1 })[0]?.task ?? null,
        }
      }),
    [items, date, categoryId, projectId, state.tasks],
  )

  const catName = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories])
  const childCount = resolved.filter((r) => r.parentIndex != null).length

  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  useEffect(() => {
    textRef.current?.focus()
    function onKey(e) {
      if (e.key === 'Escape' && !e.isComposing) {
        e.stopImmediatePropagation()
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  function apply() {
    if (!resolved.length) return
    actions.addTasksBulk(
      resolved.map((r) => ({
        title: r.title,
        parentIndex: r.parentIndex,
        scheduled_date: r.scheduled_date,
        console_end_date: r.console_end_date,
        priority: r.priority,
        category_id: r.category_id,
        project_id: r.project_id,
      })),
    )
    onClose()
  }

  return createPortal(
    <div className="overlay confirm-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal bulk-add" role="dialog" aria-modal="true" aria-label="タスクを一括登録">
        <div className="bulk-add-head">
          <h2 className="bulk-add-title">タスクを一括登録</h2>
          <button type="button" className="wbs-detail-textbtn" onClick={() => setShowHelp((s) => !s)}>
            {showHelp ? '書き方を閉じる' : '書き方'}
          </button>
        </div>
        {showHelp && (
          <ul className="bulk-add-help meta-note">
            <li>1 行 = 1 タスク。Excel やメモからそのまま貼り付けできます（箇条書き記号は取り除きます）</li>
            <li>行頭を字下げ（スペース / タブ）すると、すぐ上の行の子タスクになります</li>
            <li>日付: <code>12/15</code> <code>2026-12-15</code> <code>12月15日</code> <code>明日</code>、期間: <code>12/15-12/20</code> <code>12/15〜20</code></li>
            <li>優先度: <code>!高</code> <code>!中</code> <code>!低</code>、カテゴリ: <code>#カテゴリ名</code></li>
            <li>日付を書かない行は下の「日付」を使います（空なら Inbox）。子タスクは日付なしになります</li>
          </ul>
        )}

        <textarea
          ref={textRef}
          className="btn bulk-add-text"
          rows={8}
          value={text}
          placeholder={PLACEHOLDER}
          spellCheck={false}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && !e.isComposing) {
              e.preventDefault()
              apply()
            } else if (e.key === 'Tab' && !e.shiftKey) {
              // Tab で字下げできるように（フォーカス移動しない）
              e.preventDefault()
              const el = e.currentTarget
              const { selectionStart: s, selectionEnd: t } = el
              const next = `${text.slice(0, s)}\t${text.slice(t)}`
              setText(next)
              requestAnimationFrame(() => el.setSelectionRange(s + 1, s + 1))
            }
          }}
        />

        <div className="bulk-add-common">
          <label className="bulk-add-field">
            <span className="meta-note">日付</span>
            <input className="btn btn-sm" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </label>
          {projects.length > 0 && (
            <label className="bulk-add-field">
              <span className="meta-note">プロジェクト</span>
              <select className="btn btn-sm" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">なし</option>
                {projects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {categories.length > 0 && (
            <label className="bulk-add-field">
              <span className="meta-note">カテゴリ</span>
              <select className="btn btn-sm" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
                <option value="">なし</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>

        {resolved.length > 0 && (
          <ul className="bulk-add-preview" aria-label="登録されるタスク">
            {resolved.map((r) => (
              <li key={r.lineNo} className="bulk-add-row" style={{ paddingLeft: 8 + r.depth * 18 }}>
                <div className="bulk-add-row-main">
                  <span className="bulk-add-row-title">
                    {r.depth > 0 && <span className="bulk-add-branch" aria-hidden>↳</span>}
                    {r.title}
                  </span>
                  <span className="bulk-add-row-meta">
                    {r.priority && <span className={`bulk-add-chip is-${r.priority}`}>{PRIORITY_LABEL[r.priority]}</span>}
                    {r.category_id && <span className="bulk-add-chip">{catName.get(r.category_id)}</span>}
                    <span className="meta-note">{r.scheduled_date ? dateLabel(r.scheduled_date, r.console_end_date) : r.depth > 0 ? '' : 'Inbox'}</span>
                  </span>
                </div>
                {r.similar && <span className="meta-note bulk-add-warn">似た未完了タスク: {r.similar.title}</span>}
                {r.warnings.map((w) => (
                  <span key={w} className="meta-note bulk-add-warn">{w}</span>
                ))}
              </li>
            ))}
          </ul>
        )}

        <div className="bulk-add-footer">
          <span className="meta-note">Ctrl+Enter で登録</span>
          <button type="button" className="btn" onClick={onClose}>
            キャンセル
          </button>
          <button type="button" className="btn btn-primary" onClick={apply} disabled={!resolved.length}>
            {resolved.length
              ? `${resolved.length} 件を登録${childCount ? `（うち子タスク ${childCount}）` : ''}`
              : '登録'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
