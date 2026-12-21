import { useEffect, useMemo, useState } from 'react'
import { CalendarCheck, LayoutGrid, List, Trash2 } from 'lucide-react'
import { useStore, useCategoryMap, useProjectMap, useHiddenProjectIds } from '../store/StoreContext.jsx'
import {
  currentMonth,
  monthLabel,
  addMonth,
  monthGrid,
  todayStr,
  formatMonthDayJP,
  formatWeekdayJP,
  weekStart,
  addDays,
  dateStrInMonth,
  taskConsoleEndDate,
} from '../lib/date.js'
import { getJapaneseHolidays } from '../lib/holidays.js'
import { TASK_DND_TYPE } from '../components/TaskItem.jsx'
import TaskList from '../components/TaskList.jsx'
import DayTimeline from '../components/DayTimeline.jsx'
import { CALENDAR_VIEWS, setCalendarDefaultView, useCalendarDefaultView } from '../lib/calendarView.js'
import ReloadDbButton from '../components/ReloadDbButton.jsx'
import { EmptyState, Segmented } from '../components/ui/controls.jsx'
import { isWaiting } from '../lib/dailyFlow.js'
import { recurringEventsOn } from '../lib/recurringRules.js'
import { dayOffMap, dayOffText } from '../lib/daysOff.js'
import { DayOffButton } from '../components/DayOffPopover.jsx'
import '../styles/daily.css'
import '../styles/daysOff.css'

/** お休みのマス・行に付けるクラス */
function dayOffCls(off) {
  if (!off) return []
  return off.part === 'am' || off.part === 'pm' ? ['day-off', 'day-off-half'] : ['day-off']
}

/** 待ち（相手の返事待ち）のタスクに付ける小さな墨の「待」。 */
function WaitMark({ task }) {
  if (!isWaiting(task)) return null
  return <span className="cal-wait-mark" title={task.waiting_for ? `待ち · ${task.waiting_for}` : '待ち'}>待</span>
}

const LAYOUT_OPTIONS = [
  { id: 'grid', icon: LayoutGrid, title: 'グリッド表示' },
  { id: 'list', icon: List, title: 'リスト表示' },
]

const DOW = ['月', '火', '水', '木', '金']
const bySort = (a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)
const CAL_COL_GAP = 4

function getCalColStep(rowEl) {
  const colW = (rowEl.getBoundingClientRect().width - CAL_COL_GAP * 4) / 5
  return colW + CAL_COL_GAP
}

/** Map pointer position to the weekday date under the cursor (works across week rows). */
function getDateAtPointer(clientX, clientY, gridEl) {
  if (!gridEl) return null
  const rows = gridEl.querySelectorAll('.cal-week-row')
  let bestRow = null
  let bestDist = Infinity
  for (const rowEl of rows) {
    const rect = rowEl.getBoundingClientRect()
    const dist =
      clientY < rect.top ? rect.top - clientY
      : clientY > rect.bottom ? clientY - rect.bottom
      : 0
    if (dist < bestDist) {
      bestDist = dist
      bestRow = rowEl
    }
  }
  if (!bestRow || bestDist > 48) return null
  const rect = bestRow.getBoundingClientRect()
  const colStep = getCalColStep(bestRow)
  const colIdx = Math.max(0, Math.min(4, Math.floor((clientX - rect.left) / colStep)))
  const date = bestRow.querySelectorAll('.cal-cell')[colIdx]?.dataset?.date
  return date || null
}

// Height constants shared between JS and CSS
const CELL_HEAD_H = 26  // px: date number row height
const BAND_H = 20       // px: one band slot (18px bar + 2px gap)

function getTaskColor(t, projMap, catMap) {
  return (
    (t.project_id ? projMap.get(t.project_id)?.color : null) ??
    (t.category_id ? catMap.get(t.category_id)?.color : null) ??
    null
  )
}

/** Project/category tint; DONE uses a lighter alpha of the same color. */
function taskCalStyle(color, status, { borderLeft = true } = {}) {
  if (!color) return undefined
  const done = status === 'DONE'
  const st = { backgroundColor: color + (done ? '22' : '55') }
  if (borderLeft) st.borderLeft = `3px solid ${color}${done ? '66' : ''}`
  return st
}

function priorityCls(t, color) {
  return !color && t.status !== 'DONE' && t.priority ? ` priority-${t.priority}` : ''
}

function weekRows(anchor) {
  const mon = weekStart(anchor)
  return [[0, 1, 2, 3, 4].map((i) => addDays(mon, i))]
}

function twoWeekRows(anchor) {
  const mon = weekStart(anchor)
  return [
    [0, 1, 2, 3, 4].map((i) => addDays(mon, i)),
    [7, 8, 9, 10, 11].map((i) => addDays(mon, i)),
  ]
}

function monthRows(month) {
  const grid = monthGrid(month)
  // Fill leading nulls in first row with actual prev-month dates
  const first = grid[0]
  const firstRealIdx = first.findIndex(Boolean)
  if (firstRealIdx > 0) {
    const firstDate = first[firstRealIdx]
    for (let i = 0; i < firstRealIdx; i++) {
      first[i] = addDays(firstDate, i - firstRealIdx)
    }
  }
  // Slice to Mon–Fri and drop rows that are entirely empty (e.g. Aug when 1st is Sat/Sun)
  return grid
    .map((week) => week.slice(0, 5))
    .filter((week) => week.some(Boolean))
}

// For a row of dates, collect multi-day task bars with slot assignments
// so they can be rendered as a continuous overlay without overlapping.
function computeRowBands(row, tasksByDate) {
  const seen = new Map() // task.id → bar info
  row.forEach((d, colIdx) => {
    if (!d) return
    for (const { task: t, band } of (tasksByDate.get(d) || [])) {
      if (band === 'single') continue
      if (!seen.has(t.id)) {
        seen.set(t.id, { task: t, startCol: colIdx, endCol: colIdx, isBarStart: band === 'start', isBarEnd: band === 'end' })
      } else {
        const e = seen.get(t.id)
        e.endCol = colIdx
        e.isBarEnd = band === 'end'
      }
    }
  })
  const bars = [...seen.values()]
  // Greedy slot assignment: pack bars into minimum rows
  const slotEnds = []
  for (const bar of bars) {
    let slot = slotEnds.findIndex(e => e < bar.startCol)
    if (slot === -1) { slot = slotEnds.length; slotEnds.push(-Infinity) }
    slotEnds[slot] = bar.endCol
    bar.slot = slot
  }
  return { bars, slotCount: slotEnds.length }
}

function CalResizeHandles({ task, showStart, showEnd, onStartResize }) {
  if (!showStart && !showEnd) return null
  return (
    <>
      {showStart && (
        <span
          className="cal-task-resize-handle left"
          onMouseDown={(e) => onStartResize(e, task, 'start')}
        />
      )}
      {showEnd && (
        <span
          className="cal-task-resize-handle right"
          onMouseDown={(e) => onStartResize(e, task, 'end')}
        />
      )}
    </>
  )
}

// 未完了タスク用の削除ボタン（ラベルはボタン内にあるため span で実装）
function CalDeleteButton({ task, onDelete }) {
  if (task.status === 'DONE') return null
  return (
    <span
      role="button"
      tabIndex={-1}
      className="cal-task-del"
      title="削除"
      aria-label="タスクを削除"
      draggable={false}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => { e.stopPropagation(); e.preventDefault(); onDelete(task) }}
    >
      <Trash2 size={11} strokeWidth={2} aria-hidden />
    </span>
  )
}

export default function Calendar({ selected: selectedProp, onSelect, resetKey = 0, projectFilter = 'all', focusTaskId = null, focusNonce = 0 }) {
  const { state, actions } = useStore()
  const catMap = useCategoryMap()
  const projMap = useProjectMap()
  const hiddenIds = useHiddenProjectIds()
  const today = todayStr()
  const viewMode = useCalendarDefaultView()
  const [layoutMode, setLayoutMode] = useState('grid')
  const [month, setMonth] = useState(currentMonth())
  const [anchor, setAnchor] = useState(() => weekStart(today))
  const [localSelected, setLocalSelected] = useState(today)
  const [dragOver, setDragOver] = useState(null)
  const [draggingTaskId, setDraggingTaskId] = useState(null)
  const [resize, setResize] = useState(null)

  const selected = selectedProp !== undefined ? selectedProp : localSelected
  function setSelected(d) {
    setLocalSelected(d)
    onSelect?.(d)
  }

  useEffect(() => {
    if (selectedProp === undefined) return
    setAnchor(weekStart(selectedProp))
    const [y, m] = selectedProp.split('-').map(Number)
    setMonth({ year: y, month: m })
  }, [selectedProp])

  useEffect(() => {
    if (!resetKey) return
    const target = selectedProp ?? today
    setAnchor(weekStart(target))
    const [y, m] = target.split('-').map(Number)
    setMonth({ year: y, month: m })
  }, [resetKey])

  useEffect(() => {
    if (!resize) return
    function onMove(e) {
      setResize((r) => {
        if (!r) return r
        const target = getDateAtPointer(e.clientX, e.clientY, r.gridEl)
        if (!target) return r
        if (r.mode === 'start') {
          const ns = target <= r.origEnd ? target : r.origEnd
          return { ...r, start: ns }
        }
        const ne = target >= r.origStart ? target : r.origStart
        return { ...r, end: ne }
      })
    }
    function onUp() {
      setResize((r) => {
        if (r) actions.setConsoleDateRange(r.id, r.start, r.end)
        return null
      })
      document.documentElement.style.cursor = ''
      document.documentElement.style.userSelect = ''
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
    return () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
  }, [!!resize, resize?.id, actions])

  const effectiveTasks = useMemo(() => {
    if (!resize) return state.tasks
    return state.tasks.map((t) => {
      if (t.id !== resize.id) return t
      return {
        ...t,
        scheduled_date: resize.start,
        console_end_date: resize.end === resize.start ? null : resize.end,
      }
    })
  }, [state.tasks, resize])

  // Expand each task over [scheduled_date .. console_end_date].
  // Each entry carries band position: single / start / mid / end.
  const tasksByDate = useMemo(() => {
    const m = new Map()
    for (const t of effectiveTasks) {
      if (!t.scheduled_date) continue
      if (t.project_id && hiddenIds.has(t.project_id)) continue
      if (projectFilter !== 'all' && t.project_id !== projectFilter) continue
      const start = t.scheduled_date
      const end = t.console_end_date && t.console_end_date >= start ? t.console_end_date : start
      let d = start
      for (let guard = 0; guard < 400 && d <= end; guard++) {
        const band = start === end ? 'single' : d === start ? 'start' : d === end ? 'end' : 'mid'
        const list = m.get(d) || []
        list.push({ task: t, band })
        m.set(d, list)
        d = addDays(d, 1)
      }
    }
    return m
  }, [effectiveTasks, projectFilter, hiddenIds])

  const rows = useMemo(() => {
    if (viewMode === 'day') return []
    if (viewMode === 'week') return weekRows(anchor)
    if (viewMode === 'twoweek') return twoWeekRows(anchor)
    return monthRows(month)
  }, [viewMode, anchor, month])

  const holidayMap = useMemo(() => {
    const years = new Set()
    if (selected) years.add(Number(selected.slice(0, 4)))
    for (const row of rows) for (const d of row) if (d) years.add(Number(d.slice(0, 4)))
    const map = new Map()
    for (const y of years) for (const [d, name] of getJapaneseHolidays(y)) map.set(d, name)
    return map
  }, [rows, selected])

  // お休み（有給など）。タスクではないので tasksByDate とは別に持つ
  const dayOffByDate = useMemo(() => dayOffMap(state.daysOff), [state.daysOff])

  function syncAroundDate(d) {
    setAnchor(weekStart(d))
    const [y, m] = d.split('-').map(Number)
    setMonth({ year: y, month: m })
  }

  function enterDayView(dateStr) {
    setSelected(dateStr)
    syncAroundDate(dateStr)
    setCalendarDefaultView('day')
  }

  function navPrev() {
    if (viewMode === 'day') {
      const d = addDays(selected, -1)
      setSelected(d)
      syncAroundDate(d)
      return
    }
    if (viewMode === 'week' || viewMode === 'twoweek') setAnchor((a) => addDays(a, -7))
    else setMonth((m) => addMonth(m, -1))
  }
  function navNext() {
    if (viewMode === 'day') {
      const d = addDays(selected, 1)
      setSelected(d)
      syncAroundDate(d)
      return
    }
    if (viewMode === 'week' || viewMode === 'twoweek') setAnchor((a) => addDays(a, 7))
    else setMonth((m) => addMonth(m, 1))
  }

  function goToday() {
    setSelected(today)
    syncAroundDate(today)
  }

  function headLabel() {
    if (viewMode === 'day') {
      return `${formatMonthDayJP(selected)}（${formatWeekdayJP(selected)}）`
    }
    if (viewMode === 'month') return monthLabel(month)
    const endDate = addDays(anchor, viewMode === 'week' ? 4 : 11)
    return `${formatMonthDayJP(anchor)}〜${formatMonthDayJP(endDate)}`
  }

  const selectedTasks = useMemo(() => {
    if (!selected) return []
    const covers = (t) => {
      if (!t.scheduled_date) return false
      const end = t.console_end_date && t.console_end_date >= t.scheduled_date
        ? t.console_end_date : t.scheduled_date
      return t.scheduled_date <= selected && selected <= end
    }
    const list = state.tasks
      .filter(covers)
      .filter((t) => !(t.project_id && hiddenIds.has(t.project_id)))
      .filter((t) => projectFilter === 'all' || t.project_id === projectFilter)
    return [
      ...list.filter((t) => t.status === 'TODO').sort(bySort),
      ...list.filter((t) => t.status === 'DONE').sort((a, b) => (a.completed_at || '').localeCompare(b.completed_at || '')),
    ]
  }, [state.tasks, selected, projectFilter, hiddenIds])

  // 定期ルールの「予定」（タスクは作らない）。タスクと同じ絞り込みをかける
  const selectedEvents = useMemo(() => {
    if (!selected) return []
    return recurringEventsOn(state.recurringRules ?? [], selected, state.tasks)
      .filter((e) => !(e.project_id && hiddenIds.has(e.project_id)))
      .filter((e) => projectFilter === 'all' || e.project_id === projectFilter)
  }, [state.recurringRules, state.tasks, selected, projectFilter, hiddenIds])

  function handleDrop(e, dateStr) {
    e.preventDefault()
    const id = e.dataTransfer.getData(TASK_DND_TYPE) || e.dataTransfer.getData('text/plain')
    if (id) actions.moveToDate(id, dateStr)
    setDragOver(null)
    setDraggingTaskId(null)
  }

  function handleTaskDragStart(e, taskId) {
    if (e.target.closest('.cal-task-resize-handle')) {
      e.preventDefault()
      return
    }
    e.stopPropagation()
    e.dataTransfer.setData(TASK_DND_TYPE, taskId)
    e.dataTransfer.setData('text/plain', taskId)
    e.dataTransfer.effectAllowed = 'move'
    setDraggingTaskId(taskId)
  }

  function handleTaskDragEnd() {
    setDraggingTaskId(null)
    setDragOver(null)
  }

  function startResize(e, task, mode) {
    e.preventDefault()
    e.stopPropagation()
    const gridEl = e.currentTarget.closest('.cal-grid-wrapper')
    if (!gridEl) return
    const start = task.scheduled_date
    const end = taskConsoleEndDate(task)
    document.documentElement.style.cursor = 'ew-resize'
    document.documentElement.style.userSelect = 'none'
    setResize({
      id: task.id,
      mode,
      origStart: start,
      origEnd: end,
      start,
      end,
      gridEl,
    })
  }

  const flatDates = useMemo(() => rows.flat().filter(Boolean), [rows])

  return (
    <div className={`cal-root${viewMode === 'day' ? ' cal-root--day' : ''}`}>
      <div className="cal-head">
        <div className="cal-nav">
          <button className="btn btn-sm" onClick={navPrev}>‹</button>
          <div className="m">
            {headLabel()}
            {viewMode === 'day' && holidayMap.get(selected) && (
              <span className="cal-day-holiday">{holidayMap.get(selected)}</span>
            )}
            {viewMode === 'day' && selected && <DayOffButton date={selected} />}
          </div>
          <button className="btn btn-sm" onClick={navNext}>›</button>
          <button type="button" className="btn btn-sm" onClick={goToday} title="今日へ移動">本日へ</button>
          <ReloadDbButton />
        </div>
        <div className="cal-view-toggle">
          <Segmented
            size="sm"
            ariaLabel="表示期間"
            value={viewMode}
            options={CALENDAR_VIEWS}
            onChange={(id) => {
              if (id === 'day') enterDayView(selected || today)
              else setCalendarDefaultView(id)
            }}
          />
          {viewMode !== 'day' && (
            <Segmented
              size="sm"
              ariaLabel="レイアウト"
              value={layoutMode}
              options={LAYOUT_OPTIONS}
              onChange={setLayoutMode}
            />
          )}
        </div>
      </div>

      {viewMode === 'day' ? (
        <DayTimeline
          date={selected}
          tasks={selectedTasks}
          events={selectedEvents}
          defaultProjectId={projectFilter !== 'all' ? projectFilter : null}
        />
      ) : layoutMode === 'grid' ? (
        <div className={`cal-grid-wrapper cal-view-${viewMode}`}>
          {/* Day-of-week header */}
          <div className="cal-dow-row">
            {DOW.map((d) => <div key={d} className="cal-dow">{d}</div>)}
          </div>

          {/* One row per week. Band bars are rendered as an absolutely-positioned
              overlay so they span seamlessly across cell boundaries. */}
          {rows.map((row, rowIdx) => {
            const { bars, slotCount } = computeRowBands(row, tasksByDate)
            // Per-column reserved height: only up to the lowest bar covering that column
            const colBandH = row.map((_, c) => {
              let maxSlot = -1
              for (const b of bars) {
                if (b.startCol <= c && c <= b.endCol && b.slot > maxSlot) maxSlot = b.slot
              }
              return (maxSlot + 1) * BAND_H
            })

            return (
              <div key={rowIdx} className="cal-week-row">
                {row.map((dateStr, colIdx) => {
                  if (!dateStr) return <div key={`e${colIdx}`} className="cal-cell empty-cell" />
                  const singleItems = (tasksByDate.get(dateStr) || []).filter(i => i.band === 'single')
                  const holiday = holidayMap.get(dateStr)
                  const off = dayOffByDate.get(dateStr)
                  const isOutOfMonth = viewMode === 'month' && !dateStrInMonth(dateStr, month)
                  const cls = ['cal-cell']
                  if (dateStr === today) cls.push('today')
                  if (dateStr === selected) cls.push('selected')
                  if (dateStr === dragOver) cls.push('drag-over')
                  if (holiday) cls.push('holiday')
                  cls.push(...dayOffCls(off))
                  if (isOutOfMonth) cls.push('out-of-month')
                  return (
                    <button
                      key={dateStr}
                      data-date={dateStr}
                      className={cls.join(' ')}
                      onClick={() => setSelected(dateStr)}
                      onDoubleClick={() => enterDayView(dateStr)}
                      onDragOver={(e) => { e.preventDefault(); setDragOver(dateStr) }}
                      onDragLeave={() => setDragOver((d) => (d === dateStr ? null : d))}
                      onDrop={(e) => handleDrop(e, dateStr)}
                    >
                      <div className="cal-cell-head">
                        <span className="d">{Number(dateStr.slice(8, 10))}</span>
                        {holiday && <span className="cal-holiday-name">{holiday}</span>}
                        {off && <span className="cal-day-off-name" title={dayOffText(off)}>{dayOffText(off)}</span>}
                      </div>
                      {/* Push single-day tasks below the band overlay */}
                      {/* その日の列を通る帯の最下段までだけ空ける（他の日の帯の分は詰める） */}
                      <div className="cal-task-list" style={colBandH[colIdx] ? { paddingTop: colBandH[colIdx] + 2 } : undefined}>
                        {singleItems.map(({ task: t }) => {
                          const color = getTaskColor(t, projMap, catMap)
                          const isResizing = resize?.id === t.id
                          const cls2 = `cal-task-label cal-task-draggable${draggingTaskId === t.id ? ' dragging' : ''}${isResizing ? ' resizing' : ''}${t.status === 'DONE' ? ' done' : ''}${priorityCls(t, color)}`
                          const st = taskCalStyle(color, t.status)
                          return (
                            <span
                              key={t.id}
                              className={cls2}
                              style={st}
                              title={t.title}
                              draggable
                              onMouseDown={(e) => e.stopPropagation()}
                              onDragStart={(e) => handleTaskDragStart(e, t.id)}
                              onDragEnd={handleTaskDragEnd}
                            >
                              <CalResizeHandles task={t} showStart showEnd onStartResize={startResize} />
                              <WaitMark task={t} />
                              {t.title}
                              <CalDeleteButton task={t} onDelete={actions.deleteTask} />
                            </span>
                          )
                        })}
                      </div>
                    </button>
                  )
                })}

                {/* Overlay: a single DOM element per multi-day task that spans
                    continuously from startCol to endCol across the gap-free overlay. */}
                {bars.length > 0 && (
                  <div className="cal-band-overlay" aria-hidden="true">
                    {bars.map(({ task: t, startCol, endCol, isBarStart, isBarEnd, slot }) => {
                      const color = getTaskColor(t, projMap, catMap)
                      const pcls = priorityCls(t, color)
                      const isResizing = resize?.id === t.id
                      const st = {
                        top: CELL_HEAD_H + slot * BAND_H,
                        left: `calc(${startCol} * var(--cal-col-step))`,
                        width: `calc(${endCol - startCol} * var(--cal-col-step) + var(--cal-col-w))`,
                        borderTopLeftRadius: isBarStart ? 4 : 0,
                        borderBottomLeftRadius: isBarStart ? 4 : 0,
                        borderTopRightRadius: isBarEnd ? 4 : 0,
                        borderBottomRightRadius: isBarEnd ? 4 : 0,
                      }
                      Object.assign(st, taskCalStyle(color, t.status, { borderLeft: isBarStart }) || {})
                      return (
                        <div
                          key={t.id}
                          className={`cal-band-bar cal-task-draggable${draggingTaskId === t.id ? ' dragging' : ''}${isResizing ? ' resizing' : ''}${t.status === 'DONE' ? ' done' : ''}${pcls}`}
                          style={st}
                          title={t.title}
                          draggable
                          onDragStart={(e) => handleTaskDragStart(e, t.id)}
                          onDragEnd={handleTaskDragEnd}
                          onClick={() => setSelected(t.scheduled_date)}
                        >
                          <CalResizeHandles
                            task={t}
                            showStart={isBarStart}
                            showEnd={isBarEnd}
                            onStartResize={startResize}
                          />
                          {/* 前の週から続く帯も、行頭ではタイトルを出す（空の帯に見えないように） */}
                          {(isBarStart || startCol === 0) && <WaitMark task={t} />}
                          {isBarStart || startCol === 0 ? t.title : ''}
                          {isBarEnd && <CalDeleteButton task={t} onDelete={actions.deleteTask} />}
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            )
          })}
        </div>
      ) : (
        // List layout: each day as a full-width row, task names not truncated
        <div className="cal-list">
          {flatDates.map((dateStr) => {
            const tasks = tasksByDate.get(dateStr) || []
            const holiday = holidayMap.get(dateStr)
            const off = dayOffByDate.get(dateStr)
            const cls = ['cal-list-row']
            if (dateStr === today) cls.push('today')
            if (dateStr === selected) cls.push('selected')
            if (dateStr === dragOver) cls.push('drag-over')
            if (holiday) cls.push('holiday')
            cls.push(...dayOffCls(off))
            return (
              <button
                key={dateStr}
                className={cls.join(' ')}
                onClick={() => setSelected(dateStr)}
                onDoubleClick={() => enterDayView(dateStr)}
                onDragOver={(e) => { e.preventDefault(); setDragOver(dateStr) }}
                onDragLeave={() => setDragOver((d) => (d === dateStr ? null : d))}
                onDrop={(e) => handleDrop(e, dateStr)}
              >
                <div className="cal-list-date">
                  <span className="d">{Number(dateStr.slice(8, 10))}</span>
                  <span className="dow">{formatWeekdayJP(dateStr)}</span>
                  {holiday && <span className="cal-holiday-name">{holiday}</span>}
                  {off && <span className="cal-day-off-name" title={dayOffText(off)}>{dayOffText(off)}</span>}
                </div>
                <div className="cal-list-tasks">
                  {tasks.length > 0 ? tasks.map(({ task: t, band }) => {
                    const color = getTaskColor(t, projMap, catMap)
                    const cont = band === 'mid' || band === 'end'
                    const st = taskCalStyle(color, t.status)
                    return (
                      <span
                        key={t.id}
                        className={`cal-task-label cal-task-draggable${draggingTaskId === t.id ? ' dragging' : ''}${cont ? ' cont' : ''}${t.status === 'DONE' ? ' done' : ''}${priorityCls(t, color)}`}
                        style={st}
                        title={t.title}
                        draggable
                        onMouseDown={(e) => e.stopPropagation()}
                        onDragStart={(e) => handleTaskDragStart(e, t.id)}
                        onDragEnd={handleTaskDragEnd}
                      >
                        {!cont && <WaitMark task={t} />}
                        {cont ? `↳ ${t.title}` : t.title}
                        <CalDeleteButton task={t} onDelete={actions.deleteTask} />
                      </span>
                    )
                  }) : <span className="cal-list-empty">—</span>}
                </div>
              </button>
            )
          })}
        </div>
      )}

      {viewMode !== 'day' && selected && (
        <div className="cal-day-list">
          <h3>
            {formatMonthDayJP(selected)}（{formatWeekdayJP(selected)}）
            {holidayMap.get(selected) && <span className="cal-day-holiday">{holidayMap.get(selected)}</span>}
            <DayOffButton date={selected} align="end" />
          </h3>
          {selectedTasks.length > 0
            ? <TaskList tasks={selectedTasks} focusTaskId={focusTaskId} focusNonce={focusNonce} />
            : <EmptyState compact icon={CalendarCheck} title="この日のタスクはありません" />
          }
        </div>
      )}
    </div>
  )
}
