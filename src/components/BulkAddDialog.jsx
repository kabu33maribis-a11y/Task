// 複数タスクの一括登録ダイアログ。テキストを貼り付け → プレビューで確認 → まとめて追加。
// 書式の解析は src/lib/bulkAdd.js（純関数）。
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../store/StoreContext.jsx'
import { parseBulkText, tasksToBulkText } from '../lib/bulkAdd.js'
import { extractTasksFromText } from '../lib/ai/index.js'
import { runAppCommand } from '../lib/appCommands.js'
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

export default function BulkAddDialog({ initialText = '', defaultDate = null, defaultProjectId = null, onAdded, onClose }) {
  const { state, actions } = useStore()
  const [text, setText] = useState(initialText)
  const [date, setDate] = useState(defaultDate ?? '')
  const [projectId, setProjectId] = useState(defaultProjectId ?? '')
  const [categoryId, setCategoryId] = useState('')
  const [showHelp, setShowHelp] = useState(false)
  const [aiLoading, setAiLoading] = useState(false)
  const [aiError, setAiError] = useState('')
  const [beforeAi, setBeforeAi] = useState(null) // AI で置き換える前の文章（元に戻す用）
  const [closeArmed, setCloseArmed] = useState(false) // 入力があるときの Esc は 2 回で閉じる
  const textRef = useRef(null)
  const abortRef = useRef(null)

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

  // 貼り付けた文章をうっかり失わないよう、入力があるときは Esc 2 回・背景クリックでは閉じない
  const escRef = useRef(null)
  escRef.current = () => {
    if (!text.trim() || closeArmed) onClose()
    else setCloseArmed(true)
  }
  useEffect(() => {
    if (!closeArmed) return
    const t = setTimeout(() => setCloseArmed(false), 2500)
    return () => clearTimeout(t)
  }, [closeArmed])
  useEffect(() => {
    textRef.current?.focus()
    function onKey(e) {
      if (e.key === 'Escape' && !e.isComposing) {
        e.stopImmediatePropagation()
        escRef.current()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      abortRef.current?.abort()
    }
  }, [])

  // 議事録・メールなどの文章を AI に渡し、一括登録の書式に書き直して入力欄を置き換える
  async function formatWithAi() {
    if (!text.trim() || aiLoading) return
    setCloseArmed(false)
    setAiLoading(true)
    setAiError('')
    const ac = new AbortController()
    abortRef.current = ac
    try {
      const tasks = await extractTasksFromText(text, {
        categories: categories.map((c) => c.name),
        signal: ac.signal,
      })
      setBeforeAi(text)
      setText(tasksToBulkText(tasks))
      textRef.current?.focus()
    } catch (e) {
      if (!ac.signal.aborted) setAiError(e instanceof Error ? e.message : String(e))
    } finally {
      if (abortRef.current === ac) abortRef.current = null
      setAiLoading(false)
    }
  }

  function undoAi() {
    if (beforeAi == null) return
    setText(beforeAi)
    setBeforeAi(null)
    textRef.current?.focus()
  }

  function apply() {
    if (!resolved.length || aiLoading) return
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
    onAdded?.()
    onClose()
  }

  return createPortal(
    <div className="overlay confirm-overlay" onMouseDown={(e) => e.target === e.currentTarget && !text.trim() && onClose()}>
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
            <li>議事録やメールなど書式どおりでない文章は「AI で整形」で、やることを抜き出してこの書式に書き直せます（設定 &gt; AI でキーが必要）</li>
          </ul>
        )}

        <textarea
          ref={textRef}
          aria-label="登録するタスク（1 行 1 タスク）"
          className="btn bulk-add-text"
          rows={8}
          value={text}
          placeholder={PLACEHOLDER}
          spellCheck={false}
          readOnly={aiLoading}
          onChange={(e) => {
            setText(e.target.value)
            setAiError('')
            setCloseArmed(false)
          }}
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

        <div className="bulk-add-ai">
          <button
            type="button"
            className="btn btn-sm"
            onClick={formatWithAi}
            disabled={!text.trim() || aiLoading}
            title="議事録・メールなどから、やることを抜き出して一括登録の書式に書き直す"
          >
            {aiLoading ? 'AI が整形中…' : 'AI で整形'}
          </button>
          {beforeAi != null && !aiLoading && (
            <button type="button" className="wbs-detail-textbtn" onClick={undoAi}>
              整形前に戻す
            </button>
          )}
          <span className="meta-note">
            {beforeAi != null && !aiLoading ? '結果を確認・修正してから登録してください' : '文章を貼って押すと、やることを抜き出します'}
          </span>
        </div>
        {aiError && (
          <p className="bulk-add-error">
            {aiError}{' '}
            <button type="button" className="wbs-detail-textbtn" onClick={() => runAppCommand('nav', { id: 'ailab' })}>
              AI ラボで確認
            </button>
          </p>
        )}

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
          <span className={`meta-note bulk-add-hint${closeArmed ? ' is-armed' : ''}`} role="status">
            {closeArmed ? 'もう一度 Esc で入力を破棄して閉じます' : 'Ctrl+Enter で登録'}
          </span>
          <button type="button" className="btn" onClick={onClose}>
            キャンセル
          </button>
          <button type="button" className="btn btn-primary" onClick={apply} disabled={!resolved.length || aiLoading}>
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
