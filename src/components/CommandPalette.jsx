// Ctrl/⌘+K のコマンドパレット。画面遷移・アプリ操作・タスク横断検索とその場での操作。
//   props: { initialQuery?: string, onClose: () => void, nav: { navigate(id), openTask(task) } }
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Bell,
  CalendarDays,
  ChartGantt,
  Database,
  FlaskConical,
  History,
  Inbox,
  MessageCircleQuestion,
  PictureInPicture2,
  Plus,
  Search,
  Settings,
  Sun,
  ListPlus,
} from 'lucide-react'
import { useStore, useHiddenProjectIds } from '../store/StoreContext.jsx'
import { todayStr, formatConsoleDateRange, formatMonthDayJP } from '../lib/date.js'
import { isWaiting, waitingLabel } from '../lib/dailyFlow.js'
import { buildTaskIndex } from '../lib/wbs.js'
import { searchTasks, tokenize, normalizeForSearch, matchRanges } from '../lib/search.js'
import { runAppCommand } from '../lib/appCommands.js'
import { queueChatQuestion } from '../lib/ai/chatSession.js'
import '../styles/palette.css'

const RECENT_LIMIT = 8
const COMMAND_LIMIT_WITH_TASKS = 3
const PICK_MARKS = ['①', '②', '③']

/** run(ctx) は true を返すとパレットを閉じない。 */
const COMMANDS = [
  { id: 'nav:console', label: 'カレンダー / コンソール', keywords: 'calendar console karenda konsoru 月', icon: CalendarDays, run: ({ nav }) => nav.navigate('console') },
  { id: 'nav:today', label: 'Today', keywords: '今日 きょう kyou', icon: Sun, run: ({ nav }) => nav.navigate('today') },
  { id: 'nav:wbs', label: 'WBS', keywords: 'gantt ガント がんと 工程', icon: ChartGantt, run: ({ nav }) => nav.navigate('wbs') },
  { id: 'nav:inbox', label: 'Inbox', keywords: 'いんぼっくす 日付未定 未定 mitei', icon: Inbox, run: ({ nav }) => nav.navigate('inbox') },
  { id: 'nav:log', label: 'ログ', keywords: 'log rogu 履歴 統計 rireki', icon: History, run: ({ nav }) => nav.navigate('log') },
  { id: 'nav:notifications', label: '通知', keywords: 'notifications notice tsuuchi', icon: Bell, run: ({ nav }) => nav.navigate('notifications') },
  { id: 'nav:settings', label: '設定', keywords: 'settings preferences settei', icon: Settings, run: ({ nav }) => nav.navigate('settings') },
  { id: 'nav:master', label: 'マスタ', keywords: 'master masuta プロジェクト タグ', icon: Database, run: ({ nav }) => nav.navigate('master') },
  { id: 'nav:aichat', label: 'タスクに質問（AI）', keywords: 'ai chat question shitsumon 質問 チャット 先週 残り', icon: MessageCircleQuestion, run: ({ nav }) => nav.navigate('aichat') },
  { id: 'nav:ailab', label: 'AI ラボ', keywords: 'ai lab rabo request response リクエスト レスポンス 学習', icon: FlaskConical, run: ({ nav }) => nav.navigate('ailab') },
  { id: 'mini', label: 'ミニ窓を表示/隠す', keywords: 'mini window minimado toggle', icon: PictureInPicture2, run: () => runAppCommand('mini:toggle') },
  { id: 'new', label: '新規タスク', keywords: 'new task add shinki tsuika 追加', icon: Plus, run: ({ startAdd }) => { startAdd(); return true } },
  { id: 'bulk', label: 'タスクを一括登録', keywords: 'bulk import paste ikkatsu 一括 まとめて 複数 貼り付け', icon: ListPlus, run: () => runAppCommand('bulk:open', { date: todayStr() }) },
]

const COMMAND_TEXT = new Map(
  COMMANDS.map((c) => [c.id, { label: normalizeForSearch(c.label), all: normalizeForSearch(`${c.label} ${c.keywords}`) }]),
)

function matchCommands(query) {
  const tokens = tokenize(query)
  if (tokens.length === 0) return COMMANDS
  const scored = []
  for (const c of COMMANDS) {
    const text = COMMAND_TEXT.get(c.id)
    let score = 0
    let ok = true
    for (const tok of tokens) {
      if (text.label.startsWith(tok)) score += 3
      else if (text.label.includes(tok)) score += 2
      else if (text.all.includes(tok)) score += 1
      else {
        ok = false
        break
      }
    }
    if (ok) scored.push({ c, score })
  }
  return scored.sort((a, b) => b.score - a.score).map((s) => s.c)
}

function taskDateLabel(task) {
  if (task.scheduled_date) return formatConsoleDateRange(task)
  if (task.start_date) {
    const end = task.end_date && task.end_date !== task.start_date ? `〜${formatMonthDayJP(task.end_date)}` : ''
    return `${formatMonthDayJP(task.start_date)}${end}`
  }
  return ''
}

function Highlighted({ text, query }) {
  const ranges = query ? matchRanges(text, query) : []
  if (!ranges.length) return text
  const out = []
  let pos = 0
  ranges.forEach(([s, e], i) => {
    if (s > pos) out.push(text.slice(pos, s))
    out.push(<mark key={i} className="palette-hl">{text.slice(s, e)}</mark>)
    pos = e
  })
  if (pos < text.length) out.push(text.slice(pos))
  return out
}

export default function CommandPalette({ initialQuery = '', onClose, nav }) {
  const { state, actions } = useStore()
  const hiddenIds = useHiddenProjectIds()
  const today = todayStr()
  const [query, setQuery] = useState(initialQuery)
  const [addMode, setAddMode] = useState(false)
  const [activeKey, setActiveKey] = useState(null)
  const [notice, setNotice] = useState('')
  const inputRef = useRef(null)
  const restoreFocusRef = useRef(true)
  const baseId = useId()
  const optionId = (key) => `${baseId}-opt-${key}`

  // 開く前のフォーカスを覚えておき、閉じたら戻す（画面遷移を伴うときは戻さない）
  useEffect(() => {
    const prev = document.activeElement
    inputRef.current?.focus()
    return () => {
      if (restoreFocusRef.current && prev && prev !== document.body && prev.isConnected) {
        prev.focus?.({ preventScroll: true })
      }
    }
  }, [])

  useEffect(() => {
    if (!notice) return undefined
    const t = setTimeout(() => setNotice(''), 1800)
    return () => clearTimeout(t)
  }, [notice])

  function close({ restoreFocus = true } = {}) {
    restoreFocusRef.current = restoreFocus
    onClose()
  }

  const taskIndex = useMemo(() => buildTaskIndex(state.tasks, state.projects), [state.tasks, state.projects])
  const projectById = useMemo(() => new Map(state.projects.map((p) => [p.id, p])), [state.projects])

  // 「最近更新」は開いた時点の顔ぶれで固定（完了にしても行が消えないように）
  const [recentIds] = useState(() =>
    state.tasks
      .filter((t) => t.status === 'TODO' && !(t.project_id && hiddenIds.has(t.project_id)))
      .sort((a, b) => String(b.updated_at ?? '').localeCompare(String(a.updated_at ?? '')))
      .slice(0, RECENT_LIMIT)
      .map((t) => t.id),
  )

  const trimmed = query.trim()
  const commandMode = !addMode && /^[>＞]/.test(trimmed)

  const taskResults = useMemo(() => {
    if (addMode || commandMode || !trimmed) return []
    const { tasks, projects, tags } = state
    return searchTasks({ tasks, projects, tags }, trimmed, { hiddenIds, index: taskIndex })
  }, [state.tasks, state.projects, state.tags, trimmed, hiddenIds, taskIndex, addMode, commandMode])

  const items = useMemo(() => {
    const out = []
    const taskItem = (task, section, extra = {}) => {
      const meta = taskIndex.get(task.id)
      const project = (meta?.project?.id != null ? meta.project : null) ?? projectById.get(task.project_id) ?? null
      out.push({ key: `t:${task.id}`, kind: 'task', section, task, project, wbsNo: meta?.wbsNo ?? '', ...extra })
    }
    const addRows = () => {
      if (!trimmed) return
      out.push({ key: 'add:today', kind: 'add', section: '追加', date: today, label: `『${trimmed}』を今日に追加` })
      out.push({ key: 'add:inbox', kind: 'add', section: '追加', date: null, label: `『${trimmed}』を Inbox に追加` })
    }

    if (addMode) {
      addRows()
      return out
    }
    if (commandMode) {
      for (const c of matchCommands(trimmed.slice(1))) out.push({ key: `c:${c.id}`, kind: 'command', section: 'コマンド', command: c })
      return out
    }
    if (!trimmed) {
      for (const c of COMMANDS) out.push({ key: `c:${c.id}`, kind: 'command', section: 'コマンド', command: c })
      const byId = new Map(state.tasks.map((t) => [t.id, t]))
      for (const id of recentIds) {
        const t = byId.get(id)
        if (t) taskItem(t, '最近更新')
      }
      return out
    }
    for (const c of matchCommands(trimmed).slice(0, COMMAND_LIMIT_WITH_TASKS)) {
      out.push({ key: `c:${c.id}`, kind: 'command', section: 'コマンド', command: c })
    }
    for (const r of taskResults) taskItem(r.task, 'タスク')
    addRows()
    out.push({ key: 'ask', kind: 'ask', section: 'AI', label: `『${trimmed}』を AI に質問` })
    return out
  }, [addMode, commandMode, trimmed, taskResults, state.tasks, recentIds, taskIndex, projectById, today])

  const foundIndex = items.findIndex((it) => it.key === activeKey)
  const activeIndex = foundIndex >= 0 ? foundIndex : items.length ? 0 : -1
  const active = activeIndex >= 0 ? items[activeIndex] : null

  useEffect(() => {
    if (!active) return
    const el = document.getElementById(optionId(active.key))
    el?.scrollIntoView({ block: 'nearest' })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active?.key])

  function setQueryAndReset(v) {
    setQuery(v)
    setActiveKey(null)
  }

  function startAdd() {
    setAddMode(true)
    setQueryAndReset('')
    inputRef.current?.focus()
  }

  // ---- 実行 -------------------------------------------------------------
  function runItem(item) {
    if (!item) return
    if (item.kind === 'command') {
      const keepOpen = item.command.run({ nav, startAdd })
      if (!keepOpen) close({ restoreFocus: item.command.id === 'mini' })
      return
    }
    if (item.kind === 'add') {
      actions.addTask({ title: trimmed, scheduled_date: item.date })
      close()
      return
    }
    if (item.kind === 'ask') {
      queueChatQuestion(trimmed)
      nav.navigate('aichat')
      close()
      return
    }
    if (item.kind === 'task') {
      close({ restoreFocus: false })
      nav.openTask(item.task)
    }
  }

  function taskAction(kind, task) {
    if (!task) return
    switch (kind) {
      case 'complete':
        actions.toggleComplete(task.id)
        setNotice(task.status === 'DONE' ? '未完了に戻しました' : '完了にしました')
        break
      case 'today':
        actions.moveToDate(task.id, today)
        setNotice('今日へ移動しました')
        break
      case 'wait':
        if (isWaiting(task)) {
          actions.clearWaiting(task.id)
          setNotice('待ちを解除しました')
        } else {
          actions.setWaiting(task.id, {})
          setNotice('待ちにしました')
        }
        break
      case 'pick': {
        const wasPicked = task.today_pick_date === today
        const ok = actions.togglePick(task.id)
        if (ok === false) setNotice('今日の3つは3件までです')
        else setNotice(wasPicked ? '今日の3つから外しました' : '今日の3つに入れました')
        break
      }
      case 'mini':
        runAppCommand('focus:start', { taskId: task.id })
        close()
        break
      default:
    }
  }

  function move(delta) {
    if (!items.length) return
    const next = (activeIndex + delta + items.length) % items.length
    setActiveKey(items[next].key)
  }

  function onKeyDown(e) {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      close()
      return
    }
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      move(1)
      return
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault()
      move(-1)
      return
    }
    if (e.key === 'Backspace' && addMode && query === '') {
      e.preventDefault()
      setAddMode(false)
      return
    }
    if (e.key === 'Enter') {
      e.preventDefault()
      if ((e.ctrlKey || e.metaKey) && active?.kind === 'task') taskAction('complete', active.task)
      else if (!e.ctrlKey && !e.metaKey) runItem(active)
      return
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && active?.kind === 'task') {
      const kind = { KeyT: 'today', KeyW: 'wait', KeyP: 'pick', KeyM: 'mini' }[e.code]
      if (kind) {
        e.preventDefault()
        taskAction(kind, active.task)
      }
    }
  }

  // ---- 描画 -------------------------------------------------------------
  const highlightQuery = !addMode && !commandMode ? trimmed : ''
  let lastSection = null

  const footerHints = active?.kind === 'task'
    ? [['↵', '開く'], ['Ctrl+↵', '完了'], ['Alt+T', '今日'], ['Alt+W', '待ち'], ['Alt+P', '3つ'], ['Alt+M', 'ミニ窓'], ['Esc', '']]
    : [['↑↓', '移動'], ['↵', '実行'], ['>', 'コマンドのみ'], ['Esc', '閉じる']]

  return createPortal(
    <div
      className="overlay palette-overlay"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) close()
      }}
    >
      <div className="palette" role="dialog" aria-modal="true" aria-label="コマンドパレット">
        <div className="palette-input-row">
          {addMode ? (
            <span className="palette-mode-chip">
              <Plus size={13} aria-hidden="true" />
              新規タスク
            </span>
          ) : (
            <Search size={16} className="palette-input-icon" aria-hidden="true" />
          )}
          <input
            ref={inputRef}
            className="palette-input"
            type="text"
            value={query}
            onChange={(e) => setQueryAndReset(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={addMode ? 'タスク名を入力して Enter（今日に追加）' : 'タスクを検索 / > でコマンド'}
            role="combobox"
            aria-expanded="true"
            aria-controls={`${baseId}-list`}
            aria-activedescendant={active ? optionId(active.key) : undefined}
            aria-autocomplete="list"
            autoComplete="off"
            spellCheck={false}
          />
        </div>

        <div className="palette-list" id={`${baseId}-list`} role="listbox"  aria-label="候補">
          {items.length === 0 && (
            <div className="palette-empty">
              {addMode ? 'タスク名を入力してください' : '該当なし'}
            </div>
          )}
          {items.map((item, i) => {
            const header = item.section !== lastSection ? item.section : null
            lastSection = item.section
            const selected = i === activeIndex
            return (
              <div key={item.key} role="presentation">
                {header && <div className="palette-section" role="presentation">{header}</div>}
                <div
                  id={optionId(item.key)}
                  role="option"
                  aria-selected={selected}
                  className={`palette-item palette-item--${item.kind}${selected ? ' is-active' : ''}${item.task?.status === 'DONE' ? ' is-done' : ''}`}
                  onMouseMove={() => {
                    if (!selected) setActiveKey(item.key)
                  }}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => runItem(item)}
                >
                  {item.kind === 'command' && <CommandRow command={item.command} />}
                  {item.kind === 'ask' && (
                    <>
                      <span className="palette-item-icon" aria-hidden="true">
                        <MessageCircleQuestion size={15} />
                      </span>
                      <span className="palette-item-title">{item.label}</span>
                    </>
                  )}
                  {item.kind === 'add' && (
                    <>
                      <span className="palette-item-icon" aria-hidden="true">
                        {item.date ? <Sun size={15} /> : <Inbox size={15} />}
                      </span>
                      <span className="palette-item-title">{item.label}</span>
                    </>
                  )}
                  {item.kind === 'task' && (
                    <TaskRow
                      item={item}
                      today={today}
                      query={highlightQuery}
                      selected={selected}
                      onAction={taskAction}
                    />
                  )}
                </div>
              </div>
            )
          })}
        </div>

        <div className="palette-footer">
          {notice ? (
            <span className="palette-notice" role="status">{notice}</span>
          ) : (
            footerHints.map(([k, label]) => (
              <span key={k} className="palette-hint">
                <kbd>{k}</kbd>
                {label}
              </span>
            ))
          )}
        </div>
      </div>
    </div>,
    document.body,
  )
}

function CommandRow({ command }) {
  const Icon = command.icon
  return (
    <>
      <span className="palette-item-icon" aria-hidden="true">
        {Icon && <Icon size={15} />}
      </span>
      <span className="palette-item-title">{command.label}</span>
    </>
  )
}

function TaskRow({ item, today, query, selected, onAction }) {
  const { task, project, wbsNo } = item
  const done = task.status === 'DONE'
  const waiting = waitingLabel(task, today)
  const pick = task.today_pick_date === today ? PICK_MARKS[(task.today_pick_order ?? 1) - 1] ?? '' : ''
  const date = taskDateLabel(task)
  const where = [project?.name, wbsNo].filter(Boolean).join(' ')
  const title = task.title || '(無題)'

  const btn = (kind, label, hint) => (
    <button
      type="button"
      className="palette-act"
      title={hint}
      tabIndex={-1}
      onMouseDown={(e) => e.preventDefault()}
      onClick={(e) => {
        e.stopPropagation()
        onAction(kind, task)
      }}
    >
      {label}
    </button>
  )

  return (
    <>
      <span className={`palette-check${done ? ' is-done' : ''}`} aria-hidden="true" />
      <span className="palette-item-main">
        <span className="palette-item-title">
          {pick && <span className="palette-pick" title="今日の3つ">{pick}</span>}
          <span className="palette-item-text">
            <Highlighted text={title} query={query} />
          </span>
        </span>
        {(where || date || waiting || done) && (
          <span className="palette-item-meta">
            {done && <span className="palette-meta-done">完了</span>}
            {where && <span className="palette-meta-where">{where}</span>}
            {date && <span className="palette-meta-date">{date}</span>}
            {waiting && <span className="palette-meta-waiting">{waiting}</span>}
          </span>
        )}
      </span>
      {selected && (
        <span className="palette-acts">
          {btn('complete', done ? '戻す' : '完了', 'Ctrl+Enter')}
          {btn('today', '今日', 'Alt+T')}
          {btn('wait', isWaiting(task) ? '待ち解除' : '待ち', 'Alt+W')}
          {btn('pick', '3つ', 'Alt+P')}
          {btn('mini', 'ミニ窓', 'Alt+M')}
        </span>
      )}
    </>
  )
}
