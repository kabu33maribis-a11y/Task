import { useMemo, useState } from 'react'
import { ChevronRight, Hourglass, Plus, Search, SquareKanban } from 'lucide-react'
import { useStore, useProjectMap, useHiddenProjectIds } from '../store/StoreContext.jsx'
import { addDays, formatMonthDayJP, todayStr } from '../lib/date.js'
import { assigneesOf, sortedMembers } from '../lib/members.js'
import { isWaiting, waitingLabel } from '../lib/dailyFlow.js'
import { WORKFLOW_STATES, boardColumns, columnStats, workflowStateOf } from '../lib/workflow.js'
import { EffortBadge, useEffort } from '../components/TimeTrackingPanel.jsx'
import { taskKey } from '../lib/taskKeys.js'
import '../styles/taskKeys.css'
import '../styles/board.css'

const DRAG_MIME = 'application/x-board-task'
const DONE_RANGES = [
  { days: 7, label: '7日' },
  { days: 14, label: '14日' },
  { days: 30, label: '30日' },
  { days: null, label: 'すべて' },
]

function cardDate(task) {
  return task.end_date || task.console_end_date || task.scheduled_date || null
}

function BoardCard({ task, today, project, parent, assignees, onOpen, onMove, onDragStart, onDragEnd, dragging }) {
  const effort = useEffort(task.id)
  const state = workflowStateOf(task)
  const idx = WORKFLOW_STATES.findIndex((s) => s.id === state)
  const next = WORKFLOW_STATES[idx + 1] ?? null
  const date = cardDate(task)
  const overdue = state !== 'done' && date && date < today
  const dueToday = state !== 'done' && date === today

  return (
    <li
      className={`board-card${dragging ? ' is-dragging' : ''}${state === 'done' ? ' is-done' : ''}`}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = 'move'
        e.dataTransfer.setData(DRAG_MIME, task.id)
        onDragStart(task.id)
      }}
      onDragEnd={onDragEnd}
      style={project?.color ? { '--card-accent': project.color } : undefined}
    >
      <button type="button" className="board-card-body" onClick={() => onOpen(task)} title="開いて編集">
        {(project || parent || task.task_no) && (
          <span className="board-card-crumb">
            <span className="tk-key">{taskKey(task, project)}</span>
            {project && <span className="board-card-dot" aria-hidden />}
            {project?.name}
            {parent && <span className="board-card-parent"> / {parent.title || '(無題)'}</span>}
          </span>
        )}
        <span className="board-card-title">
          {task.priority === 'high' && <span className="board-card-star" aria-label="重要">★</span>}
          {task.title || '(無題)'}
        </span>
        <span className="board-card-meta">
          {date && (
            <span className={`board-card-date${overdue ? ' is-overdue' : dueToday ? ' is-today' : ''}`}>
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
      )}
    </li>
  )
}

/**
 * かんばん: 作業の状態（未着手 / 進行中 / レビュー / 完了）ごとに葉タスクを並べる。
 * カードをドラッグして別の列に落とすと状態が変わる。
 */
export default function Board({ projectFilter = 'all', onOpenTask }) {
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

  const projectName = projectFilter !== 'all' ? projectMap.get(projectFilter)?.name : null

  return (
    <div className="board">
      <header className="board-head">
        <h1 className="board-title">
          <SquareKanban size={18} strokeWidth={2} aria-hidden />
          かんばん
          {projectName && <span className="board-title-sub">{projectName}</span>}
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

      <div className="board-cols">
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
                {cards.map((t) => (
                  <BoardCard
                    key={t.id}
                    task={t}
                    today={today}
                    project={t.project_id ? projectMap.get(t.project_id) : null}
                    parent={t.parent_id ? taskById.get(t.parent_id) : null}
                    assignees={assigneesOf(t.id, state)}
                    onOpen={(task) => onOpenTask?.(task)}
                    onMove={actions.setWorkflowState}
                    onDragStart={setDragId}
                    onDragEnd={() => {
                      setDragId(null)
                      setOverCol(null)
                    }}
                    dragging={dragId === t.id}
                  />
                ))}
                {cards.length === 0 && <li className="board-empty">ここにドラッグ</li>}
              </ul>
            </section>
          )
        })}
      </div>
    </div>
  )
}
