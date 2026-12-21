import { useEffect, useMemo, useRef, useState } from 'react'
import { CalendarDays, Check, ChevronRight, Hourglass, Plus, Search, SquareKanban, Star } from 'lucide-react'
import { useStore, useProjectMap, useHiddenProjectIds } from '../store/StoreContext.jsx'
import { addDays, formatMonthDayJP, todayStr } from '../lib/date.js'
import { assigneesOf, sortedMembers } from '../lib/members.js'
import { isWaiting, waitingLabel } from '../lib/dailyFlow.js'
import {
  BOARD_GROUP_MODES,
  WORKFLOW_STATES,
  boardCardDate,
  boardColumns,
  columnStats,
  groupBoardCards,
  workflowStateOf,
} from '../lib/workflow.js'
import { EffortBadge, useEffort } from '../components/TimeTrackingPanel.jsx'
import { taskKey } from '../lib/taskKeys.js'
import { ownTag } from '../lib/tags.js'
import ChildTaskDialog from '../components/ChildTaskDialog.jsx'
import '../styles/taskKeys.css'
import '../styles/board.css'

const DRAG_MIME = 'application/x-board-task'
const DONE_RANGES = [
  { days: 7, label: '7日' },
  { days: 14, label: '14日' },
  { days: 30, label: '30日' },
  { days: null, label: 'すべて' },
]
const GROUP_BY_KEY = 'taskmanager.board.groupBy'
const COLLAPSED_KEY = 'taskmanager.board.collapsed'

function loadGroupBy() {
  const v = localStorage.getItem(GROUP_BY_KEY)
  return BOARD_GROUP_MODES.some((m) => m.id === v) ? v : 'none'
}

function loadCollapsed() {
  try {
    const arr = JSON.parse(localStorage.getItem(COLLAPSED_KEY) || '[]')
    return new Set(Array.isArray(arr) ? arr.filter((k) => typeof k === 'string') : [])
  } catch {
    return new Set()
  }
}

const PRIORITY_LABEL = { high: '高', medium: '中', low: '低' }

function rangeText(task) {
  const s = task.start_date || task.scheduled_date
  const e = task.end_date || task.console_end_date
  if (!s && !e) return null
  if (s && e && s !== e) return `${formatMonthDayJP(s)} → ${formatMonthDayJP(e)}`
  return formatMonthDayJP(s || e)
}

/** ホバー時のプレビュー。タイトル全文・期間・担当・メモ・チェック項目の進み具合を見せる（操作はできない）。 */
function BoardHoverCard({ task, rect, project, parent }) {
  const { state } = useStore()
  const tag = ownTag(task, state.tags)
  const assignees = assigneesOf(task.id, state)
  const checks = (state.checklistItems ?? []).filter((i) => i.task_id === task.id)
  const memos = (state.activities ?? [])
    .filter((a) => a.task_id === task.id && a.body)
    .sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')))
    .slice(0, 3)
  const wf = WORKFLOW_STATES.find((s) => s.id === workflowStateOf(task))
  const range = rangeText(task)
  const toRight = window.innerWidth - rect.right > 320
  const style = {
    top: Math.max(8, Math.min(rect.top, window.innerHeight - 380)),
    ...(toRight ? { left: rect.right + 8 } : { left: Math.max(8, rect.left - 308) }),
  }
  return (
    <div className="board-hover" style={style} role="tooltip">
      <div className="board-hover-crumb">
        <span className="tk-key">{taskKey(task, project)}</span>
        {project && <span>{project.name}</span>}
        {parent && <span> / {parent.title || '(無題)'}</span>}
      </div>
      <div className="board-hover-title">{task.title || '(無題)'}</div>
      <dl className="board-hover-props">
        <dt>状態</dt><dd>{wf?.label}</dd>
        {task.priority && (<><dt>優先度</dt><dd>{PRIORITY_LABEL[task.priority]}</dd></>)}
        {range && (<><dt>期間</dt><dd>{range}</dd></>)}
        {task.due_at && (<><dt>期限</dt><dd>{task.due_at.slice(0, 16).replace('T', ' ')}</dd></>)}
        {assignees.length > 0 && (<><dt>担当</dt><dd>{assignees.map((m) => m.name).join('、')}</dd></>)}
        {tag && (<><dt>タグ</dt><dd>{tag.name}</dd></>)}
        {checks.length > 0 && (<><dt>チェック</dt><dd>{checks.filter((i) => i.done).length} / {checks.length}</dd></>)}
        {isWaiting(task) && (<><dt>待ち</dt><dd>{task.waiting_for || '待ち中'}</dd></>)}
      </dl>
      {memos.length > 0 && (
        <ul className="board-hover-memos">
          {memos.map((m) => <li key={m.id}>{m.body}</li>)}
        </ul>
      )}
      <div className="board-hover-foot">クリックで編集</div>
    </div>
  )
}

function BoardCard({ task, today, project, parent, assignees, hideProject, onOpen, onMove, onDragStart, onDragEnd, onHover, dragging }) {
  const effort = useEffort(task.id)
  const state = workflowStateOf(task)
  const idx = WORKFLOW_STATES.findIndex((s) => s.id === state)
  const next = WORKFLOW_STATES[idx + 1] ?? null
  const date = boardCardDate(task)
  const shownProject = hideProject ? null : project
  // 次の状態が「完了」のとき（レビュー）は「次へ」ボタンが完了ボタンを兼ねるので、別には出さない
  const showDoneButton = !!next && next.id !== 'done'
  const overdue = state !== 'done' && date && date < today
  const dueToday = state !== 'done' && date === today

  return (
    <li
      className={`board-card${dragging ? ' is-dragging' : ''}${state === 'done' ? ' is-done' : ''}${next ? ' has-next' : ''}${showDoneButton ? ' has-done-btn' : ''}`}
      draggable
      onMouseEnter={(e) => onHover(task, e.currentTarget)}
      onMouseLeave={() => onHover(null)}
      onDragStart={(e) => {
        onHover(null)
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData(DRAG_MIME, task.id)
        onDragStart(task.id)
      }}
      onDragEnd={onDragEnd}
      style={project?.color ? { '--card-accent': project.color } : undefined}
    >
      <button type="button" className="board-card-body" onClick={() => { onHover(null); onOpen(task) }}>
        {(shownProject || parent || task.task_no) && (
          <span className="board-card-crumb">
            <span className="tk-key">{taskKey(task, project)}</span>
            {shownProject && <span className="board-card-dot" aria-hidden />}
            {shownProject?.name}
            {parent && <span className="board-card-parent"> / {parent.title || '(無題)'}</span>}
          </span>
        )}
        <span className="board-card-title">
          {task.priority === 'high' && (
            <span className="board-card-star" role="img" aria-label="重要" title="重要">
              <Star size={12} strokeWidth={2.2} aria-hidden />
            </span>
          )}
          {task.title || '(無題)'}
        </span>
        <span className="board-card-meta">
          {task.priority === 'medium' && <span className="priority-chip medium" title="優先度: 中">中</span>}
          {task.priority === 'low' && <span className="priority-chip low" title="優先度: 低">低</span>}
          {date && (
            <span
              className={`board-card-date${overdue ? ' is-overdue' : dueToday ? ' is-today' : ''}`}
              title={overdue ? '期限超過' : dueToday ? '今日まで' : '期限'}
            >
              <CalendarDays size={12} strokeWidth={2} aria-hidden />
              {formatMonthDayJP(date)}
            </span>
          )}
          {isWaiting(task) && (
            <span className="board-card-wait">
              <Hourglass size={11} strokeWidth={2.2} aria-hidden />
              {waitingLabel(task, today)}
            </span>
          )}
          <EffortBadge estimate={effort.estimate} actual={effort.actual} />
          {assignees.map((m) => (
            <span key={m.id} className="board-card-who" style={m.color ? { borderColor: m.color } : undefined} title={`担当: ${m.name}`}>
              {m.name}
            </span>
          ))}
        </span>
      </button>
      {next && (
        <div className="board-card-actions">
          <button
            type="button"
            className="board-card-next"
            onClick={() => onMove(task.id, next.id)}
            title={`「${next.label}」へ進める`}
            aria-label={`「${next.label}」へ進める`}
          >
            {next.label}
            <ChevronRight size={12} strokeWidth={2.4} aria-hidden />
          </button>
          {showDoneButton && (
            <button
              type="button"
              className="board-card-next is-done-btn"
              onClick={() => onMove(task.id, 'done')}
              title="完了にする"
              aria-label="完了にする"
            >
              <Check size={12} strokeWidth={2.6} aria-hidden />
              完了
            </button>
          )}
        </div>
      )}
    </li>
  )
}

/**
 * かんばん: 作業の状態（未着手 / 進行中 / レビュー / 完了）ごとに葉タスクを並べる。
 * カードをドラッグして別の列に落とすと状態が変わる。
 */
export default function Board({ projectFilter = 'all' }) {
  const { state, actions } = useStore()
  const projectMap = useProjectMap()
  const hiddenIds = useHiddenProjectIds()
  const today = todayStr()
  const [query, setQuery] = useState('')
  const [memberId, setMemberId] = useState('')
  const [doneDays, setDoneDays] = useState(14)
  const [dragId, setDragId] = useState(null)
  const [overCol, setOverCol] = useState(null)
  const [draft, setDraft] = useState('')
  const [editId, setEditId] = useState(null)
  const [hover, setHover] = useState(null)
  const [groupBy, setGroupBy] = useState(loadGroupBy)
  const [collapsed, setCollapsed] = useState(loadCollapsed)
  const hoverTimer = useRef(null)

  useEffect(() => () => clearTimeout(hoverTimer.current), [])

  function changeGroupBy(next) {
    setGroupBy(next)
    localStorage.setItem(GROUP_BY_KEY, next)
  }

  function toggleGroup(key) {
    setCollapsed((prev) => {
      const next = new Set(prev)
      if (next.has(key)) next.delete(key)
      else next.add(key)
      localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...next]))
      return next
    })
  }

  function showHover(task, el) {
    clearTimeout(hoverTimer.current)
    if (!task || !el) {
      setHover(null)
      return
    }
    hoverTimer.current = setTimeout(() => {
      const r = el.getBoundingClientRect()
      setHover({ id: task.id, rect: { left: r.left, right: r.right, top: r.top, bottom: r.bottom } })
    }, 750)
  }

  const members = useMemo(() => sortedMembers(state.members ?? []), [state.members])
  const assigneeTaskIds = useMemo(() => {
    if (!memberId) return null
    if (memberId === '__none__') {
      const assigned = new Set((state.taskAssignees ?? []).map((a) => a.task_id))
      return new Set(state.tasks.filter((t) => !assigned.has(t.id)).map((t) => t.id))
    }
    return new Set((state.taskAssignees ?? []).filter((a) => a.member_id === memberId).map((a) => a.task_id))
  }, [memberId, state.taskAssignees, state.tasks])

  const cols = useMemo(
    () =>
      boardColumns(state.tasks, {
        hiddenProjectIds: hiddenIds,
        projectFilter,
        assigneeTaskIds,
        query,
        doneSince: doneDays ? addDays(today, -doneDays) : null,
      }),
    [state.tasks, hiddenIds, projectFilter, assigneeTaskIds, query, doneDays, today],
  )
  const taskById = useMemo(() => new Map(state.tasks.map((t) => [t.id, t])), [state.tasks])

  // 1 プロジェクトに絞っているときは、プロジェクトでまとめても 1 区切りにしかならないので「なし」と同じにする
  const effectiveGroupBy = projectFilter !== 'all' && groupBy === 'project' ? 'none' : groupBy
  const groupedCols = useMemo(() => {
    if (effectiveGroupBy === 'none') return null
    const out = {}
    for (const s of WORKFLOW_STATES) {
      if (s.id === 'done') continue
      out[s.id] = groupBoardCards(cols[s.id], effectiveGroupBy, { today, projects: state.projects })
    }
    return out
  }, [cols, effectiveGroupBy, today, state.projects])

  function drop(colId, e) {
    e.preventDefault()
    const id = e.dataTransfer.getData(DRAG_MIME) || dragId
    setOverCol(null)
    setDragId(null)
    if (id) actions.setWorkflowState(id, colId)
  }

  function addCard() {
    const title = draft.trim()
    if (!title) return
    actions.addTask({
      title,
      project_id: projectFilter !== 'all' ? projectFilter : null,
      scheduled_date: null,
      assignee_ids: memberId && memberId !== '__none__' ? [memberId] : [],
    })
    setDraft('')
  }

  const currentProject = projectFilter !== 'all' ? projectMap.get(projectFilter) : null
  const projectName = currentProject?.name || null

  function renderCard(t) {
    return (
      <BoardCard
        key={t.id}
        task={t}
        today={today}
        project={t.project_id ? projectMap.get(t.project_id) : null}
        parent={t.parent_id ? taskById.get(t.parent_id) : null}
        assignees={assigneesOf(t.id, state)}
        hideProject={effectiveGroupBy === 'project' && workflowStateOf(t) !== 'done'}
        onOpen={(task) => setEditId(task.id)}
        onHover={showHover}
        onMove={actions.setWorkflowState}
        onDragStart={setDragId}
        onDragEnd={() => {
          setDragId(null)
          setOverCol(null)
        }}
        dragging={dragId === t.id}
      />
    )
  }

  return (
    <div className="board">
      <header className="board-head">
        <h1 className="board-title">
          <SquareKanban size={18} strokeWidth={2} aria-hidden />
          KANBAN
          {projectName && (
            <span
              className="board-title-sub"
              style={currentProject?.color ? { '--project-color': currentProject.color } : undefined}
            >
              {projectName}
            </span>
          )}
        </h1>
        <div className="board-tools">
          <label className="board-search">
            <Search size={13} strokeWidth={2} aria-hidden />
            <input
              type="search"
              value={query}
              placeholder="タスクを検索"
              aria-label="タスクを検索"
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
          <select
            className="board-select"
            value={groupBy}
            onChange={(e) => changeGroupBy(e.target.value)}
            aria-label="列の中をまとめる"
            title="未着手・進行中・レビューの列の中を区切る"
          >
            {BOARD_GROUP_MODES.map((m) => (
              <option key={m.id} value={m.id}>
                まとめ: {m.label}
              </option>
            ))}
          </select>
          <select
            className="board-select"
            value={memberId}
            onChange={(e) => setMemberId(e.target.value)}
            aria-label="担当者で絞り込む"
          >
            <option value="">担当: すべて</option>
            <option value="__none__">担当: 未割り当て</option>
            {members.map((m) => (
              <option key={m.id} value={m.id}>
                担当: {m.name}
              </option>
            ))}
          </select>
          <select
            className="board-select"
            value={doneDays ?? ''}
            onChange={(e) => setDoneDays(e.target.value ? Number(e.target.value) : null)}
            aria-label="完了列に出す期間"
          >
            {DONE_RANGES.map((r) => (
              <option key={r.label} value={r.days ?? ''}>
                完了: {r.days ? `直近${r.label}` : r.label}
              </option>
            ))}
          </select>
        </div>
      </header>

      <div className={`board-cols${dragId ? ' is-dragging' : ''}`}>
        {WORKFLOW_STATES.map((s) => {
          const cards = cols[s.id]
          const stats = columnStats(cards)
          return (
            <section
              key={s.id}
              className={`board-col is-${s.id}${overCol === s.id ? ' is-over' : ''}`}
              aria-label={s.label}
              onDragOver={(e) => {
                if (!dragId && !e.dataTransfer.types.includes(DRAG_MIME)) return
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                if (overCol !== s.id) setOverCol(s.id)
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) setOverCol((c) => (c === s.id ? null : c))
              }}
              onDrop={(e) => drop(s.id, e)}
            >
              <header className="board-col-head">
                <span className="board-col-dot" aria-hidden />
                <span className="board-col-name">{s.label}</span>
                <span className="board-col-count">{stats.count}</span>
                {stats.waiting > 0 && <span className="board-col-wait">待ち {stats.waiting}</span>}
              </header>
              {s.id === 'todo' && (
                <div className="board-adder">
                  <Plus size={13} strokeWidth={2.2} aria-hidden />
                  <input
                    type="text"
                    value={draft}
                    placeholder="タスクを追加して Enter"
                    aria-label="未着手にタスクを追加"
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) addCard()
                      if (e.key === 'Escape') setDraft('')
                    }}
                  />
                </div>
              )}
              <ul className="board-list">
                {groupedCols?.[s.id]
                  ? groupedCols[s.id].map((g) => {
                      const key = `${s.id}:${g.id}`
                      const open = !collapsed.has(key)
                      return (
                        <li key={g.id} className="board-group">
                          <button
                            type="button"
                            className={`board-group-head${g.tone ? ` is-${g.tone}` : ''}`}
                            aria-expanded={open}
                            onClick={() => toggleGroup(key)}
                          >
                            <ChevronRight size={12} strokeWidth={2.4} className="board-group-caret" aria-hidden />
                            {effectiveGroupBy === 'project' && (
                              <span
                                className="board-group-dot"
                                style={g.color ? { '--group-color': g.color } : undefined}
                                aria-hidden
                              />
                            )}
                            <span className="board-group-name">{g.label}</span>
                            <span className="board-group-count">{g.cards.length}</span>
                          </button>
                          {open && <ul className="board-group-list">{g.cards.map(renderCard)}</ul>}
                        </li>
                      )
                    })
                  : cards.map(renderCard)}
                {cards.length === 0 && <li className="board-empty">{dragId ? 'ここにドロップ' : 'カードなし'}</li>}
              </ul>
            </section>
          )
        })}
      </div>
      {hover && !editId && taskById.get(hover.id) && (
        <BoardHoverCard
          task={taskById.get(hover.id)}
          rect={hover.rect}
          project={taskById.get(hover.id).project_id ? projectMap.get(taskById.get(hover.id).project_id) : null}
          parent={taskById.get(hover.id).parent_id ? taskById.get(taskById.get(hover.id).parent_id) : null}
        />
      )}
      {editId && <ChildTaskDialog taskId={editId} onClose={() => setEditId(null)} />}
    </div>
  )
}
