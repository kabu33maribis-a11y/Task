import { useEffect, useMemo, useRef, useState } from 'react'
import { useStore, useVisibleProjects, useHiddenProjectIds } from '../store/StoreContext.jsx'
import { todayStr, formatFullJP, formatConsoleDateRange, taskCoversDate } from '../lib/date.js'
import { TASK_DND_TYPE } from '../components/TaskItem.jsx'
import AddTaskBar from '../components/AddTaskBar.jsx'
import TaskList from '../components/TaskList.jsx'
import { filterVisibleInboxTasks } from '../lib/wbs.js'
import { Inbox as InboxIcon, Play, X } from 'lucide-react'
import { EmptyState } from '../components/ui/controls.jsx'
import {
  isFollowUpDue, isWaiting, nextBusinessDay, overdueTasks, todayPicks, waitingLabel,
} from '../lib/dailyFlow.js'
import { runAppCommand } from '../lib/appCommands.js'
import { formatFollowDate } from '../components/WaitingPopover.jsx'
import '../styles/daily.css'

const PICK_ORDINALS = ['①', '②', '③']

const PRIORITY_ORDER = { high: 0, medium: 1, low: 2 }
const byPriority = (a, b) => {
  const pa = PRIORITY_ORDER[a.priority] ?? 3
  const pb = PRIORITY_ORDER[b.priority] ?? 3
  if (pa !== pb) return pa - pb
  return (a.sort_order ?? 0) - (b.sort_order ?? 0)
}

function LaneAddInput({ projectId, date }) {
  const { actions } = useStore()
  const [title, setTitle] = useState('')
  const inputRef = useRef(null)

  function submit() {
    const t = title.trim()
    if (!t) return
    actions.addTask({
      title: t,
      scheduled_date: date,
      project_id: projectId,
    })
    setTitle('')
    inputRef.current?.focus()
  }

  return (
    <div className="proj-lane-add">
      <span className="plus" aria-hidden>＋</span>
      <input
        ref={inputRef}
        type="text"
        value={title}
        placeholder="タスクを追加"
        onChange={(e) => setTitle(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter') submit()
        }}
      />
      <button
        type="button"
        className="btn btn-sm"
        onClick={submit}
        disabled={!title.trim()}
      >
        追加
      </button>
    </div>
  )
}

/** 「今日の3つ」: ①②③ と完了・ミニ窓で開始。未選択なら段取りへの一行。 */
function TodayPicks({ picks, onToggle, onUnpick }) {
  if (picks.length === 0) {
    return (
      <div className="daily-picks is-empty">
        <span className="daily-picks-empty">今日の3つはまだ決めていません</span>
        <button type="button" className="daily-plan-btn" onClick={() => runAppCommand('morning:open')}>
          段取り
        </button>
      </div>
    )
  }
  return (
    <section className="daily-picks" aria-label="今日の3つ">
      <div className="daily-picks-head">今日の3つ</div>
      <ol className="daily-picks-list">
        {picks.map((t, i) => {
          const done = t.status === 'DONE'
          return (
            <li key={t.id} className={`daily-pick-row${done ? ' is-done' : ''}`}>
              <span className="daily-ordinal" aria-hidden>{PICK_ORDINALS[i]}</span>
              <button
                type="button"
                className={`check ${done ? 'done' : ''}`}
                onClick={() => onToggle(t.id)}
                title={done ? '未完了に戻す' : '完了にする'}
                aria-label={done ? '未完了に戻す' : '完了にする'}
              >
                {done ? '✓' : ''}
              </button>
              <span
                className="daily-pick-title"
                onDoubleClick={() => runAppCommand('task:open', { taskId: t.id })}
                title={t.title}
              >
                {t.title || '(無題)'}
              </span>
              {!done && !isWaiting(t) && (
                <button
                  type="button"
                  className="daily-icon-btn"
                  onClick={() => runAppCommand('focus:start', { taskId: t.id })}
                  title="ミニ窓で開始"
                  aria-label="ミニ窓で開始"
                >
                  <Play size={14} strokeWidth={2} aria-hidden />
                </button>
              )}
              {!done && (
                <button
                  type="button"
                  className="daily-icon-btn daily-pick-x"
                  onClick={() => onUnpick(t.id)}
                  title="今日の3つから外す"
                  aria-label="今日の3つから外す"
                >
                  <X size={13} strokeWidth={2} aria-hidden />
                </button>
              )}
            </li>
          )
        })}
      </ol>
    </section>
  )
}

function afterglowDismissKey(day) {
  return `taskmanager.afterglow.dismissed.${day}`
}

export default function Today({ addBarRef, calendarDate, onResetCalDate, projectFilter = 'all', onOpenLog, focusTaskId = null, focusNonce = 0 }) {
  const { state, actions } = useStore()
  const visibleProjects = useVisibleProjects()
  const hiddenIds = useHiddenProjectIds()
  const today = todayStr()
  const localAddRef = useRef(null)
  const ref = addBarRef ?? localAddRef
  const addDate = calendarDate ?? today
  const viewDate = addDate
  const isViewToday = viewDate === today
  const [dropZone, setDropZone] = useState(null)
  const [selectedOverdue, setSelectedOverdue] = useState(() => new Set())
  const [selectMode, setSelectMode] = useState(false)
  const [afterglowDismissed, setAfterglowDismissed] = useState(() => {
    try {
      return sessionStorage.getItem(afterglowDismissKey(today)) === '1'
    } catch {
      return false
    }
  })
  const prevTodoCountRef = useRef(null)

  const {
    todaysByProject, overdue, inbox, todayTodoCount, todayDoneCount, todayTaskCount,
    picks, followUps, waitingOthers,
  } = useMemo(() => {
    const notHidden = (t) => !(t.project_id && hiddenIds.has(t.project_id))
    const inScope = (t) => notHidden(t) && (projectFilter === 'all' || t.project_id === projectFilter)
    const scoped = state.tasks.filter(inScope)
    // 待ちのタスクは「今日」のレーンと件数から外し、下の フォロー／待ち に出す
    const waitingAll = scoped.filter(isWaiting)
    const followUps = waitingAll
      .filter((t) => isFollowUpDue(t, today))
      .sort((a, b) => a.follow_up_date.localeCompare(b.follow_up_date))
    const waitingOthers = waitingAll
      .filter((t) => !isFollowUpDue(t, today))
      .sort((a, b) => String(a.waiting_since).localeCompare(String(b.waiting_since)))
    const active = scoped.filter((t) => !isWaiting(t))
    const todayAll = active.filter((t) => taskCoversDate(t, today))
    const todayTodoN = todayAll.filter((t) => t.status === 'TODO').length
    const todayDoneN = todayAll.length - todayTodoN
    const todays = isViewToday ? todayAll : active.filter((t) => taskCoversDate(t, viewDate))
    const todoTodays = todays.filter((t) => t.status === 'TODO').sort(byPriority)
    const doneTodays = todays
      .filter((t) => t.status === 'DONE')
      .sort((a, b) => (a.completed_at || '').localeCompare(b.completed_at || ''))

    const allTodays = [...todoTodays, ...doneTodays]
    const byProject = {}
    for (const t of allTodays) {
      const key = t.project_id ?? '__none__'
      if (!byProject[key]) byProject[key] = []
      byProject[key].push(t)
    }

    const overdue = overdueTasks(scoped, today)
    const inbox = filterVisibleInboxTasks(state.tasks, { hiddenIds, projectFilter })
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    // 今日の3つはその日全体の選択なので、プロジェクトの絞り込みには従わない（非表示だけ除く）
    const picks = todayPicks(state.tasks.filter(notHidden), today)

    return {
      todaysByProject: byProject,
      overdue,
      inbox,
      todayTodoCount: todayTodoN,
      todayDoneCount: todayDoneN,
      todayTaskCount: allTodays.length,
      picks,
      followUps,
      waitingOthers,
    }
  }, [state.tasks, today, viewDate, isViewToday, projectFilter, hiddenIds])
  const [waitingOpen, setWaitingOpen] = useState(false)
  // パレット等から待ちタスクを開いたときは、折りたたみを開く
  useEffect(() => {
    if (focusTaskId && waitingOthers.some((t) => t.id === focusTaskId)) setWaitingOpen(true)
  }, [focusTaskId, focusNonce, waitingOthers])

  // Clear stale selections when overdue list changes
  useEffect(() => {
    const ids = new Set(overdue.map((t) => t.id))
    setSelectedOverdue((prev) => {
      const next = new Set([...prev].filter((id) => ids.has(id)))
      return next.size === prev.size ? prev : next
    })
    if (overdue.length === 0) setSelectMode(false)
  }, [overdue])

  // Completion afterglow: fire when today's last TODO becomes done
  const [afterglowPulse, setAfterglowPulse] = useState(false)
  useEffect(() => {
    const prev = prevTodoCountRef.current
    prevTodoCountRef.current = todayTodoCount
    if (prev == null) return
    if (prev > 0 && todayTodoCount === 0 && todayDoneCount > 0) {
      setAfterglowDismissed(false)
      setAfterglowPulse(true)
      try {
        sessionStorage.removeItem(afterglowDismissKey(today))
      } catch { /* ignore */ }
      const t = setTimeout(() => setAfterglowPulse(false), 2400)
      return () => clearTimeout(t)
    }
  }, [todayTodoCount, todayDoneCount, today])

  function makeDropProps(zone, onDrop) {
    return {
      onDragOver: (e) => { e.preventDefault(); setDropZone(zone) },
      onDragLeave: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setDropZone(null) },
      onDrop: (e) => {
        e.preventDefault()
        setDropZone(null)
        const id = e.dataTransfer.getData(TASK_DND_TYPE) || e.dataTransfer.getData('text/plain')
        if (id) onDrop(id)
      },
    }
  }

  function handleProjectDrop(taskId, laneId) {
    const task = state.tasks.find((t) => t.id === taskId)
    if (!task) return
    if (!taskCoversDate(task, viewDate)) actions.moveToDate(taskId, viewDate)
    actions.updateTask(taskId, { project_id: laneId === '__none__' ? null : laneId })
  }

  function toggleOverdueSelect(id) {
    setSelectedOverdue((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function selectAllOverdue() {
    setSelectedOverdue(new Set(overdue.map((t) => t.id)))
  }

  function clearOverdueSelection() {
    setSelectedOverdue(new Set())
  }

  function bulkMoveAllToday() {
    actions.bulkMoveToDate(overdue.map((t) => t.id), today)
    clearOverdueSelection()
    setSelectMode(false)
  }

  function bulkCompleteAll() {
    actions.bulkComplete(overdue.map((t) => t.id))
    clearOverdueSelection()
    setSelectMode(false)
  }

  function bulkMoveSelected() {
    const ids = [...selectedOverdue]
    if (ids.length === 0) return
    actions.bulkMoveToDate(ids, today)
    clearOverdueSelection()
    setSelectMode(false)
  }

  function bulkCompleteSelected() {
    const ids = [...selectedOverdue]
    if (ids.length === 0) return
    actions.bulkComplete(ids)
    clearOverdueSelection()
    setSelectMode(false)
  }

  function dismissAfterglow() {
    setAfterglowDismissed(true)
    setAfterglowPulse(false)
    try {
      sessionStorage.setItem(afterglowDismissKey(today), '1')
    } catch { /* ignore */ }
  }

  const lanes =
    projectFilter === 'all'
      ? [...visibleProjects, { id: '__none__', name: '未分類', color: null }]
      : visibleProjects.filter((p) => p.id === projectFilter)

  const showEmptyGuide = todayTaskCount === 0 && overdue.length === 0
  const showAfterglow = !afterglowDismissed && todayTodoCount === 0 && todayDoneCount > 0
  const selectedCount = selectedOverdue.size

  return (
    <div>
      <div className="daily-today-head">
        <h1
          className={`screen-date${onResetCalDate ? ' clickable' : ''}`}
          onClick={onResetCalDate}
          title={onResetCalDate ? 'カレンダーを今日に戻す' : undefined}
        >
          {formatFullJP(today)}
        </h1>
        <button
          type="button"
          className="daily-plan-btn"
          onClick={() => runAppCommand('morning:open')}
          title="残り・今日・Inbox を振り分ける"
        >
          段取り
        </button>
      </div>

      {isViewToday && (
        <TodayPicks picks={picks} onToggle={(id) => actions.toggleComplete(id)} onUnpick={(id) => actions.togglePick(id)} />
      )}

      <AddTaskBar
        ref={ref}
        defaultDate={addDate}
        categories={state.categories}
        projects={visibleProjects}
        defaultProjectId={projectFilter !== 'all' ? projectFilter : null}
        placeholder="タスクを追加（Shift+Enterで改行）"
        onResetDate={onResetCalDate}
      />

      {showAfterglow && (
        <div className={`afterglow${afterglowPulse ? ' afterglow-pulse' : ''}`} role="status">
          <span className="afterglow-seal" aria-hidden />
          <div className="afterglow-body">
            <div className="afterglow-title">今日の達成</div>
            <div className="afterglow-sub">{todayDoneCount}件を終えました</div>
          </div>
          <div className="afterglow-actions">
            {onOpenLog && (
              <button type="button" className="btn btn-sm btn-primary" onClick={onOpenLog}>
                Logを見る
              </button>
            )}
            <button type="button" className="btn btn-sm" onClick={dismissAfterglow} aria-label="閉じる">
              閉じる
            </button>
          </div>
        </div>
      )}

      {overdue.length > 0 && (
        <div className="callout">
          <div className="callout-head">
            <h4>未完了のタスク（予定日を過ぎています）· {overdue.length}件</h4>
            <div className="callout-bulk">
              {!selectMode ? (
                <>
                  <button type="button" className="btn btn-sm" onClick={bulkMoveAllToday}>
                    全部今日へ
                  </button>
                  <button type="button" className="btn btn-sm" onClick={bulkCompleteAll}>
                    一括完了
                  </button>
                  {overdue.length > 1 && (
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => {
                        setSelectMode(true)
                        selectAllOverdue()
                      }}
                    >
                      選んで移動
                    </button>
                  )}
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={bulkMoveSelected}
                    disabled={selectedCount === 0}
                  >
                    選択を今日へ{selectedCount > 0 ? `（${selectedCount}）` : ''}
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={bulkCompleteSelected}
                    disabled={selectedCount === 0}
                  >
                    選択を完了
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setSelectMode(false)
                      clearOverdueSelection()
                    }}
                  >
                    キャンセル
                  </button>
                </>
              )}
            </div>
          </div>
          {selectMode && (
            <div className="callout-select-bar">
              <button type="button" className="linkish" onClick={selectAllOverdue}>
                すべて選択
              </button>
              <button type="button" className="linkish" onClick={clearOverdueSelection}>
                選択解除
              </button>
            </div>
          )}
          {overdue.map((t) => (
            <div className={`callout-row${selectMode && selectedOverdue.has(t.id) ? ' selected' : ''}`} key={t.id}>
              {selectMode && (
                <label className="callout-check">
                  <input
                    type="checkbox"
                    checked={selectedOverdue.has(t.id)}
                    onChange={() => toggleOverdueSelect(t.id)}
                    aria-label={`${t.title}を選択`}
                  />
                </label>
              )}
              <span className="t">
                {t.title}
                <span className="meta-note"> ・{formatConsoleDateRange(t)}予定</span>
              </span>
              {!selectMode && (
                <span className="callout-actions">
                  <button className="btn btn-sm" onClick={() => actions.toggleComplete(t.id)}>
                    完了
                  </button>
                  <button className="btn btn-sm" onClick={() => actions.moveToDate(t.id, today)}>
                    今日へ移動
                  </button>
                  <button className="btn btn-sm" onClick={() => actions.deleteTask(t)}>
                    削除
                  </button>
                </span>
              )}
            </div>
          ))}
        </div>
      )}

      {followUps.length > 0 && (
        <div className="callout daily-follow-callout">
          <div className="callout-head">
            <h4>フォロー（確認する日が来ています）· {followUps.length}件</h4>
          </div>
          {followUps.map((t) => (
            <div className="callout-row" key={t.id}>
              <span className="t">
                {t.title || '(無題)'}
                <span className="meta-note daily-follow-note">
                  {' '}・{waitingLabel(t, today)} · フォロー {formatFollowDate(t.follow_up_date)}
                </span>
              </span>
              <span className="callout-actions">
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => actions.clearWaiting(t.id)}
                  title="待ちを解除して通常のタスクに戻す"
                >
                  解除
                </button>
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => actions.updateTask(t.id, { follow_up_date: nextBusinessDay(today) })}
                  title={`フォロー日を ${formatFollowDate(nextBusinessDay(today))} にする`}
                >
                  延長
                </button>
                <button type="button" className="btn btn-sm" onClick={() => actions.toggleComplete(t.id)}>
                  完了
                </button>
              </span>
            </div>
          ))}
        </div>
      )}

      <div className="section-title" style={{ marginTop: '4px' }}>{isViewToday ? '本日のタスク' : `${formatFullJP(viewDate)}のタスク`}</div>

      {showEmptyGuide && (
        <div className="empty-guide">
          <p className="empty-guide-lead">{isViewToday ? '今日' : 'この日'}のタスクはまだありません</p>
          <ul className="empty-guide-list">
            <li>上の入力欄から、今日やることを1つ追加してみましょう</li>
            {inbox.length > 0 ? (
              <li>Inboxに{inbox.length}件あります。日付を付けて今日へ移せます</li>
            ) : (
              <li>思いつきは Inbox に置いて、あとから日付を付けられます</li>
            )}
          </ul>
        </div>
      )}

      <div className="proj-lanes">
        {lanes.map((lane) => {
          const tasks = todaysByProject[lane.id] ?? []
          const isOver = dropZone === lane.id
          const color = lane.color || 'var(--sumi-faint)'
          const laneProjectId = lane.id === '__none__' ? null : lane.id
          return (
            <div
              key={lane.id}
              className={`proj-lane${isOver ? ' proj-lane-over' : ''}`}
              style={{ '--lane-color': color }}
              {...makeDropProps(lane.id, (id) => handleProjectDrop(id, lane.id))}
            >
              <div className="proj-lane-head">
                <span
                  className="proj-lane-dot"
                  style={{ background: lane.color || 'var(--sumi-faint)' }}
                />
                <span className="proj-lane-name">{lane.name}</span>
                {tasks.length > 0 && (
                  <span className="proj-lane-count">{tasks.length}</span>
                )}
              </div>
              <div className="proj-lane-body">
                {tasks.length > 0 && (
                  <TaskList tasks={tasks} showStar showDate={false} showProject={false} focusTaskId={focusTaskId} focusNonce={focusNonce} />
                )}
                <LaneAddInput projectId={laneProjectId} date={viewDate} />
              </div>
            </div>
          )
        })}
      </div>

      {waitingOthers.length > 0 && (
        <section className="daily-waiting-section" aria-label="待ち">
          <button
            type="button"
            className="daily-waiting-toggle"
            aria-expanded={waitingOpen}
            onClick={() => setWaitingOpen((o) => !o)}
          >
            <span className="daily-waiting-caret" aria-hidden>{waitingOpen ? '▾' : '▸'}</span>
            待ち（{waitingOthers.length}）
          </button>
          {waitingOpen && (
            <TaskList
              tasks={waitingOthers}
              showProject
              reorderable={false}
              focusTaskId={focusTaskId}
              focusNonce={focusNonce}
            />
          )}
        </section>
      )}

      <div
        className={`drop-zone${dropZone === 'inbox' ? ' drop-zone-over' : ''}`}
        {...makeDropProps('inbox', (id) => actions.moveToDate(id, null))}
      >
        <div className="section-title">Inbox</div>
        {inbox.length > 0 ? (
          <TaskList tasks={inbox} showDateActions focusTaskId={focusTaskId} focusNonce={focusNonce} />
        ) : (
          <EmptyState compact icon={InboxIcon} title="Inboxは空です" hint="日付未定のメモ置き場です" />
        )}
      </div>
    </div>
  )
}
