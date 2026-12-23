import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import {
  Trash2, Plus, FileSpreadsheet, Maximize2, Calendar, CalendarDays, CheckCircle2,
  Lock, Unlock, ChevronsUpDown, ChevronsDownUp, CornerDownRight, X, Filter,
  Pencil, Copy, ClipboardPaste, FileText, ListPlus, Tag, Tags, User, Link2,
  ListIndentIncrease, ListIndentDecrease, Clock, Flag, FlagOff, Milestone, Route,
} from 'lucide-react'
import { useIconMode, useBarLabel } from '../lib/iconMode.js'
import { useToolbarPins } from '../lib/wbsToolbarPins.js'
import WbsOptionsMenu from '../components/WbsOptionsMenu.jsx'
import ReloadDbButton from '../components/ReloadDbButton.jsx'
import { useStore, useProjectMap, useCategoryMap, useVisibleProjects, useHiddenProjectIds } from '../store/StoreContext.jsx'
import {
  buildTree,
  buildProjectTrees,
  buildTaskIndex,
  prevSibling,
  promotedSiblingOrder,
  slotBelowRow,
  flattenVisible,
  filterTreeToRange,
  filterCompletedTree,
  filterTreeToTasks,
  filterTreeByQuery,
  isSelfOrDescendant,
  descendantIds,
  ganttHeadH,
  ganttAxisCellLabels,
  createHourLayout,
  hourXOf,
  hourXToSchedule,
  absoluteMinutesToHourX,
  hourAxisPattern,
  hourSegmentOffset,
} from '../lib/wbs.js'
import { todayStr, addDays, diffDays, formatMonthDayJP, formatWeekdayJP, fromDateStr, deadlineInfo, dateTimeKey, timeToMinutes, minutesToTime, addMinutesToDateTime, toAbsoluteMinutes, TIME_SNAP_MINUTES, DEFAULT_START_TIME, DEFAULT_END_TIME, normalizeTimeStr } from '../lib/date.js'
import { getJapaneseHolidays, monthBusinessDayStats } from '../lib/holidays.js'
import { BREAK_LABEL } from '../lib/workHours.js'
import {
  isWaiting,
  successorIds,
  predecessorIds,
  hasLink,
  wouldCreateCycle,
} from '../lib/dependencies.js'
import { buildGanttDepPaths } from '../lib/ganttDepPath.js'
import { ownTag, tagForWbsRow } from '../lib/tags.js'
import { exportWbsToExcel, exportAllWbsToExcel } from '../lib/exportExcel.js'
import { exportWorkPlanToExcel, exportAllWorkPlanToExcel } from '../lib/exportWorkPlan.js'
import WbsAddTaskDialog from '../components/WbsAddTaskDialog.jsx'
import DatePicker from '../components/DatePicker.jsx'
import TimeInput from '../components/TimeInput.jsx'
import TaskPicker from '../components/TaskPicker.jsx'
import TagPicker from '../components/TagPicker.jsx'
import AssigneePicker from '../components/AssigneePicker.jsx'
import { assigneesOf, assigneeSummary } from '../lib/members.js'
import ExportExcelDialog from '../components/ExportExcelDialog.jsx'
import ScheduleOverviewDialog from '../components/ScheduleOverviewDialog.jsx'
import GanttDayOffCols, { ganttDayOffClass, ganttDayTitle } from '../components/GanttDayOffCols.jsx'
import { dayOffMap } from '../lib/daysOff.js'
import WbsTaskDetail from '../components/WbsTaskDetail.jsx'
import { TASK_DND_TYPE } from '../components/TaskItem.jsx'
import ConfirmDialog from '../components/ConfirmDialog.jsx'
import { criticalPath, dependencyConflicts, planSuccessorShift } from '../lib/schedule.js'
import { collectBaselineEntries, nodeBaseline, baselineSlip, slipLabel, slipSummary, taskBaseline } from '../lib/baseline.js'

const ROW_H = 38 // 行高（左ツリーとガント行で共有）
// これより細い葉バーは、描画幅はそのまま当たり判定だけ広げる（選択・端の伸縮）
// 日表示の1日（34px）や週・月表示の短いバーが対象
const COMPACT_BAR_PX = 40
const DEFAULT_LEFT_W = 340 // 固定タスク列の初期幅
const MIN_LEFT_W = 220
// ガント側に残す幅。これ以外はビュー幅いっぱいまでタスク列を広げられる
const MIN_TRACK_W = 200
const LEFT_W_KEY = 'taskmanager.wbs.leftw'

function readStoredLeftW() {
  const s = Number(localStorage.getItem(LEFT_W_KEY))
  return Number.isFinite(s) && s >= MIN_LEFT_W ? s : DEFAULT_LEFT_W
}

/** ビュー幅から、タスク列を右へ伸ばせる上限を求める */
function maxLeftW(containerW) {
  if (!containerW || containerW <= MIN_LEFT_W) return MIN_LEFT_W
  return Math.max(MIN_LEFT_W, containerW - MIN_TRACK_W)
}

function clampLeftW(w, containerW) {
  return Math.min(maxLeftW(containerW), Math.max(MIN_LEFT_W, w))
}
const SHOW_WEEKENDS_KEY = 'taskmanager.wbs.showWeekends'
const SHOW_WEEKDAYS_KEY = 'taskmanager.wbs.showWeekdays'
const SHOW_COMPLETED_KEY = 'taskmanager.wbs.showCompleted'
const SHOW_DURATION_KEY = 'taskmanager.wbs.showDuration'
const SHOW_BASELINE_KEY = 'taskmanager.wbs.showBaseline'
const SHOW_CRITICAL_KEY = 'taskmanager.wbs.showCritical'
const AXIS_LOCKED_KEY = 'taskmanager.wbs.axisLocked'
const EDIT_MODE_KEY = 'taskmanager.wbs.editMode'
const HOUR_RANGE_DAYS_KEY = 'taskmanager.wbs.hourRangeDays'
const HOUR_RANGE_DAYS_DEFAULT = 3
const HOUR_RANGE_DAYS_MIN = 1
const HOUR_RANGE_DAYS_MAX = 7

/** アイコンモード時はアイコンのみ、通常時はテキストを表示する（名称は親ボタンの title/aria-label で補う） */
function BtnLabel({ icon: Icon, children, size = 14 }) {
  const iconMode = useIconMode()
  return iconMode ? <Icon size={size} strokeWidth={2} aria-hidden /> : children
}

function MenuIcon({ icon: Icon }) {
  return <Icon size={14} strokeWidth={2} aria-hidden />
}

/** sticky タスク列セパレータの右を基準に、contentX を可視トラック上の fraction 位置へ置く */
/** WBS ツリー（プロジェクト行を含む）に taskId のノードがあるか。 */
function treeHasTask(nodes, taskId) {
  for (const n of nodes) {
    if (!n.isProject && n.task.id === taskId) return true
    if (n.children?.length && treeHasTask(n.children, taskId)) return true
  }
  return false
}

function scrollLeftForContentX(el, contentX, leftW, fraction = 0) {
  const trackW = Math.max(0, el.clientWidth - leftW)
  return Math.max(0, contentX - leftW - trackW * fraction)
}

/**
 * ツリー並び替え中、ポインタ直下のタスク行。
 * 日付ヘッダーは sticky で行に重なる。ヘッダー上はスクロール専用にして、
 * 隠れている行へはドロップしない。
 */
function treeRowAtPoint(el, clientX, clientY, headH, rows) {
  if (!el || clientX == null || clientY == null) return null
  const rect = el.getBoundingClientRect()
  if (clientX < rect.left || clientX > rect.right) return null
  if (clientY < rect.top + headH || clientY > rect.bottom) return null
  const y = el.scrollTop + (clientY - rect.top) - headH
  if (y < 0) return null
  const row = rows[Math.floor(y / ROW_H)]
  if (!row || row.kind !== 'node' || row.node?.isProject) return null
  return row.node.task.id
}

/** 表示範囲の上端・下端にポインタがあるときの縦スクロール量（px/frame）。0 ならスクロールしない。 */
function treeDragScrollDelta(clientY, rect, headH) {
  // 上方向は日付ヘッダー（表示中の行より上）に入ったときだけ動かす。
  // 先頭の可視行まで巻き込むと、そこへドロップする前に行が逃げてしまう。
  const topBoundary = rect.top + headH
  if (clientY < topBoundary) {
    const t = Math.min(1, (topBoundary - clientY) / Math.max(48, headH))
    return -Math.round(2 + 12 * t * t)
  }
  const bottomBoundary = rect.bottom - 32
  if (clientY > bottomBoundary) {
    const t = Math.min(1, (clientY - bottomBoundary) / 64)
    return Math.round(2 + 12 * t * t)
  }
  return 0
}

const ZOOMS = {
  hour: { label: '時間', hourW: 28 },
  day: { label: '日', w: 34 },
  week: { label: '週', w: 16 },
  month: { label: '月', w: 7 },
}

function spansOverlap(s1, s2) {
  if (!s1 || !s2) return false
  return dateTimeKey(s2.start, s2.startTime) < dateTimeKey(s1.end, s1.endTime)
}

/** Finish-to-start: drag from a bar's end (or onto a bar's start). */
function resolveLink(dependencies, fromId, fromSide, toId) {
  if (!toId || fromId === toId) return null
  const predecessorId = fromSide === 'end' ? fromId : toId
  const successorId = fromSide === 'end' ? toId : fromId
  if (predecessorId === successorId) return null
  if (hasLink(dependencies, predecessorId, successorId)) return null
  if (wouldCreateCycle(dependencies, predecessorId, successorId)) return null
  return { predecessorId, successorId }
}

function isWeekendDate(str) {
  const dow = fromDateStr(str).getDay()
  return dow === 0 || dow === 6
}

/** Add n weekdays (skip Sat/Sun). n may be negative. */
function addWorkDays(str, n) {
  if (n === 0) return str
  let d = str
  const step = n > 0 ? 1 : -1
  let left = Math.abs(n)
  while (left > 0) {
    d = addDays(d, step)
    if (!isWeekendDate(d)) left -= 1
  }
  return d
}

export default function Wbs({ projectFilter = 'all', focusTaskId = null, focusNonce = 0 }) {
  const projMap = useProjectMap()
  const multi = projectFilter === 'all'
  const project = multi ? null : projMap.get(projectFilter)

  if (!multi && !project) {
    return (
      <div className="wbs-root">
        <p className="empty">プロジェクトが見つかりません。</p>
      </div>
    )
  }

  return (
    <WbsGantt
      project={project}
      multi={multi}
      focusTaskId={focusTaskId}
      focusNonce={focusNonce}
    />
  )
}

function WbsGantt({ project, multi, focusTaskId = null, focusNonce = 0 }) {
  const { state, actions, clipboardTask } = useStore()
  const catMap = useCategoryMap()
  const visibleProjects = useVisibleProjects()
  const hiddenIds = useHiddenProjectIds()
  const iconMode = useIconMode()
  const toolbarPins = useToolbarPins()
  const today = todayStr()
  const [exporting, setExporting] = useState(false)
  const [exportDialogOpen, setExportDialogOpen] = useState(false)
  const [addDialogOpen, setAddDialogOpen] = useState(false)
  const [scheduleOverviewOpen, setScheduleOverviewOpen] = useState(false)

  const scopedTasks = useMemo(
    () => {
      if (!multi) return state.tasks.filter((t) => t.project_id === project.id)
      return state.tasks.filter((t) => !(t.project_id && hiddenIds.has(t.project_id)))
    },
    [state.tasks, multi, project?.id, hiddenIds],
  )

  const hasUnassignedTasks = useMemo(
    () => state.tasks.some((t) => !t.project_id),
    [state.tasks],
  )

  const roots = useMemo(
    () => (multi ? buildProjectTrees(scopedTasks, visibleProjects) : buildTree(scopedTasks)),
    [multi, scopedTasks, visibleProjects],
  )

  const scopeKey = multi ? 'all' : project.id

  const [collapsed, setCollapsed] = useState(() => new Set())
  const [editingId, setEditingId] = useState(null)
  const [addingChildOf, setAddingChildOf] = useState(null) // task id or proj:* id
  const [insertSlot, setInsertSlot] = useState(null) // { afterId, parentId, projectId, beforeId, depth }
  const [datePopover, setDatePopover] = useState(null) // { taskId, x, y }
  const [linkPopover, setLinkPopover] = useState(null) // { taskId, x, y }
  const [tagPopover, setTagPopover] = useState(null) // { taskId, x, y }
  const [assigneePopover, setAssigneePopover] = useState(null) // { taskId, x, y }
  const [bulkPopover, setBulkPopover] = useState(null) // 編集モードの一括設定 { kind: 'tag'|'assignee', x, y }
  const [detailId, setDetailId] = useState(null)
  const [zoom, setZoom] = useState('day')
  const [focusDate, setFocusDate] = useState(() => todayStr())
  const [showWeekends, setShowWeekends] = useState(() => {
    const s = localStorage.getItem(SHOW_WEEKENDS_KEY)
    return s === null ? true : s === '1'
  })
  const [showWeekdays, setShowWeekdays] = useState(() => {
    const s = localStorage.getItem(SHOW_WEEKDAYS_KEY)
    return s === '1'
  })
  const [showCompleted, setShowCompleted] = useState(() => {
    const s = localStorage.getItem(SHOW_COMPLETED_KEY)
    return s === null ? true : s === '1'
  })
  const [showDuration, setShowDuration] = useState(() => localStorage.getItem(SHOW_DURATION_KEY) === '1')
  const [showBaseline, setShowBaseline] = useState(() => localStorage.getItem(SHOW_BASELINE_KEY) !== '0')
  const [baselineConfirm, setBaselineConfirm] = useState(null) // 'save' | 'clear' | null
  const [showCritical, setShowCritical] = useState(() => localStorage.getItem(SHOW_CRITICAL_KEY) === '1')
  const [taskQueryInput, setTaskQueryInput] = useState('')
  const [taskQuery, setTaskQuery] = useState('')
  const [focusTaskIds, setFocusTaskIds] = useState(() => new Set())
  // 入力中は少し待ってから絞り込み（キーストロークごとの再計算を抑える）
  useEffect(() => {
    const t = setTimeout(() => setTaskQuery(taskQueryInput), 250)
    return () => clearTimeout(t)
  }, [taskQueryInput])

  useEffect(() => {
    setFocusTaskIds((prev) => {
      if (prev.size === 0) return prev
      const live = new Set(state.tasks.map((t) => t.id))
      let changed = false
      const next = new Set()
      for (const id of prev) {
        if (live.has(id)) next.add(id)
        else changed = true
      }
      return changed ? next : prev
    })
  }, [state.tasks])
  const [axisLocked, setAxisLocked] = useState(() => localStorage.getItem(AXIS_LOCKED_KEY) === '1')
  const [editMode, setEditMode] = useState(() => localStorage.getItem(EDIT_MODE_KEY) === '1')
  const [hourRangeDays, setHourRangeDays] = useState(() => {
    const n = Number(localStorage.getItem(HOUR_RANGE_DAYS_KEY))
    return n >= HOUR_RANGE_DAYS_MIN && n <= HOUR_RANGE_DAYS_MAX ? n : HOUR_RANGE_DAYS_DEFAULT
  })
  const [drag, setDrag] = useState(null) // {ids, mode, start, end} | {id, mode, start, end}
  const [now, setNow] = useState(() => new Date())
  const [selectedId, setSelectedId] = useState(null)
  const [selectedIds, setSelectedIds] = useState(new Set())

  // 外から（通知・Ctrl+K など）タスクを開いたら、その行が必ず見えるようにしてから選択する。
  // 祖先の折りたたみ・WBS 内検索・タスク絞り込み・完了非表示で隠れていれば解除する。
  // （App 側のプロジェクト絞り込み外のタスクはここでは変えられない）
  const [revealReq, setRevealReq] = useState(null) // { id } — 次の描画で行までスクロール
  useEffect(() => {
    if (!focusTaskId) return
    const byId = new Map(state.tasks.map((t) => [t.id, t]))
    const task = byId.get(focusTaskId)
    if (!task) return

    const openKeys = [`proj:${task.project_id ?? 'unassigned'}`]
    const seen = new Set([task.id])
    for (let cur = task; cur?.parent_id && !seen.has(cur.parent_id); cur = byId.get(cur.parent_id)) {
      seen.add(cur.parent_id)
      openKeys.push(cur.parent_id)
    }
    setCollapsed((prev) => {
      if (!openKeys.some((k) => prev.has(k))) return prev
      const next = new Set(prev)
      for (const k of openKeys) next.delete(k)
      return next
    })

    // プロジェクト絞り込み外・非表示プロジェクトのタスクは、表示条件を触っても出せない
    const inScope = treeHasTask(roots, task.id)
    if (inScope && focusTaskIds.size > 0 && ![...focusTaskIds].some((id) => isSelfOrDescendant(task.id, id, state.tasks))) {
      setFocusTaskIds(new Set())
    }

    const pendingQuery = (taskQueryInput || taskQuery).trim()
    if (inScope && pendingQuery && !treeHasTask(filterTreeByQuery(roots, pendingQuery), task.id)) {
      setTaskQueryInput('')
      setTaskQuery('')
    }

    if (inScope && !showCompleted && !treeHasTask(filterCompletedTree(roots), task.id)) {
      // 一時的に表示するだけ（保存済みの好みは変えない）
      setShowCompleted(true)
    }

    setSelectedId(focusTaskId)
    setDetailId(focusTaskId)
    setRevealReq({ id: focusTaskId })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusTaskId, focusNonce])
  const [hoveredId, setHoveredId] = useState(null)
  const [hoveredLinkId, setHoveredLinkId] = useState(null)
  const [linkDrag, setLinkDrag] = useState(null) // { fromId, fromSide, x1, y1, x2, y2, overId, valid }
  const [treeDragId, setTreeDragId] = useState(null)
  const [treeOverId, setTreeOverId] = useState(null)
  const [leftW, setLeftW] = useState(readStoredLeftW)
  // ウィンドウが狭いときの表示幅とは別に、ユーザーが選んだ幅を覚えておく
  const preferredLeftWRef = useRef(leftW)
  const scrollRef = useRef(null)
  const matrixRef = useRef(null)
  const linkDragRef = useRef(null)
  const dragSeedRef = useRef(null)
  const selectionAnchorRef = useRef(null)
  const [hourNoHScroll, setHourNoHScroll] = useState(false)
  // ガントの表示領域の幅。予定が少なくても日付軸を右端まで埋めるために使う
  const [viewW, setViewW] = useState(0)
  const isHourZoom = zoom === 'hour'
  const [scale, setScale] = useState(1)
  const hourLayout = useMemo(
    () => (isHourZoom ? createHourLayout(ZOOMS.hour.hourW * scale) : null),
    [isHourZoom, scale],
  )
  const hourSegments = useMemo(
    () => (hourLayout ? hourAxisPattern(hourLayout) : []),
    [hourLayout],
  )
  const dayW = isHourZoom ? hourLayout.dayWidth : ZOOMS[zoom].w * scale
  const headH = ganttHeadH(showWeekdays, zoom)

  // Ctrl+スクロールで横方向を拡大縮小（passive:false が必要なため手動で登録）
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return undefined
    const onWheel = (e) => {
      if (!e.ctrlKey && !e.metaKey) return
      e.preventDefault()
      setScale((s) => {
        const next = s * (e.deltaY < 0 ? 1.1 : 1 / 1.1)
        const clamped = Math.min(3, Math.max(0.4, next))
        return Math.abs(clamped - 1) < 0.03 ? 1 : Math.round(clamped * 100) / 100
      })
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  })

  useEffect(() => {
    if (!isHourZoom) return undefined
    setNow(new Date())
    const id = setInterval(() => setNow(new Date()), 30_000)
    return () => clearInterval(id)
  }, [isHourZoom])

  useEffect(() => {
    function clearTreeDrag() {
      setTreeDragId(null)
      setTreeOverId(null)
    }
    document.addEventListener('dragend', clearTreeDrag)
    return () => document.removeEventListener('dragend', clearTreeDrag)
  }, [])

  function canTreeDrop(dragId, targetId) {
    if (!dragId || !targetId || dragId === targetId) return false
    if (isSelfOrDescendant(targetId, dragId, scopedTasks)) return false
    const dragTask = scopedTasks.find((t) => t.id === dragId)
    const targetTask = scopedTasks.find((t) => t.id === targetId)
    if (!dragTask || !targetTask) return false
    return (dragTask.project_id ?? null) === (targetTask.project_id ?? null)
  }

  function commitTreeMove(targetId) {
    if (!canTreeDrop(treeDragId, targetId)) return
    const dragTask = scopedTasks.find((t) => t.id === treeDragId)
    const targetTask = scopedTasks.find((t) => t.id === targetId)
    if (!dragTask || !targetTask) return
    const newParentId = targetTask.parent_id ?? null
    const newProjectId = targetTask.project_id ?? null
    const siblings = scopedTasks
      .filter(
        (t) =>
          t.id !== treeDragId &&
          (t.parent_id ?? null) === newParentId &&
          (t.project_id ?? null) === newProjectId,
      )
      .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    const ids = siblings.map((t) => t.id)
    const to = ids.indexOf(targetId)
    if (to === -1) return
    ids.splice(to, 0, treeDragId)
    const sameGroup =
      (dragTask.parent_id ?? null) === newParentId &&
      (dragTask.project_id ?? null) === newProjectId
    if (sameGroup) actions.reorder(ids)
    else {
      actions.moveInTree(treeDragId, {
        parentId: newParentId,
        projectId: newProjectId,
        orderedIds: ids,
      })
    }
  }

  const itemsByTask = useMemo(() => {
    const map = new Map()
    for (const item of state.checklistItems ?? []) {
      const list = map.get(item.task_id)
      if (list) list.push(item)
      else map.set(item.task_id, [item])
    }
    for (const list of map.values()) list.sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    return map
  }, [state.checklistItems])

  const baseDisplayRoots = useMemo(
    () => (showCompleted ? roots : filterCompletedTree(roots)),
    [roots, showCompleted],
  )

  const focusedRoots = useMemo(
    () => (focusTaskIds.size ? filterTreeToTasks(baseDisplayRoots, focusTaskIds) : baseDisplayRoots),
    [baseDisplayRoots, focusTaskIds],
  )

  const displayRoots = useMemo(() => {
    const q = taskQuery.trim()
    return q ? filterTreeByQuery(focusedRoots, q) : focusedRoots
  }, [focusedRoots, taskQuery])

  // 検索中は折りたたみを無視し、ヒットしたタスクが必ず見えるようにする
  const visible = useMemo(
    () => flattenVisible(displayRoots, taskQuery.trim() ? new Set() : collapsed),
    [displayRoots, collapsed, taskQuery],
  )

  // 日付軸は検索では動かさない。タスク絞り込み中だけ、その範囲に合わせる
  const rangeBasis = useMemo(
    () => flattenVisible(focusTaskIds.size ? focusedRoots : baseDisplayRoots, new Set()),
    [baseDisplayRoots, focusedRoots, focusTaskIds],
  )

  // 該当なし時も縦・横の目盛り行数を維持（検索前の行数、最低12行）
  const emptyPlaceholderCount = Math.max(rangeBasis.length, 12)

  const projectRowIds = useMemo(
    () => displayRoots.filter((n) => n.isProject).map((n) => n.task.id),
    [displayRoots],
  )

  const collapsibleRowIds = useMemo(() => {
    const ids = []
    const walk = (nodes) => {
      for (const n of nodes) {
        if (n.children.length) {
          ids.push(n.task.id)
          walk(n.children)
        }
      }
    }
    walk(displayRoots)
    return ids
  }, [displayRoots])

  const collapseTargetIds = multi ? projectRowIds : collapsibleRowIds

  const slotBelowById = useMemo(() => {
    const map = new Map()
    for (let i = 0; i < visible.length; i++) {
      const slot = slotBelowRow(visible[i], visible[i + 1] ?? null)
      if (slot) map.set(visible[i].task.id, slot)
    }
    return map
  }, [visible])

  useEffect(() => {
    if (!insertSlot) return
    if (!visible.some((n) => n.task.id === insertSlot.afterId)) setInsertSlot(null)
  }, [visible, insertSlot])

  function openInsertBelow(afterId) {
    const slot = slotBelowById.get(afterId)
    if (!slot) return
    setAddingChildOf(null)
    setInsertSlot({ afterId, ...slot })
    const node = visible.find((n) => n.task.id === afterId)
    if (node?.isProject) expand(node.task.id)
  }

  function openAddChild(node) {
    setInsertSlot(null)
    setAddingChildOf(node.task.id)
    expand(node.task.id)
  }

  // 左右で共有する描画行リスト（追加の入力欄も1行として挟む → 左右が常に整列）
  const rows = useMemo(() => {
    const out = []
    for (const node of visible) {
      out.push({ kind: 'node', node })
      if (insertSlot?.afterId === node.task.id) {
        out.push({
          kind: 'add',
          between: true,
          afterId: insertSlot.afterId,
          parentId: insertSlot.parentId,
          projectId: insertSlot.projectId,
          beforeId: insertSlot.beforeId,
          depth: insertSlot.depth,
        })
      } else if (addingChildOf === node.task.id) {
        if (node.isProject) {
          out.push({ kind: 'add', projectId: node.project.id, depth: node.depth + 1 })
        } else {
          out.push({ kind: 'add', parentId: node.task.id, depth: node.depth + 1 })
        }
      }
    }
    return out
  }, [visible, addingChildOf, insertSlot])

  const rowsRef = useRef(rows)
  rowsRef.current = rows
  const headHRef = useRef(headH)
  headHRef.current = headH

  // ネイティブ DnD は overflow 容器を端まで縦スクロールしない。
  // 日付ヘッダーが上端を覆うため、表示中の行より上へドラッグしても一覧が動かない。
  // 一方、横方向はブラウザが左端のドラッグを日付軸のスクロールと誤解してガントがずれる。
  // 並び替え中は scrollLeft を固定し、動かすのは縦だけにする。
  useEffect(() => {
    if (!treeDragId) return undefined
    const el = scrollRef.current
    if (!el) return undefined
    const pointer = { x: null, y: null }
    const lockedLeft = el.scrollLeft
    let raf = 0
    let alive = true

    function pinScrollLeft() {
      if (el.scrollLeft !== lockedLeft) el.scrollLeft = lockedLeft
    }

    function onPointer(e) {
      if (!e.clientX && !e.clientY) return
      pointer.x = e.clientX
      pointer.y = e.clientY
    }

    function tick() {
      if (!alive) return
      pinScrollLeft()
      const { x, y } = pointer
      if (y != null) {
        const rect = el.getBoundingClientRect()
        const dy = treeDragScrollDelta(y, rect, headHRef.current)
        if (dy !== 0) {
          const max = Math.max(0, el.scrollHeight - el.clientHeight)
          const next = Math.max(0, Math.min(max, el.scrollTop + dy))
          if (next !== el.scrollTop) el.scrollTop = next
        }
        const id = treeRowAtPoint(el, x, y, headHRef.current, rowsRef.current)
        if (alive) setTreeOverId((prev) => (prev === id ? prev : id))
      }
      pinScrollLeft()
      if (alive) raf = requestAnimationFrame(tick)
    }

    el.addEventListener('scroll', pinScrollLeft)
    document.addEventListener('dragover', onPointer)
    document.addEventListener('drag', onPointer)
    raf = requestAnimationFrame(tick)
    return () => {
      alive = false
      cancelAnimationFrame(raf)
      el.removeEventListener('scroll', pinScrollLeft)
      document.removeEventListener('dragover', onPointer)
      document.removeEventListener('drag', onPointer)
    }
  }, [treeDragId])

  const overall = useMemo(
    () => roots.reduce(
      (a, n) => ({ done: a.done + n.rollup.done, total: a.total + n.rollup.total }),
      { done: 0, total: 0 },
    ),
    [roots],
  )

  const range = useMemo(() => {
    if (isHourZoom) {
      return {
        start: focusDate,
        end: addDays(focusDate, hourRangeDays - 1),
      }
    }
    let min = null
    let max = null
    for (const node of rangeBasis) {
      if (!node.span) continue
      min = !min || node.span.start < min ? node.span.start : min
      max = !max || node.span.end > max ? node.span.end : max
    }
    if (!min) {
      min = addDays(today, -3)
      max = addDays(today, 21)
    }
    min = min < today ? min : today
    max = max > today ? max : today
    const start = addDays(min, -2)
    let end = addDays(max, 4)
    // 表示領域に余白ができないよう、右端まで日付を延ばす（土日非表示のぶんも見込む）
    const fillCols = dayW > 0 ? Math.ceil(Math.max(0, viewW - leftW) / dayW) + 1 : 0
    const fillDays = showWeekends ? fillCols : Math.ceil((fillCols * 7) / 5) + 2
    const fillEnd = addDays(start, fillDays - 1)
    if (fillEnd > end) end = fillEnd
    return { start, end }
  }, [rangeBasis, today, isHourZoom, focusDate, hourRangeDays, viewW, leftW, dayW, showWeekends])

  const totalDays = diffDays(range.start, range.end) + 1

  const holidayMap = useMemo(() => {
    const years = new Set()
    for (let i = 0; i < totalDays; i++) {
      years.add(Number(addDays(range.start, i).slice(0, 4)))
    }
    const map = new Map()
    for (const y of years) for (const [d, name] of getJapaneseHolidays(y)) map.set(d, name)
    return map
  }, [range.start, totalDays])

  // お休み（有給など）。表示だけで、営業日の計算には使わない
  const dayOffByDate = useMemo(() => dayOffMap(state.daysOff), [state.daysOff])

  const axis = useMemo(() => {
    if (isHourZoom) {
      const days = []
      for (let i = 0; i < totalDays; i++) {
        const d = addDays(range.start, i)
        const [y, m, day] = d.split('-').map(Number)
        const dow = new Date(y, m - 1, day).getDay()
        days.push({
          d,
          dayNum: day,
          month: m,
          dow,
          isToday: d === today,
          isFocus: d === focusDate,
          weekend: dow === 0 || dow === 6,
          holiday: holidayMap.get(d) || null,
          dayOff: dayOffByDate.get(d) || null,
        })
      }
      return { months: [], ticks: days, days, hours: [], hourSegments }
    }
    const months = []
    const ticks = []
    for (let i = 0; i < totalDays; i++) {
      const d = addDays(range.start, i)
      const [y, m, day] = d.split('-').map(Number)
      const dow = new Date(y, m - 1, day).getDay()
      // 本日は土日非表示でも軸に残し、本日ラインを消さない
      if (!showWeekends && (dow === 0 || dow === 6) && d !== today) continue
      const key = `${y}-${m}`
      const last = months[months.length - 1]
      if (last && last.key === key) last.days += 1
      else months.push({ key, label: `${m}月`, days: 1, biz: monthBusinessDayStats(y, m, today) })
      ticks.push({
        d,
        dayNum: day,
        dow,
        isToday: d === today,
        holiday: holidayMap.get(d) || null,
        dayOff: dayOffByDate.get(d) || null,
      })
    }
    return { months, ticks, days: ticks, hours: [] }
  }, [range.start, totalDays, today, showWeekends, holidayMap, dayOffByDate, isHourZoom, focusDate, hourSegments])

  const canvasW = isHourZoom ? totalDays * hourLayout.dayWidth : axis.ticks.length * dayW

  const nowTimeStr = minutesToTime(now.getHours() * 60 + now.getMinutes())
  const showNowLine = isHourZoom && axis.days.some((t) => t.d === today)
  const nowLineX = showNowLine
    ? leftW + hourXOf(today, nowTimeStr, range.start, hourLayout)
    : 0
  // 「現在」バッジが日付ラベルに重なる日は、ラベルをバッジの右へずらす
  const hourDayLabelPad = (dayIdx) => {
    if (!showNowLine) return undefined
    const rel = nowLineX - leftW - dayIdx * hourLayout.dayWidth
    const badgeL = rel - NOW_BADGE_HALF_W
    const badgeR = rel + NOW_BADGE_HALF_W
    if (badgeR <= 0 || badgeL >= HOUR_DAY_LABEL_W) return undefined
    return badgeR + 6
  }

  const colOf = useMemo(() => {
    const map = new Map()
    axis.ticks.forEach((t, i) => map.set(t.d, i))
    return (d) => {
      if (map.has(d)) return map.get(d)
      let cur = d
      for (let g = 0; g < 14; g++) {
        cur = addDays(cur, -1)
        if (map.has(cur)) return map.get(cur)
      }
      cur = d
      for (let g = 0; g < 14; g++) {
        cur = addDays(cur, 1)
        if (map.has(cur)) return map.get(cur)
      }
      return 0
    }
  }, [axis.ticks])

  const showTodayLine = !isHourZoom && axis.ticks.some((t) => t.d === today)
  const todayLineX = showTodayLine ? leftW + colOf(today) * dayW + dayW / 2 : 0

  const xOfSpanStart = (span) => {
    if (isHourZoom) {
      // 3日キャンバス外の座標はクリップ（長いタスクで横スクロールが膨らむのを防ぐ）
      return Math.max(0, Math.min(canvasW, hourXOf(span.start, span.startTime, range.start, hourLayout)))
    }
    return colOf(span.start) * dayW
  }
  const xOfSpanEnd = (span) => {
    if (isHourZoom) {
      return Math.max(0, Math.min(canvasW, hourXOf(span.end, span.endTime, range.start, hourLayout)))
    }
    return (colOf(span.end) + 1) * dayW
  }

  const clampHourScroll = useCallback(() => {
    const el = scrollRef.current
    if (!el || !isHourZoom) return
    const max = Math.max(0, el.scrollWidth - el.clientWidth)
    if (el.scrollLeft > max) el.scrollLeft = max
    if (el.scrollLeft < 0) el.scrollLeft = 0
    setHourNoHScroll(max === 0)
  }, [isHourZoom])

  // 初期表示 & ズーム変更時に今日付近へ横スクロール
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    if (isHourZoom) {
      const now = new Date()
      const scrollDate = focusDate === today ? today : focusDate
      const nowMins = now.getHours() * 60 + now.getMinutes()
      const mins = focusDate === today && nowMins >= 9 * 60 && nowMins < 18 * 60 ? nowMins : 9 * 60
      const x = leftW + hourXOf(scrollDate, minutesToTime(mins), range.start, hourLayout)
      const max = Math.max(0, el.scrollWidth - el.clientWidth)
      el.scrollLeft = Math.min(scrollLeftForContentX(el, x, leftW), max)
      setHourNoHScroll(max === 0)
    } else {
      const todayX = leftW + colOf(today) * dayW
      el.scrollLeft = scrollLeftForContentX(el, todayX, leftW, 0.5)
      setHourNoHScroll(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [zoom, scopeKey, showWeekends, focusDate, leftW])

  useEffect(() => {
    const el = scrollRef.current
    if (!el || !isHourZoom) return
    const onScroll = () => clampHourScroll()
    el.addEventListener('scroll', onScroll, { passive: true })
    const ro = new ResizeObserver(() => clampHourScroll())
    ro.observe(el)
    clampHourScroll()
    return () => {
      el.removeEventListener('scroll', onScroll)
      ro.disconnect()
    }
  }, [isHourZoom, clampHourScroll, canvasW, leftW])

  // ---- 左上コーナー: 縦スクロール中の現在プロジェクトを表示 ----------------
  const [topRowIdx, setTopRowIdx] = useState(0)
  const hasRows = rows.length > 0
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const update = () => setTopRowIdx(Math.max(0, Math.floor(el.scrollTop / ROW_H)))
    el.addEventListener('scroll', update, { passive: true })
    update()
    return () => el.removeEventListener('scroll', update)
  }, [hasRows])
  const cornerProject = useMemo(() => {
    if (!multi) return project
    for (let i = Math.min(topRowIdx, rows.length - 1); i >= 0; i--) {
      const n = rows[i]?.node
      if (n?.isProject) return n.project
    }
    return null
  }, [multi, project, rows, topRowIdx])

  function toggleWeekends() {
    setShowWeekends((prev) => {
      const next = !prev
      localStorage.setItem(SHOW_WEEKENDS_KEY, next ? '1' : '0')
      return next
    })
  }

  function toggleWeekdays() {
    setShowWeekdays((prev) => {
      const next = !prev
      localStorage.setItem(SHOW_WEEKDAYS_KEY, next ? '1' : '0')
      return next
    })
  }

  function toggleCompleted() {
    setShowCompleted((prev) => {
      const next = !prev
      localStorage.setItem(SHOW_COMPLETED_KEY, next ? '1' : '0')
      return next
    })
  }

  function toggleCritical() {
    setShowCritical((prev) => {
      const next = !prev
      localStorage.setItem(SHOW_CRITICAL_KEY, next ? '1' : '0')
      return next
    })
  }

  function toggleBaseline() {
    setShowBaseline((prev) => {
      const next = !prev
      localStorage.setItem(SHOW_BASELINE_KEY, next ? '1' : '0')
      return next
    })
  }

  function toggleDuration() {
    setShowDuration((prev) => {
      const next = !prev
      localStorage.setItem(SHOW_DURATION_KEY, next ? '1' : '0')
      return next
    })
  }

  function toggleAxisLock() {
    setAxisLocked((prev) => {
      const next = !prev
      localStorage.setItem(AXIS_LOCKED_KEY, next ? '1' : '0')
      return next
    })
  }

  function toggleEditMode() {
    const next = !editMode
    localStorage.setItem(EDIT_MODE_KEY, next ? '1' : '0')
    setEditMode(next)
    if (!next) {
      setSelectedIds(new Set())
      setBulkPopover(null)
      return
    }
    if (selectedIds.size === 0 && selectedId) setSelectedIds(new Set([selectedId]))
  }

  function changeHourRangeDays(n) {
    const next = Math.max(HOUR_RANGE_DAYS_MIN, Math.min(HOUR_RANGE_DAYS_MAX, n))
    setHourRangeDays(next)
    localStorage.setItem(HOUR_RANGE_DAYS_KEY, String(next))
  }

  function clearTaskFocus() {
    setFocusTaskIds(new Set())
  }

  /** 指定タスクだけ表示する。同じ対象をもう一度指定したら解除。親なら配下も残す。 */
  function focusTasks(ids) {
    const unique = []
    const seen = new Set()
    for (const id of ids) {
      if (!id || seen.has(id)) continue
      if (!state.tasks.some((t) => t.id === id)) continue
      seen.add(id)
      unique.push(id)
    }
    const rootsOnly = unique.filter(
      (id) => !unique.some((other) => other !== id && isSelfOrDescendant(id, other, state.tasks)),
    )
    if (!rootsOnly.length) {
      clearTaskFocus()
      return
    }
    const same = rootsOnly.length === focusTaskIds.size && rootsOnly.every((id) => focusTaskIds.has(id))
    if (same) {
      clearTaskFocus()
      return
    }
    setFocusTaskIds(new Set(rootsOnly))
    setCollapsed((prev) => {
      const next = new Set(prev)
      for (const id of rootsOnly) {
        next.delete(id)
        for (const childId of descendantIds(id, state.tasks)) next.delete(childId)
        const task = state.tasks.find((t) => t.id === id)
        if (task) next.delete(`proj:${task.project_id ?? 'unassigned'}`)
      }
      return next
    })
  }

  async function handleExport({ kind = 'gantt', projectIds, showWeekends: exportWeekends, showHolidays, range = null }) {
    if (exporting) return
    setExporting(true)
    try {
      const idSet = new Set(projectIds)
      const exportProjects = visibleProjects.filter((p) => idSet.has(p.id))
      const withUnassigned = idSet.has('__unassigned__')

      let projectNodes = buildProjectTrees(
        state.tasks.filter((t) => {
          if (!t.project_id) return withUnassigned
          return idSet.has(t.project_id)
        }),
        exportProjects,
      ).filter(
        (pn) =>
          (pn.project.id == null && withUnassigned) ||
          (pn.project.id != null && idSet.has(pn.project.id)),
      )
      if (range?.start && range?.end) {
        projectNodes = projectNodes.flatMap((pn) => {
          const children = filterTreeToRange(pn.children, range)
          const rollup = children.reduce(
            (a, n) => ({ done: a.done + n.rollup.done, total: a.total + n.rollup.total }),
            { done: 0, total: 0 },
          )
          return rollup.total > 0 ? [{ ...pn, children, rollup }] : []
        })
      }

      const opts = {
        catMap,
        today,
        showWeekends: exportWeekends,
        showHolidays,
        tags: state.tags,
        members: state.members,
        taskAssignees: state.taskAssignees,
        dependencies: state.dependencies,
        timeEntries: state.timeEntries,
        range: range?.start && range?.end ? range : null,
      }
      const plan = kind === 'plan'
      const withTasks = projectNodes.filter((pn) => pn.rollup.total > 0)
      if (withTasks.length === 0) {
        alert(range?.start
          ? '選択した期間に出力できるタスクがありません。'
          : '選択したプロジェクトに出力できるタスクがありません。')
        return
      }
      if (withTasks.length === 1) {
        const pn = withTasks[0]
        await (plan ? exportWorkPlanToExcel : exportWbsToExcel)({
          ...opts,
          project: pn.project,
          roots: pn.children,
        })
      } else {
        await (plan ? exportAllWorkPlanToExcel : exportAllWbsToExcel)({ ...opts, projectNodes: withTasks })
      }
      setExportDialogOpen(false)
    } catch (err) {
      console.error('Excel出力に失敗しました', err)
      alert('Excel出力に失敗しました。時間をおいて再度お試しください。')
    } finally {
      setExporting(false)
    }
  }

  const exportInitialSelectedIds = useMemo(() => {
    if (!multi && project) return [project.id]
    const ids = visibleProjects.map((p) => p.id)
    if (hasUnassignedTasks) ids.push('__unassigned__')
    return ids
  }, [multi, project, visibleProjects, hasUnassignedTasks])

  function collapseAllProjects() {
    setCollapsed(new Set(collapseTargetIds))
  }

  function expandAllProjects() {
    setCollapsed(new Set())
  }

  // ---- タスク列の幅をドラッグで調整 -----------------------------------
  function startColResize(e) {
    e.preventDefault()
    const startX = e.clientX
    const startW = leftW
    document.documentElement.style.cursor = 'col-resize'
    document.documentElement.style.userSelect = 'none'
    let last = startW
    function onMove(ev) {
      const containerW = scrollRef.current?.clientWidth || 0
      last = clampLeftW(startW + (ev.clientX - startX), containerW)
      preferredLeftWRef.current = last
      setLeftW(last)
    }
    function onUp() {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
      document.documentElement.style.cursor = ''
      document.documentElement.style.userSelect = ''
      localStorage.setItem(LEFT_W_KEY, String(preferredLeftWRef.current))
    }
    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
  }

  function toggleCollapse(id) {
    setCollapsed((prev) => {
      const next = new Set(prev)
      next.has(id) ? next.delete(id) : next.add(id)
      return next
    })
  }
  function expand(id) {
    setCollapsed((prev) => {
      if (!prev.has(id)) return prev
      const next = new Set(prev)
      next.delete(id)
      return next
    })
  }

  function scrollToDate(dateStr) {
    const el = scrollRef.current
    if (!el || !dateStr) return
    if (isHourZoom) {
      if (axisLocked) return
      setFocusDate(dateStr)
      return
    }
    const x = leftW + colOf(dateStr) * dayW
    el.scrollTo({ left: scrollLeftForContentX(el, x, leftW), behavior: 'smooth' })
  }

  // ---- 帯ドラッグ（葉タスクのみ） --------------------------------------
  useEffect(() => {
    if (!drag) return
    function onMove(e) {
      if (drag.unit === 'hour') {
        const deltaPx = e.clientX - drag.startX
        setDrag((d) => {
          if (!d || !d.data) return d
          if (d.mode === 'move') {
            const newData = d.data.map((item) => {
              const origStartX = absoluteMinutesToHourX(
                toAbsoluteMinutes(item.origStart, item.origStartTime),
                range.start,
                hourLayout,
              )
              const origEndX = absoluteMinutesToHourX(
                toAbsoluteMinutes(item.origEnd, item.origEndTime),
                range.start,
                hourLayout,
              )
              const ns = hourXToSchedule(origStartX + deltaPx, range.start, hourLayout)
              const ne = hourXToSchedule(origEndX + deltaPx, range.start, hourLayout)
              return {
                ...item,
                start: ns.date,
                startTime: ns.time,
                end: ne.date,
                endTime: ne.time,
              }
            })
            return { ...d, data: newData }
          }
          // start/end リサイズは常に単一タスク（data[0]）のみ対象
          const item = d.data[0]
          const origStartX = absoluteMinutesToHourX(
            toAbsoluteMinutes(item.origStart, item.origStartTime),
            range.start,
            hourLayout,
          )
          const origEndX = absoluteMinutesToHourX(
            toAbsoluteMinutes(item.origEnd, item.origEndTime),
            range.start,
            hourLayout,
          )
          if (d.mode === 'start') {
            const ns = hourXToSchedule(origStartX + deltaPx, range.start, hourLayout)
            const startKey = dateTimeKey(ns.date, ns.time)
            const endKey = dateTimeKey(item.origEnd, item.origEndTime)
            const minEnd = addMinutesToDateTime(item.origEnd, item.origEndTime, -TIME_SNAP_MINUTES)
            const next = startKey >= endKey
              ? { ...item, start: minEnd.date, startTime: minEnd.time, end: item.origEnd, endTime: item.origEndTime }
              : { ...item, start: ns.date, startTime: ns.time, end: item.origEnd, endTime: item.origEndTime }
            return { ...d, data: [next] }
          }
          const ne = hourXToSchedule(origEndX + deltaPx, range.start, hourLayout)
          const startKey = dateTimeKey(item.origStart, item.origStartTime)
          const endKey = dateTimeKey(ne.date, ne.time)
          if (endKey <= startKey) {
            const minEnd = addMinutesToDateTime(item.origStart, item.origStartTime, TIME_SNAP_MINUTES)
            return {
              ...d,
              data: [{ ...item, start: item.origStart, startTime: item.origStartTime, end: minEnd.date, endTime: minEnd.time }],
            }
          }
          return {
            ...d,
            data: [{ ...item, start: item.origStart, startTime: item.origStartTime, end: ne.date, endTime: ne.time }],
          }
        })
        return
      }
      const deltaCols = Math.round((e.clientX - drag.startX) / dayW)
      setDrag((d) => {
        if (!d || !d.data) return d
        if (d.mode === 'move') {
          const newData = d.data.map((item) => ({
            ...item,
            start: showWeekends ? addDays(item.origStart, deltaCols) : addWorkDays(item.origStart, deltaCols),
            end: showWeekends ? addDays(item.origEnd, deltaCols) : addWorkDays(item.origEnd, deltaCols),
          }))
          return { ...d, data: newData }
        }
        // start/end リサイズは常に単一タスク（data[0]）のみ対象
        const item = d.data[0]
        if (d.mode === 'start') {
          const ns = showWeekends ? addDays(item.origStart, deltaCols) : addWorkDays(item.origStart, deltaCols)
          return { ...d, data: [{ ...item, start: ns <= item.origEnd ? ns : item.origEnd, end: item.origEnd }] }
        }
        const ne = showWeekends ? addDays(item.origEnd, deltaCols) : addWorkDays(item.origEnd, deltaCols)
        return { ...d, data: [{ ...item, start: item.origStart, end: ne >= item.origStart ? ne : item.origStart }] }
      })
    }
    function onUp() {
      setDrag((d) => {
        if (d && d.data) {
          if (d.unit === 'hour') {
            d.data.forEach((item) => {
              actions.setTaskSchedule(item.id, item.start, item.end, item.startTime, item.endTime)
            })
          } else {
            d.data.forEach((item) => {
              actions.setTaskDates(item.id, item.start, item.end)
            })
          }
        }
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
  }, [drag, dayW, hourLayout, range.start, actions, showWeekends])

  function startDrag(e, node, mode) {
    // 固定中でも時間軸表示ではバーの移動・伸縮は許可する（軸の照準合わせは scrollToDate 側で防ぐ）
    if (axisLocked && !isHourZoom) return
    e.preventDefault()
    e.stopPropagation()
    document.documentElement.style.cursor = mode === 'move' ? 'grabbing' : 'ew-resize'
    document.documentElement.style.userSelect = 'none'

    // 端のリサイズ（start/end ハンドル）は常に単一タスクのみ。
    // 複数タスクのまとめ移動は本体ドラッグ（move）のときだけ対象にする。
    const sel = dragSeedRef.current ?? selectedIds
    dragSeedRef.current = null
    const dragIds = mode === 'move' && sel.size > 0 && sel.has(node.task.id)
      ? Array.from(sel)
      : [node.task.id]

    const dragData = dragIds.map((id) => {
      const dragNode = rows.find((r) => r.kind === 'node' && r.node?.task.id === id)?.node
      if (!dragNode) return null
      const dragSpan = spanFor(dragNode)
      if (!dragSpan) return null
      return {
        id,
        origStart: dragSpan.start,
        origEnd: dragSpan.end,
        origStartTime: dragSpan.startTime,
        origEndTime: dragSpan.endTime,
        start: dragSpan.start,
        end: dragSpan.end,
        startTime: dragSpan.startTime,
        endTime: dragSpan.endTime,
      }
    }).filter(Boolean)

    if (dragData.length === 0) return
    if (isHourZoom) {
      setDrag({
        ids: dragIds,
        data: dragData,
        mode,
        unit: 'hour',
        startX: e.clientX,
      })
      return
    }
    setDrag({
      ids: dragIds,
      data: dragData,
      mode,
      unit: 'day',
      startX: e.clientX,
    })
  }

  function startLinkDrag(e, node, side) {
    e.preventDefault()
    e.stopPropagation()
    const i = rows.findIndex((row) => row.kind === 'node' && row.node?.task.id === node.task.id)
    if (i < 0) return
    const span = spanFor(node)
    if (!span) return
    const x = side === 'end' ? xOfSpanEnd(span) : xOfSpanStart(span)
    const y = i * ROW_H + ROW_H / 2
    const next = {
      fromId: node.task.id,
      fromSide: side,
      x1: x,
      y1: y,
      x2: x,
      y2: y,
      overId: null,
      valid: false,
    }
    document.documentElement.style.cursor = 'crosshair'
    document.documentElement.style.userSelect = 'none'
    setSelectedId(node.task.id)
    linkDragRef.current = next
    setLinkDrag(next)
  }

  function spanFor(node) {
    if (drag && drag.data) {
      const dragItem = drag.data.find((item) => item.id === node.task.id)
      if (dragItem) {
        return {
          start: dragItem.start,
          end: dragItem.end,
          startTime: dragItem.startTime ?? node.span?.startTime,
          endTime: dragItem.endTime ?? node.span?.endTime,
        }
      }
    }
    return node.span
  }

  const closeDetail = useCallback(() => setDetailId(null), [])

  function openDatePopover(taskId, rect) {
    setDatePopover({ taskId, x: rect.right, y: rect.bottom })
  }

  function openLinkPopover(taskId, rect) {
    setLinkPopover({ taskId, x: Math.max(8, rect.right - 400), y: rect.bottom + 4 })
  }

  function openTagPopover(taskId, rect) {
    setTagPopover({ taskId, x: Math.max(8, rect.right - 220), y: rect.bottom + 4 })
  }

  function openBulkPopover(kind, el) {
    const rect = el.getBoundingClientRect()
    setBulkPopover((cur) => (cur?.kind === kind ? null : { kind, x: Math.max(8, rect.left), y: rect.bottom + 4 }))
  }

  function openAssigneePopover(taskId, rect) {
    setAssigneePopover({ taskId, x: Math.max(8, rect.right - 220), y: rect.bottom + 4 })
  }

  const depLinks = useMemo(() => {
    const deps = state.dependencies ?? []
    if (!deps.length) return []
    const indexById = new Map()
    rows.forEach((row, i) => {
      if (row.kind === 'node' && row.node && !row.node.isProject) {
        indexById.set(row.node.task.id, i)
      }
    })
    const raw = []
    for (const dep of deps) {
      const i1 = indexById.get(dep.predecessor_id)
      const i2 = indexById.get(dep.successor_id)
      if (i1 == null || i2 == null) continue
      const n1 = rows[i1].node
      const n2 = rows[i2].node
      const s1 = spanFor(n1)
      const s2 = spanFor(n2)
      if (!s1 || !s2) continue
      raw.push({
        id: dep.id,
        predecessorId: dep.predecessor_id,
        successorId: dep.successor_id,
        x1: xOfSpanEnd(s1),
        y1: i1 * ROW_H + ROW_H / 2,
        x2: xOfSpanStart(s2),
        y2: i2 * ROW_H + ROW_H / 2,
        overlap: spansOverlap(s1, s2),
      })
    }
    return buildGanttDepPaths(raw, { rowH: ROW_H, maxX: canvasW })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, state.dependencies, drag, dayW, hourLayout, colOf, canvasW, isHourZoom, range.start])

  const linkPreview = useMemo(() => {
    if (!linkDrag) return null
    const resolved = linkDrag.overId && linkDrag.valid
      ? resolveLink(state.dependencies, linkDrag.fromId, linkDrag.fromSide, linkDrag.overId)
      : null
    if (resolved) {
      const indexById = new Map()
      rows.forEach((row, i) => {
        if (row.kind === 'node' && row.node && !row.node.isProject) {
          indexById.set(row.node.task.id, i)
        }
      })
      const i1 = indexById.get(resolved.predecessorId)
      const i2 = indexById.get(resolved.successorId)
      if (i1 != null && i2 != null) {
        const n1 = rows[i1].node
        const n2 = rows[i2].node
        const s1 = spanFor(n1)
        const s2 = spanFor(n2)
        if (s1 && s2) {
          const built = buildGanttDepPaths(
            [{
              id: 'preview',
              predecessorId: resolved.predecessorId,
              successorId: resolved.successorId,
              x1: xOfSpanEnd(s1),
              y1: i1 * ROW_H + ROW_H / 2,
              x2: xOfSpanStart(s2),
              y2: i2 * ROW_H + ROW_H / 2,
              overlap: spansOverlap(s1, s2),
            }],
            { rowH: ROW_H, maxX: canvasW },
          )
          if (built[0]) return { d: built[0].d, snapped: true }
        }
      }
    }
    return { d: `M ${linkDrag.x1} ${linkDrag.y1} L ${linkDrag.x2} ${linkDrag.y2}`, snapped: false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkDrag, rows, state.dependencies, drag, dayW, hourLayout, colOf, canvasW, isHourZoom, range.start])

  useEffect(() => {
    linkDragRef.current = linkDrag
  }, [linkDrag])

  useEffect(() => {
    if (!linkDrag) return
    const fromId = linkDrag.fromId

    function canvasPoint(e) {
      const el = matrixRef.current
      if (!el) return { x: 0, y: 0 }
      const r = el.getBoundingClientRect()
      return { x: e.clientX - r.left - leftW, y: e.clientY - r.top - headH }
    }

    function hitTask(e) {
      const el = document.elementFromPoint(e.clientX, e.clientY)
      const taskEl = el?.closest?.('[data-gantt-task]')
      const id = taskEl?.getAttribute('data-gantt-task')
      if (!id || id === fromId) return null
      return id
    }

    function onMove(e) {
      const d = linkDragRef.current
      if (!d) return
      const p = canvasPoint(e)
      const overId = hitTask(e)
      const valid = !!resolveLink(state.dependencies, d.fromId, d.fromSide, overId)
      setLinkDrag((prev) => (prev ? { ...prev, x2: p.x, y2: p.y, overId, valid } : prev))
    }

    function onUp(e) {
      const d = linkDragRef.current
      if (d) {
        const overId = hitTask(e)
        const resolved = resolveLink(state.dependencies, d.fromId, d.fromSide, overId)
        if (resolved) actions.addDependency(resolved.predecessorId, resolved.successorId)
      }
      setLinkDrag(null)
      document.documentElement.style.cursor = ''
      document.documentElement.style.userSelect = ''
    }

    document.addEventListener('mousemove', onMove)
    document.addEventListener('mouseup', onUp)
    return () => {
      document.removeEventListener('mousemove', onMove)
      document.removeEventListener('mouseup', onUp)
    }
  }, [linkDrag?.fromId, linkDrag?.fromSide, leftW, headH, actions, state.dependencies])

  useEffect(() => {
    if (!selectedId && !linkDrag) return
    function onKey(e) {
      if (datePopover || linkPopover || tagPopover || assigneePopover || bulkPopover || editingId) return
      if (e.key === 'Escape') {
        if (linkDragRef.current) {
          setLinkDrag(null)
          document.documentElement.style.cursor = ''
          document.documentElement.style.userSelect = ''
          return
        }
        setSelectedId(null)
        setSelectedIds(new Set())
        selectionAnchorRef.current = null
        return
      }
      if (!selectedId || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return
      if (e.target?.closest?.('input, textarea, [contenteditable="true"]')) return
      const task = scopedTasks.find((t) => t.id === selectedId)
      if (!task) return
      e.preventDefault()
      if (e.key === 'ArrowRight') {
        const prev = prevSibling(task, scopedTasks)
        if (prev) {
          actions.setTaskParent(task.id, prev.id)
          expand(prev.id)
        }
      } else if (task.parent_id != null) {
        const move = promotedSiblingOrder(scopedTasks, task)
        if (move) actions.moveInTree(task.id, move)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [selectedId, linkDrag, datePopover, linkPopover, tagPopover, assigneePopover, bulkPopover, editingId, scopedTasks, actions])

  useEffect(() => {
    if (!selectedId) return
    const visible = rows.some(
      (row) => row.kind === 'node' && row.node && !row.node.isProject && row.node.task.id === selectedId,
    )
    if (!visible) setSelectedId(null)
  }, [rows, selectedId])

  // 外から開いたタスクの行を縦スクロールで画面内に入れ、バーの日付へ横スクロールする
  useEffect(() => {
    if (!revealReq) return
    setRevealReq(null)
    const idx = rows.findIndex(
      (row) => row.kind === 'node' && row.node && !row.node.isProject && row.node.task.id === revealReq.id,
    )
    const el = scrollRef.current
    if (idx < 0 || !el) return
    const top = headH + idx * ROW_H
    const viewTop = el.scrollTop + headH
    const viewBottom = el.scrollTop + el.clientHeight
    if (top < viewTop || top + ROW_H > viewBottom) {
      const body = Math.max(ROW_H, el.clientHeight - headH)
      el.scrollTop = Math.max(0, top - headH - (body - ROW_H) / 2)
    }
    const node = rows[idx].node
    const start = node.span?.start ?? node.task.start_date ?? node.task.scheduled_date
    if (start) scrollToDate(start)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [revealReq, rows])

  useEffect(() => {
    if (selectedIds.size === 0) return
    const visibleIds = new Set(
      rows
        .filter((row) => row.kind === 'node' && row.node && !row.node.isProject)
        .map((row) => row.node.task.id),
    )
    setSelectedIds((prev) => {
      const next = new Set([...prev].filter((id) => visibleIds.has(id)))
      return next.size === prev.size ? prev : next
    })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows])

  function clearTaskSelect() {
    setSelectedId(null)
    setSelectedIds(new Set())
    selectionAnchorRef.current = null
  }

  /** 表示中の非プロジェクト行のタスクID（上から順）。Shift範囲選択の基準。 */
  function selectableTaskIds() {
    return rows
      .filter((row) => row.kind === 'node' && row.node && !row.node.isProject)
      .map((row) => row.node.task.id)
  }

  function rangeSelectIds(fromId, toId) {
    const ids = selectableTaskIds()
    const a = ids.indexOf(fromId)
    const b = ids.indexOf(toId)
    if (a < 0 || b < 0) return new Set([toId])
    const [lo, hi] = a < b ? [a, b] : [b, a]
    return new Set(ids.slice(lo, hi + 1))
  }

  function applySingleSelect(id) {
    const next = new Set([id])
    setSelectedId(id)
    setSelectedIds(next)
    selectionAnchorRef.current = id
    dragSeedRef.current = next
  }

  /** 編集モード中の選択。ガントバーからは fromBar、チェックボックスからは toggle。 */
  function selectTask(id, e) {
    const withCtrl = !!(e && (e.ctrlKey || e.metaKey))
    const withShift = !!(e && e.shiftKey)
    const toggle = !!(e && e.toggle)
    if (e?.keepIfSelected && (selectedIds.has(id) || selectedId === id)) {
      setSelectedId(id)
      selectionAnchorRef.current = id
      return
    }
    if (!editMode || (!withCtrl && !withShift && !toggle)) {
      if (editMode && e?.fromBar && selectedIds.has(id) && selectedIds.size > 1) {
        setSelectedId(id)
        selectionAnchorRef.current = id
        dragSeedRef.current = new Set(selectedIds)
        return
      }
      applySingleSelect(id)
      return
    }
    if (withShift) {
      const anchor = selectionAnchorRef.current ?? selectedId
      if (!anchor) {
        applySingleSelect(id)
        return
      }
      const range = rangeSelectIds(anchor, id)
      const next = new Set(selectedIds)
      if (selectedId) next.add(selectedId)
      for (const rid of range) next.add(rid)
      setSelectedId(id)
      setSelectedIds(next)
      dragSeedRef.current = next
      return
    }
    const next = new Set(selectedIds)
    if (next.size === 0 && selectedId && selectedId !== id) next.add(selectedId)
    if (next.has(id)) {
      next.delete(id)
      setSelectedIds(next)
      dragSeedRef.current = next
      if (selectedId === id) {
        const rest = [...next]
        setSelectedId(rest.length ? rest[rest.length - 1] : null)
      }
      return false
    }
    next.add(id)
    setSelectedId(id)
    selectionAnchorRef.current = id
    setSelectedIds(next)
    dragSeedRef.current = next
  }

  function currentSelectionIds() {
    const ids = selectableTaskIds()
    const set = new Set(selectedIds)
    if (selectedId) set.add(selectedId)
    const ordered = ids.filter((id) => set.has(id))
    for (const id of set) {
      if (!ordered.includes(id)) ordered.push(id)
    }
    return ordered
  }

  function selectedTasksInOrder() {
    return currentSelectionIds()
      .map((id) => scopedTasks.find((t) => t.id === id))
      .filter(Boolean)
  }

  function copySelection() {
    const tasks = selectedTasksInOrder()
    if (!tasks.length) return
    actions.copyTasks(tasks)
  }

  function pasteSelection() {
    const ordered = selectedTasksInOrder()
    const anchor = ordered.length
      ? ordered[ordered.length - 1]
      : (selectedId ? scopedTasks.find((t) => t.id === selectedId) : null)
    const newIds = actions.pasteCopiedTasks(anchor ?? null)
    if (newIds?.length) {
      setSelectedIds(new Set(newIds))
      setSelectedId(newIds[newIds.length - 1])
      selectionAnchorRef.current = newIds[0]
    }
  }

  function deleteSelection() {
    const tasks = selectedTasksInOrder()
    if (!tasks.length) return
    actions.deleteTasks(tasks)
    setSelectedIds(new Set())
    setSelectedId(null)
    selectionAnchorRef.current = null
  }

  useEffect(() => {
    if (!editMode) return undefined
    function onKey(e) {
      if (datePopover || linkPopover || tagPopover || assigneePopover || bulkPopover || editingId || addDialogOpen) return
      if (e.target?.closest?.('input, textarea, [contenteditable="true"]')) return
      const mod = e.ctrlKey || e.metaKey
      const key = e.key.toLowerCase()
      if (mod && key === 'c') {
        if (currentSelectionIds().length === 0) return
        e.preventDefault()
        copySelection()
        return
      }
      if (mod && key === 'v') {
        if (!clipboardTask) return
        e.preventDefault()
        pasteSelection()
        return
      }
      if (mod && key === 'a') {
        e.preventDefault()
        const ids = selectableTaskIds()
        setSelectedIds(new Set(ids))
        if (ids.length) {
          setSelectedId(ids[ids.length - 1])
          selectionAnchorRef.current = ids[0]
        }
        return
      }
      if (e.key === 'Delete') {
        if (currentSelectionIds().length === 0) return
        e.preventDefault()
        deleteSelection()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  })

  function onDepHover(id) {
    setHoveredId(id)
  }

  const popTask = datePopover && scopedTasks.find((t) => t.id === datePopover.taskId)
  const hasContent = multi ? visibleProjects.length > 0 : roots.length > 0

  // ウィンドウ幅に合わせて表示だけ縮め、保存した希望幅は残す
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const apply = () => {
      setLeftW(clampLeftW(preferredLeftWRef.current, el.clientWidth))
      setViewW(el.clientWidth)
    }
    apply()
    const ro = new ResizeObserver(apply)
    ro.observe(el)
    return () => ro.disconnect()
  }, [hasContent])
  const selectionIds = currentSelectionIds()
  const selectionCount = editMode ? selectionIds.length : 0
  const clipCount = clipboardTask?.bundle?.items?.length ?? (clipboardTask ? 1 : 0)
  const focusChipTasks = []
  if (focusTaskIds.size > 0) {
    const byId = new Map(state.tasks.map((t) => [t.id, t]))
    for (const id of focusTaskIds) {
      const task = byId.get(id)
      if (task) focusChipTasks.push(task)
    }
  }
  const focusChipText = focusChipTasks.length <= 1
    ? (focusChipTasks[0]?.title || 'タスク')
    : `${focusChipTasks.length}件`
  const focusChipTitle = focusChipTasks.map((t) => t.title || '(無題)').join('、')
  const sameSelectionFocused = selectionIds.length > 0
    && selectionIds.length === focusTaskIds.size
    && selectionIds.every((id) => focusTaskIds.has(id))
  function focusIdsFor(taskId) {
    const inSelection = selectedIds.has(taskId) || selectedId === taskId
    if (editMode && inSelection && selectionIds.length > 1) return selectionIds
    return [taskId]
  }
  function focusMenuLabelFor(taskId) {
    const ids = focusIdsFor(taskId)
    const same = ids.length === focusTaskIds.size && ids.every((id) => focusTaskIds.has(id))
    if (same) return '絞り込みを解除'
    return ids.length > 1 ? `選択に絞る（${ids.length}件）` : 'このタスクに絞る'
  }
  const emptyRowsMessage = taskQuery.trim()
    ? '該当するタスクがありません。'
    : focusTaskIds.size > 0
      ? '絞り込みに該当するタスクがありません。'
      : !showCompleted && overall.total > 0
        ? '完了タスクのみです。「表示」メニューの「完了」をONにすると表示できます。'
        : 'タスクはまだありません。プロジェクト行の「＋子」または「タスクを追加」ボタンから追加してください。'

  const [hoverColDate, setHoverColDate] = useState(null)
  function onMatrixMouseMove(e) {
    const rect = matrixRef.current?.getBoundingClientRect()
    if (!rect) return
    const x = e.clientX - rect.left - leftW
    if (x < 0 || x >= canvasW) {
      if (hoverColDate) setHoverColDate(null)
      return
    }
    const d = axis.days[Math.floor(x / dayW)]?.d ?? null
    if (d !== hoverColDate) setHoverColDate(d)
  }
  function onMatrixMouseLeave() {
    if (hoverColDate) setHoverColDate(null)
  }

  const taskIndex = useMemo(
    () => buildTaskIndex(state.tasks, state.projects),
    [state.tasks, state.projects],
  )

  // ---- 日程（クリティカルパス・依存の重なり）
  const schedule = useMemo(() => {
    const spans = new Map()
    const items = []
    const movable = new Set()
    const doneIds = new Set()
    const depIds = new Set()
    for (const d of state.dependencies ?? []) {
      depIds.add(d.predecessor_id)
      depIds.add(d.successor_id)
    }
    const walk = (nodes) => {
      for (const n of nodes ?? []) {
        if (!n.isProject && n.span?.start && n.span?.end) {
          spans.set(n.task.id, { start: n.span.start, end: n.span.end })
          if (n.allDone) doneIds.add(n.task.id)
          if (n.isLeaf && (n.task.start_date || n.task.scheduled_date)) movable.add(n.task.id) // 単日は end_date が null
          if (!n.allDone && (n.isLeaf || depIds.has(n.task.id))) {
            items.push({ id: n.task.id, start: n.span.start, end: n.span.end, projectId: n.task.project_id ?? null })
          }
        }
        walk(n.children)
      }
    }
    walk(roots)
    const conflicts = dependencyConflicts(state.dependencies, spans, doneIds)
    return { spans, items, movable, doneIds, conflicts }
  }, [roots, state.dependencies])
  const critical = useMemo(
    () => (showCritical ? criticalPath({ items: schedule.items, dependencies: state.dependencies }) : null),
    [showCritical, schedule.items, state.dependencies],
  )
  const shiftPlan = useMemo(
    () =>
      schedule.conflicts.length
        ? planSuccessorShift({
            spans: schedule.spans,
            dependencies: state.dependencies,
            movable: schedule.movable,
            doneIds: schedule.doneIds,
            from: [...new Set(schedule.conflicts.map((c) => c.predecessorId))],
          })
        : [],
    [schedule, state.dependencies],
  )

  // ---- ベースライン（計画の固定）
  const baselineScope = useMemo(
    () => (multi ? roots.filter((n) => n.isProject).map((n) => n.project.id ?? null) : [project.id]),
    [multi, roots, project?.id],
  )
  const baselineEntries = useMemo(() => collectBaselineEntries(roots), [roots])
  const hasBaseline = useMemo(() => scopedTasks.some((t) => taskBaseline(t)), [scopedTasks])
  const baselineAt = useMemo(() => {
    const scope = new Set(baselineScope)
    const stamps = state.projects.filter((p) => scope.has(p.id) && p.baseline_at).map((p) => p.baseline_at)
    if (!stamps.length) return ''
    const latest = stamps.sort().at(-1)
    const d = new Date(latest)
    return `${d.getMonth() + 1}/${d.getDate()} 保存`
  }, [baselineScope, state.projects])
  const slip = useMemo(() => (showBaseline && hasBaseline ? slipSummary(roots) : null), [showBaseline, hasBaseline, roots])

  function saveBaselineNow() {
    actions.saveBaseline(baselineScope, baselineEntries)
    if (!showBaseline) toggleBaseline()
    setBaselineConfirm(null)
  }

  // 表示オプション。ピン留めした項目はツールバーにも出し、全項目は「表示」メニューから操作できる
  const optionItems = [
    {
      id: 'weekends', group: 'view', kind: 'toggle', label: '土日', icon: Calendar,
      hint: '土日の列を表示', on: showWeekends, onClick: toggleWeekends,
      title: showWeekends ? '土日を非表示にする' : '土日を表示する',
    },
    {
      id: 'weekdays', group: 'view', kind: 'toggle', label: '曜日', icon: CalendarDays,
      hint: '日付の下に曜日を表示', on: showWeekdays, onClick: toggleWeekdays,
      title: showWeekdays ? '曜日を非表示にする' : '曜日を表示する',
    },
    {
      id: 'completed', group: 'view', kind: 'toggle', label: '完了', icon: CheckCircle2,
      hint: '完了したタスクを表示', on: showCompleted, onClick: toggleCompleted,
      title: showCompleted ? '完了タスクを非表示にする' : '完了タスクを表示する',
    },
    {
      id: 'duration', group: 'view', kind: 'toggle', label: '時間', icon: Clock,
      hint: 'バーの右に所要時間を表示', on: showDuration, onClick: toggleDuration,
      title: showDuration ? '所要時間を非表示にする' : '所要時間を表示する',
    },
    {
      id: 'baseline', group: 'view', kind: 'toggle', label: '計画線', icon: Milestone,
      hint: baselineAt ? `ベースライン（${baselineAt}）を細線で表示` : 'ベースラインを保存すると表示できます',
      on: showBaseline && hasBaseline, onClick: toggleBaseline, disabled: !hasBaseline,
      title: showBaseline ? 'ベースラインを非表示にする' : 'ベースラインを表示する',
    },
    {
      id: 'critical', group: 'view', kind: 'toggle', label: 'クリティカル', icon: Route,
      hint: '遅れると全体が遅れる作業を朱で表示', on: showCritical, onClick: toggleCritical,
      title: showCritical ? 'クリティカルパスを非表示にする' : 'クリティカルパスを表示する',
    },
    {
      id: 'focus', group: 'mode', kind: 'toggle', label: '絞る', icon: Filter,
      hint: '選択したタスクだけ表示', ariaLabel: '絞る',
      on: focusTaskIds.size > 0,
      disabled: focusTaskIds.size === 0 && selectionIds.length === 0,
      onClick: () => {
        if (selectionIds.length) focusTasks(selectionIds)
        else clearTaskFocus()
      },
      title: sameSelectionFocused || (focusTaskIds.size > 0 && selectionIds.length === 0)
        ? '絞り込みを解除'
        : '選択したタスクだけ表示（親なら配下も表示）',
    },
    {
      id: 'edit', group: 'mode', kind: 'toggle', label: '編集', icon: Pencil, ariaLabel: '編集モード',
      hint: '複数選択してコピー・貼り付け・削除', on: editMode, onClick: toggleEditMode,
      title: editMode ? '編集モードを終了する' : '編集モード（複数選択してコピー・貼り付け・削除）',
    },
    {
      id: 'lock', group: 'mode', kind: 'toggle', label: '固定', icon: axisLocked ? Lock : Unlock,
      hint: 'バーを押しても動かさない', on: axisLocked, onClick: toggleAxisLock,
      title: axisLocked ? '時間軸の固定を解除する（タスクの移動・伸縮を許可）' : '時間軸を固定する（タスクを押しても移動しない）',
    },
    {
      id: 'export', group: 'action', kind: 'action', label: exporting ? '出力中…' : 'Excel出力', ariaLabel: 'Excel出力',
      icon: FileSpreadsheet, className: 'btn-export', runLabel: '出力',
      hint: 'WBSとガントチャートをExcelに出力',
      disabled: exporting || overall.total === 0,
      onClick: () => setExportDialogOpen(true),
      title: 'WBSとガントチャートをExcelに出力',
    },
    {
      id: 'overview', group: 'action', kind: 'action', label: '全体表示', icon: Maximize2,
      hint: isHourZoom ? '日/週/月ズームで使えます' : 'スケジュール全体を縮小して表示',
      disabled: !hasContent || visible.length === 0 || isHourZoom,
      onClick: () => setScheduleOverviewOpen(true),
      title: isHourZoom ? '全体表示は日/週/月ズームで利用できます' : 'スケジュール全体を縮小して表示',
    },
    {
      id: 'baselineSave', group: 'action', kind: 'action', label: 'ベースライン保存', icon: Flag, runLabel: '保存',
      hint: hasBaseline ? `いまの計画で上書き（前回 ${baselineAt}）` : 'いまの計画を基準として保存し、遅れを測る',
      disabled: baselineEntries.length === 0,
      onClick: () => (hasBaseline ? setBaselineConfirm('save') : saveBaselineNow()),
      title: 'いまの開始日・終了日をベースラインとして保存',
    },
    {
      id: 'baselineClear', group: 'action', kind: 'action', label: 'ベースライン消去', icon: FlagOff, runLabel: '消去',
      hint: '保存したベースラインを消す',
      disabled: !hasBaseline,
      onClick: () => setBaselineConfirm('clear'),
      title: '保存したベースラインを消す',
    },
    {
      id: 'expandAll', group: 'tree', kind: 'action', label: '全て展開', icon: ChevronsUpDown, runLabel: '展開',
      hint: multi ? 'すべてのプロジェクトと子タスクを開く' : 'すべての子タスクを開く',
      disabled: collapseTargetIds.length === 0,
      onClick: expandAllProjects,
      title: multi ? '全プロジェクトを展開' : '全て展開',
    },
    {
      id: 'collapseAll', group: 'tree', kind: 'action', label: '全て折りたたむ', icon: ChevronsDownUp, runLabel: '折りたたむ',
      hint: multi ? 'プロジェクトと親タスクを閉じる' : '親タスクを閉じる',
      disabled: collapseTargetIds.length === 0,
      onClick: collapseAllProjects,
      title: multi ? '全プロジェクトを折りたたむ' : '全て折りたたむ',
    },
  ]

  return (
    <div className="wbs-root">
      {baselineConfirm && (
        <ConfirmDialog
          message={baselineConfirm === 'save' ? 'ベースラインを上書きしますか？' : 'ベースラインを消去しますか？'}
          detail={
            baselineConfirm === 'save'
              ? `前回（${baselineAt}）の計画は消え、いまの開始日・終了日が新しい基準になります。`
              : '保存した計画との比較（計画線・遅れ日数）が消えます。タスクの日付は変わりません。'
          }
          okLabel={baselineConfirm === 'save' ? '上書き保存' : '消去'}
          danger={baselineConfirm === 'clear'}
          onOk={() => {
            if (baselineConfirm === 'save') saveBaselineNow()
            else {
              actions.clearBaseline(baselineScope)
              setBaselineConfirm(null)
            }
          }}
          onCancel={() => setBaselineConfirm(null)}
        />
      )}
      <div className="wbs-head">
        <div className="wbs-title-group">
          <h1 className="screen-date screen-title wbs-title">
            {multi ? (
              <>すべてのプロジェクト <span className="wbs-count-sub">({visibleProjects.length}件)</span></>
            ) : (
              <>
                {project.color && <span className="proj-dot" style={{ background: project.color }} />}
                {project.name}
              </>
            )}
          </h1>
          {slip && slip.tracked > 0 && (
            <span
              className={`wbs-slip-summary${slip.late ? ' is-late' : ''}`}
              title={`ベースライン（${baselineAt}）と比べた終了日のずれ。遅れ ${slip.late}件・前倒し ${slip.early}件／対象 ${slip.tracked}件`}
            >
              {slip.late ? `遅れ ${slip.late}件・最大 +${slip.maxLate}日` : '計画どおり'}
            </span>
          )}
          {schedule.conflicts.length > 0 && (
            <span className="wbs-conflict-chip" title="後続タスクの開始が、前のタスクの終了以前になっています">
              依存の重なり {schedule.conflicts.length}件
              <button
                type="button"
                disabled={shiftPlan.length === 0}
                onClick={() => actions.applyScheduleShift(shiftPlan)}
                title={
                  shiftPlan.length
                    ? `後続 ${shiftPlan.length}件を、前の終了の翌営業日から始まるよう後ろへずらす（期間は保つ）`
                    : '自動でずらせる後続がありません（親タスクや日付なしは手で調整してください）'
                }
              >
                後ろへずらす
              </button>
            </span>
          )}
        </div>
        <div className="wbs-toolbar">
          <ReloadDbButton />
          <div className={`wbs-search${taskQueryInput ? ' has-value' : ''}`}>
            <input
              type="text"
              className="wbs-search-input"
              value={taskQueryInput}
              onChange={(e) => setTaskQueryInput(e.target.value)}
              placeholder="タスクを検索"
              aria-label="タスクを検索"
            />
            <button
              type="button"
              className="wbs-search-clear"
              onClick={() => {
                setTaskQueryInput('')
                setTaskQuery('')
              }}
              title="検索をクリア"
              aria-label="検索をクリア"
              tabIndex={taskQueryInput ? 0 : -1}
              disabled={!taskQueryInput}
              aria-hidden={!taskQueryInput}
            >
              <X size={14} strokeWidth={2} aria-hidden />
            </button>
          </div>
          {focusChipTasks.length > 0 && (
            <div className="wbs-task-focus" title={focusChipTitle}>
              <span className="wbs-task-focus-label">{focusChipText}</span>
              <button
                type="button"
                className="wbs-task-focus-clear"
                onClick={clearTaskFocus}
                title="絞り込みを解除"
                aria-label="絞り込みを解除"
              >
                <X size={12} strokeWidth={2} aria-hidden />
              </button>
            </div>
          )}
          <button
            className="btn btn-sm btn-primary"
            onClick={() => setAddDialogOpen(true)}
            title={
              selectedId
                ? `「${scopedTasks.find((t) => t.id === selectedId)?.title || '選択中'}」の子として追加（改行で複数可）`
                : 'タスクを追加。親にするタスクを先に選ぶとその子として追加できます'
            }
            aria-label={selectedId ? '子タスクを追加' : 'タスクを追加'}
          >
            <BtnLabel icon={Plus}>
              {selectedId ? '＋ 子タスクを追加' : '＋ タスクを追加'}
            </BtnLabel>
          </button>
          {optionItems
            .filter((item) => toolbarPins.has(item.id))
            .map((item) => (
              <button
                key={item.id}
                className={`btn btn-sm${item.kind === 'toggle' ? ` btn-toggle${item.on ? ' is-on' : ''}` : ''}${item.className ? ` ${item.className}` : ''}`}
                aria-pressed={item.kind === 'toggle' ? !!item.on : undefined}
                disabled={item.disabled}
                onClick={item.onClick}
                title={item.title}
                aria-label={item.ariaLabel || item.label}
              >
                <BtnLabel icon={item.icon}>{item.label}</BtnLabel>
              </button>
            ))}
          <WbsOptionsMenu items={optionItems} pins={toolbarPins} iconOnly={iconMode} />
          {isHourZoom && (
            <div className="wbs-focus-nav">
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setFocusDate((d) => addDays(d, -1))}
                title="前日"
              >
                ◀
              </button>
              <DatePicker
                value={focusDate}
                onChange={setFocusDate}
                allowClear={false}
                className="wbs-focus-date"
                placeholder="日付"
              />
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => setFocusDate((d) => addDays(d, 1))}
                title="翌日"
              >
                ▶
              </button>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => changeHourRangeDays(hourRangeDays - 1)}
                disabled={hourRangeDays <= HOUR_RANGE_DAYS_MIN}
                title="表示日数を減らす"
              >
                −
              </button>
              <span className="wbs-focus-days-val" title="表示日数">
                {hourRangeDays}日
              </span>
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => changeHourRangeDays(hourRangeDays + 1)}
                disabled={hourRangeDays >= HOUR_RANGE_DAYS_MAX}
                title="表示日数を増やす"
              >
                ＋
              </button>
            </div>
          )}
          <button
            className="btn btn-sm"
            onClick={() => setScale(1)}
            disabled={scale === 1}
            title="Ctrl＋スクロールで拡大縮小。クリックで100%に戻す"
          >
            {Math.round(scale * 100)}%
          </button>
          <div className="view-toggle wbs-zoom">
            {Object.entries(ZOOMS).map(([k, z]) => (
              <button key={k} className={zoom === k ? 'active' : ''} onClick={() => setZoom(k)}>
                {z.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {editMode && (
        <div className="wbs-editbar" role="toolbar" aria-label="編集操作">
          <span className="wbs-edit-count">{selectionCount}件選択</span>
          <button
            type="button"
            className="btn btn-sm"
            disabled={selectionCount === 0}
            onClick={copySelection}
            title="選択したタスクをコピー（Ctrl+C）。親子を両方選ぶと階層を保ちます"
          >
            <BtnLabel icon={Copy}>コピー</BtnLabel>
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={!clipboardTask}
            onClick={pasteSelection}
            title={
              clipCount > 0
                ? (selectionCount > 0
                  ? `コピーした${clipCount}件を、選択の直後に貼り付け（Ctrl+V）`
                  : `コピーした${clipCount}件を末尾に貼り付け（Ctrl+V）`)
                : '先にタスクをコピーしてください'
            }
          >
            <BtnLabel icon={ClipboardPaste}>
              {clipCount > 1 ? `貼り付け（${clipCount}）` : '貼り付け'}
            </BtnLabel>
          </button>
          <button
            type="button"
            className="btn btn-sm btn-danger"
            disabled={selectionCount === 0}
            onClick={deleteSelection}
            title="選択したタスクを削除（Delete）。直後に取り消せます"
          >
            <BtnLabel icon={Trash2}>削除</BtnLabel>
          </button>
          <span className="wbs-editbar-sep" aria-hidden="true" />
          <button
            type="button"
            className="btn btn-sm"
            disabled={selectionCount === 0}
            onClick={(e) => openBulkPopover('tag', e.currentTarget)}
            title="選択したタスクにまとめてタグを付ける"
          >
            <BtnLabel icon={Tag}>タグ</BtnLabel>
          </button>
          <button
            type="button"
            className="btn btn-sm"
            disabled={selectionCount === 0}
            onClick={(e) => openBulkPopover('assignee', e.currentTarget)}
            title="選択したタスクにまとめて担当者を付ける・外す"
          >
            <BtnLabel icon={User}>担当</BtnLabel>
          </button>
          <span className="wbs-editbar-hint">
            チェックかCtrl+クリックで追加、Shift+クリックで範囲、Ctrl+Aですべて
          </span>
        </div>
      )}

      {addDialogOpen && (
        <WbsAddTaskDialog
          projects={visibleProjects}
          defaultProjectId={multi ? null : project.id}
          defaultParentId={selectedId}
          onClose={() => setAddDialogOpen(false)}
        />
      )}

      {!hasContent ? (
        <p className="empty">
          {multi
            ? 'プロジェクトがありません。設定から追加してください。'
            : 'タスクはまだありません。「タスクを追加」ボタンから追加してください。'}
        </p>
      ) : (
        <div
          className={`gantt${isHourZoom ? ' hour-zoom' : ''}${hourNoHScroll ? ' hour-no-hscroll' : ''}${treeDragId ? ' tree-reordering' : ''}`}
          ref={scrollRef}
          onDragOver={
            treeDragId
              ? (e) => {
                  const id = treeRowAtPoint(e.currentTarget, e.clientX, e.clientY, headH, rows)
                  if (id && canTreeDrop(treeDragId, id)) {
                    e.preventDefault()
                    e.dataTransfer.dropEffect = 'move'
                  }
                }
              : undefined
          }
          onDrop={
            treeDragId
              ? (e) => {
                  e.preventDefault()
                  const id = treeRowAtPoint(e.currentTarget, e.clientX, e.clientY, headH, rows)
                  if (id) commitTreeMove(id)
                  setTreeDragId(null)
                  setTreeOverId(null)
                }
              : undefined
          }
        >
          <div
            ref={matrixRef}
            className={`gantt-matrix${linkDrag ? ' dep-linking' : ''}${isHourZoom ? ' hour-zoom' : ''}${drag?.unit === 'hour' ? ' hour-dragging' : ''}${axisLocked ? ' axis-locked' : ''}`}
            data-link-side={linkDrag?.fromSide || undefined}
            style={{
              width: leftW + canvasW,
              '--dayw': `${dayW}px`,
              '--hourw': `${hourLayout?.bizHourW || 28}px`,
              '--leftw': `${leftW}px`,
              '--headh': `${headH}px`,
              '--rowh': `${ROW_H}px`,
            }}
            onMouseMove={onMatrixMouseMove}
            onMouseLeave={onMatrixMouseLeave}
          >
            {/* ヘッダー帯（sticky top） */}
            <div className="gantt-head-band" style={{ height: headH }}>
              <div className="gantt-corner" style={{ width: leftW }}>
                {cornerProject ? (
                  <div className="gantt-corner-proj" title={cornerProject.name}>
                    <span className="gantt-corner-title">プロジェクト</span>
                    <span className="gantt-corner-proj-name">
                      {cornerProject.color && (
                        <span className="proj-dot" style={{ background: cornerProject.color }} />
                      )}
                      <span className="gantt-corner-proj-text">{cornerProject.name}</span>
                    </span>
                  </div>
                ) : (
                  <span className="gantt-corner-title">タスク</span>
                )}
                <span
                  className="gantt-col-resize"
                  onMouseDown={startColResize}
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="タスク列の幅を変更"
                  title="ドラッグで幅を変更"
                />
              </div>
              <div className={`gantt-axis${isHourZoom ? ' is-hour' : ''}`} style={{ width: canvasW }}>
                {isHourZoom ? (
                  <>
                    <div className="gantt-axis-hour-days">
                      {axis.days.map((t, dayIdx) => (
                        <div
                          key={t.d}
                          className={`gantt-axis-hour-day${t.weekend ? ' weekend' : ''}${t.holiday ? ' holiday' : ''}${ganttDayOffClass(t)}${t.isToday ? ' today' : ''}${t.isFocus ? ' focus' : ''}${t.d === hoverColDate ? ' col-hover' : ''}`}
                          style={{ width: hourLayout.dayWidth, paddingLeft: hourDayLabelPad(dayIdx) }}
                          title={ganttDayTitle(t, undefined)}
                        >
                          <span className="gantt-axis-hour-day-label">
                            {t.month}/{t.dayNum}
                            <span className="gantt-axis-hour-day-dow">({formatWeekdayJP(t.d)})</span>
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="gantt-axis-hours">
                      {axis.days.flatMap((t) =>
                        hourSegments.map((seg) => (
                          <div
                            key={`${t.d}-${seg.key}`}
                            className={`gantt-axis-hour${seg.biz ? ' biz' : ' night off-block'}${seg.rest ? ' rest' : ''}`}
                            style={{ width: seg.width }}
                            title={seg.rest ? `${seg.hour}時（${BREAK_LABEL}）` : seg.biz ? undefined : `${seg.hour}時`}
                          >
                            {/* 時間外は1時間6pxで数字が入らないため、帯だけ見せる */}
                            {seg.biz ? seg.hour : null}
                          </div>
                        )),
                      )}
                    </div>
                  </>
                ) : (
                  <>
                    <div className="gantt-axis-months">
                      {axis.months.map((m, idx) => (
                        <div key={idx} className="gantt-axis-month" style={{ width: m.days * dayW }}>
                          <span className="gantt-axis-month-label">{m.label}</span>
                          <span
                            className="gantt-axis-month-biz"
                            title={`実営業日 ${m.biz.total}日、残り ${m.biz.remaining}日`}
                          >
                            営{m.biz.total} 残{m.biz.remaining}
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className={`gantt-axis-days${showWeekdays ? ' with-weekdays' : ''}`}>
                      {axis.ticks.map((t) => {
                        const weekend = t.dow === 0 || t.dow === 6
                        const holiday = !!t.holiday
                        const { showNum, showDow } = ganttAxisCellLabels(t, zoom, showWeekdays)
                        return (
                          <div
                            key={t.d}
                            className={`gantt-axis-day${weekend ? ' weekend' : ''}${holiday ? ' holiday' : ''}${ganttDayOffClass(t)}${t.isToday ? ' today' : ''}${showDow ? ' with-dow' : ''}${t.d === hoverColDate ? ' col-hover' : ''}`}
                            style={{ width: dayW }}
                            title={ganttDayTitle(t, undefined)}
                          >
                            {showDow ? (
                              <>
                                {showNum && <span className="gantt-axis-day-num">{t.dayNum}</span>}
                                <span className="gantt-axis-day-dow">{formatWeekdayJP(t.d)}</span>
                              </>
                            ) : (
                              showNum ? t.dayNum : ''
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* 時間ビュー: 業務時間 / 夜間シェーディング */}
            {isHourZoom &&
              axis.days.flatMap((t, dayIdx) =>
                hourSegments.map((seg, segIdx) => (
                  <div
                    key={`hg-${t.d}-${seg.key}`}
                    className={`gantt-hour-col${seg.biz ? ' biz' : ' night off-block'}${seg.rest ? ' rest' : ''}`}
                    style={{
                      left: leftW + dayIdx * hourLayout.dayWidth + hourSegmentOffset(hourSegments, segIdx),
                      width: seg.width,
                    }}
                  />
                )),
              )}

            {/* 週末列シェーディング */}
            {!isHourZoom &&
              showWeekends &&
              axis.ticks
                .filter((t) => t.dow === 0 || t.dow === 6)
                .map((t) => (
                  <div
                    key={`wkend-${t.d}`}
                    className="gantt-weekend-col"
                    style={{ left: leftW + colOf(t.d) * dayW, width: dayW }}
                  />
                ))}

            {/* 祝日列シェーディング */}
            {!isHourZoom &&
              axis.ticks
                .filter((t) => t.holiday)
                .map((t) => (
                  <div
                    key={`hol-${t.d}`}
                    className="gantt-holiday-col"
                    style={{ left: leftW + colOf(t.d) * dayW, width: dayW }}
                  />
                ))}

            {/* お休み列（有給など。午前休・午後休は半分） */}
            {!isHourZoom && <GanttDayOffCols ticks={axis.ticks} colOf={colOf} left={leftW} dayW={dayW} />}

            {drag?.unit === 'hour' && drag.data?.[0] && (() => {
              const d0 = drag.data[0]
              const startLeft = leftW + Math.max(0, Math.min(canvasW, hourXOf(d0.start, d0.startTime, range.start, hourLayout)))
              const endLeft = leftW + Math.max(0, Math.min(canvasW, hourXOf(d0.end, d0.endTime, range.start, hourLayout)))
              const durationMin = toAbsoluteMinutes(d0.end, d0.endTime) - toAbsoluteMinutes(d0.start, d0.startTime)
              // ラベル同士が重なるほど近い場合は個別表示をやめ、線だけ残して中央にまとめて表示する
              const tooClose = Math.abs(endLeft - startLeft) < GANTT_TIME_LABEL_MERGE_PX
              const startActive = drag.mode === 'start' || drag.mode === 'move'
              const endActive = drag.mode === 'end' || drag.mode === 'move'
              return (
                <>
                  <GanttTimeGuide
                    left={startLeft}
                    label={tooClose ? null : d0.startTime}
                    sub={tooClose ? null : formatMonthDayJP(d0.start)}
                    active={startActive}
                    kind="start"
                  />
                  <GanttTimeGuide
                    left={endLeft}
                    label={tooClose ? null : d0.endTime}
                    sub={tooClose ? null : formatMonthDayJP(d0.end)}
                    active={endActive}
                    kind="end"
                  />
                  <GanttDurationBadge
                    left={(startLeft + endLeft) / 2}
                    minutes={durationMin}
                    range={tooClose ? `${d0.startTime}〜${d0.endTime}` : null}
                  />
                </>
              )
            })()}

            {/* 行 */}
            {rows.map((row) => {
              const node = row.kind === 'node' ? row.node : null
              const span = node ? spanFor(node) : null
              const rowKey =
                row.kind === 'node'
                  ? node.task.id
                  : `add-${row.afterId || row.parentId || row.projectId || 'root'}-${row.between ? 'between' : 'child'}`
              const rowDone =
                node && !node.isProject && (node.isLeaf ? node.task.status === 'DONE' : node.allDone)
              const waiting =
                node && !node.isProject && isWaiting(node.task.id, state.dependencies, state.tasks)
              const rowTag = tagForWbsRow(row, state.tasks, state.tags)
              const rowTaskId =
                node && !node.isProject ? node.task.id : row.parentId || null
              const isEditSelected = !!(
                editMode && rowTaskId && (selectedIds.has(rowTaskId) || selectedId === rowTaskId)
              )
              const isDepSelected = !!(rowTaskId && (selectedId === rowTaskId || isEditSelected))
              const isDepHover = !!(rowTaskId && hoveredId === rowTaskId)
              const isTreeDragging = !!(node && !node.isProject && treeDragId === node.task.id)
              const isTreeOver = !!(
                node &&
                !node.isProject &&
                treeOverId === node.task.id &&
                treeDragId &&
                treeDragId !== node.task.id &&
                canTreeDrop(treeDragId, node.task.id)
              )
              const rowStyle = { height: ROW_H }
              if (rowTag?.color) rowStyle['--row-tag-color'] = rowTag.color
              return (
                <div
                  key={rowKey}
                  className={`gantt-matrix-row${
                    node?.isProject ? ' project-row' : ''
                  }${
                    rowDone ? ' done' : ''
                  }${
                    waiting && !rowDone ? ' waiting' : ''
                  }${
                    rowTag?.color ? ' has-tag' : ''
                  }${
                    isDepSelected ? ' dep-selected' : ''
                  }${
                    isEditSelected ? ' edit-selected' : ''
                  }${
                    isDepHover ? ' dep-hover' : ''
                  }${
                    isTreeDragging ? ' tree-dragging' : ''
                  }${
                    isTreeOver ? ' tree-drag-over' : ''
                  }`}
                  style={rowStyle}
                  onMouseEnter={
                    node && !node.isProject ? () => onDepHover(node.task.id) : undefined
                  }
                  onMouseLeave={
                    node && !node.isProject
                      ? (e) => {
                          if (e.relatedTarget?.closest?.('.gantt-dep-path-hit')) return
                          onDepHover(null)
                        }
                      : undefined
                  }
                  onDragEnter={
                    node && !node.isProject
                      ? () => {
                          if (treeDragId && canTreeDrop(treeDragId, node.task.id)) {
                            setTreeOverId(node.task.id)
                          }
                        }
                      : undefined
                  }
                  onDragOver={
                    node && !node.isProject
                      ? (e) => {
                          if (treeDragId && canTreeDrop(treeDragId, node.task.id)) {
                            e.preventDefault()
                            e.dataTransfer.dropEffect = 'move'
                          }
                        }
                      : undefined
                  }
                >
                  <div className="gantt-namecell" style={{ width: leftW }}>
                    {row.kind === 'node' ? (
                      node.isProject ? (
                        <ProjectLeftRow
                          node={node}
                          today={today}
                          collapsed={collapsed}
                          onToggleCollapse={toggleCollapse}
                          onAddChild={() => openAddChild(node)}
                        />
                      ) : (
                        <LeftRow
                          node={node}
                          showBaseline={showBaseline}
                          projectTasks={scopedTasks.filter((t) => t.project_id === node.task.project_id)}
                          checklistItems={itemsByTask.get(node.task.id) ?? []}
                          collapsed={collapsed}
                          editing={editingId === node.task.id}
                          setEditing={(v) => setEditingId(v ? node.task.id : null)}
                          onToggleCollapse={toggleCollapse}
                          onExpand={expand}
                          onFocusDate={scrollToDate}
                          editMode={editMode}
                          selected={selectedIds.has(node.task.id) || selectedId === node.task.id}
                          selectionSize={selectionCount}
                          onSelect={(e) => selectTask(node.task.id, e)}
                          onToggleSelect={(e) => selectTask(node.task.id, {
                            ctrlKey: e.ctrlKey,
                            metaKey: e.metaKey,
                            shiftKey: e.shiftKey,
                            toggle: !e.shiftKey,
                          })}
                          onCopySelection={copySelection}
                          onDeleteSelection={deleteSelection}
                          today={today}
                          onOpenDatePopover={openDatePopover}
                          onOpenLinkPopover={openLinkPopover}
                          onOpenTagPopover={openTagPopover}
                          onOpenAssigneePopover={openAssigneePopover}
                          onOpenDetail={() => {
                            setSelectedId(node.task.id)
                            setDetailId(node.task.id)
                          }}
                          onAddChild={() => openAddChild(node)}
                          onInsertBelow={() => openInsertBelow(node.task.id)}
                          onFocusTasks={() => focusTasks(focusIdsFor(node.task.id))}
                          focusMenuLabel={focusMenuLabelFor(node.task.id)}
                          onTreeDragStart={(id) => {
                            setTreeDragId(id)
                            setTreeOverId(null)
                          }}
                          onTreeDragEnd={() => {
                            setTreeDragId(null)
                            setTreeOverId(null)
                          }}
                        />
                      )
                    ) : (
                      <AddChildRow
                        depth={row.depth}
                        parentId={row.parentId ?? null}
                        projectId={row.projectId ?? null}
                        beforeId={row.beforeId ?? null}
                        between={!!row.between}
                        onClose={() => {
                          setAddingChildOf(null)
                          setInsertSlot(null)
                        }}
                      />
                    )}
                    {row.kind === 'node' && (
                      <InsertHit
                        depth={slotBelowById.get(node.task.id)?.depth ?? node.depth}
                        onInsert={() => openInsertBelow(node.task.id)}
                      />
                    )}
                  </div>
                  {node && !node.isProject && node.isLeaf && !span ? (
                    <UnscheduledGanttTrack
                      width={canvasW}
                      dayW={dayW}
                      hourLayout={hourLayout}
                      isHourZoom={isHourZoom}
                      rangeStart={range.start}
                      ticks={axis.ticks}
                      onPickDate={(d) => actions.setTaskDates(node.task.id, d, d)}
                      onPickDateTime={(date, time) => {
                        const end = addMinutesToDateTime(date, time, 60)
                        actions.setTaskSchedule(
                          node.task.id,
                          date,
                          end.date,
                          time,
                          end.time,
                        )
                      }}
                      onBackgroundMouseDown={clearTaskSelect}
                    />
                  ) : (
                    <div
                      className="gantt-track"
                      style={{ width: canvasW }}
                      onMouseDown={(e) => {
                        if (e.target === e.currentTarget) clearTaskSelect()
                      }}
                    >
                      {showBaseline && !isHourZoom && (() => {
                        const b = nodeBaseline(node)
                        if (!b) return null
                        const bl = colOf(b.start) * dayW
                        const bw = Math.max(1, colOf(b.end) - colOf(b.start) + 1) * dayW
                        const sl = baselineSlip(b, span)
                        const late = sl && sl.endSlip > 0
                        return (
                          <span
                            className={`gantt-baseline${node.isLeaf ? ' is-leaf' : ''}${late ? ' is-late' : ''}`}
                            style={{ left: bl, width: bw }}
                            title={`計画 ${formatMonthDayJP(b.start)}〜${formatMonthDayJP(b.end)}${sl && sl.endSlip ? `（終了 ${slipLabel(sl.endSlip)}）` : ''}`}
                            aria-hidden
                          />
                        )
                      })()}
                      {span && (
                        <GanttBar
                          node={node}
                          span={span}
                          dayW={dayW}
                          hourLayout={hourLayout}
                          isHourZoom={isHourZoom}
                          rangeStart={range.start}
                          canvasW={canvasW}
                          today={today}
                          colOf={colOf}
                          dragging={!!drag?.ids?.includes(node.task.id)}
                          isSelected={selectedIds.has(node.task.id) || selectedId === node.task.id}
                          onStartDrag={startDrag}
                          onStartLink={startLinkDrag}
                          onSelect={node.isProject ? undefined : (e) => selectTask(node.task.id, {
                            ctrlKey: e.ctrlKey,
                            metaKey: e.metaKey,
                            shiftKey: e.shiftKey,
                            fromBar: true,
                          })}
                          onOpenDetail={node.isProject ? undefined : () => {
                            setSelectedId(node.task.id)
                            setDetailId(node.task.id)
                          }}
                          tagColor={node.isProject ? null : rowTag?.color}
                          showDuration={showDuration}
                          critical={!!critical?.critical.has(node.task.id)}
                          linking={!!linkDrag}
                          linkFromId={linkDrag?.fromId}
                          linkOverId={linkDrag?.overId}
                          linkValid={!!linkDrag?.valid}
                        />
                      )}
                    </div>
                  )}
                </div>
              )
            })}

            {rows.length === 0 &&
              Array.from({ length: emptyPlaceholderCount }, (_, i) => (
                <div
                  key={`empty-row-${i}`}
                  className="gantt-matrix-row gantt-empty-row"
                  style={{ height: ROW_H }}
                >
                  <div className="gantt-namecell" style={{ width: leftW }}>
                    {i === 0 ? <p className="gantt-empty-msg">{emptyRowsMessage}</p> : null}
                  </div>
                  <div className="gantt-track" style={{ width: canvasW }} aria-hidden />
                </div>
              ))}

            {/* 行が少なくても下端まで日付の縦線を続ける */}
            <div className="gantt-matrix-row gantt-fill-row" aria-hidden>
              <div className="gantt-namecell" style={{ width: leftW }} />
              <div className="gantt-track" style={{ width: canvasW }} />
            </div>

            {/* 現在時刻ライン（時間ズーム）— 行の後に置きトラック越しに見える */}
            {showNowLine && (
              <GanttNowMarker left={nowLineX} time={nowTimeStr} />
            )}

            {/* 本日ライン（日/週/月ズーム）— 行の後に置きトラック越しに見える */}
            {showTodayLine && (
              <div
                className="gantt-today-line"
                style={{
                  left: todayLineX,
                  top: headH,
                }}
              />
            )}

            {(depLinks.length > 0 || linkDrag) && (
              <svg
                className="gantt-dep-overlay"
                style={{ left: leftW, top: headH, width: canvasW, height: rows.length * ROW_H }}
                viewBox={`0 0 ${canvasW} ${rows.length * ROW_H}`}
                aria-hidden
              >
                <defs>
                  <marker
                    id="gantt-dep-arrow"
                    markerWidth="8"
                    markerHeight="8"
                    refX="7"
                    refY="4"
                    orient="auto"
                    markerUnits="userSpaceOnUse"
                  >
                    <path d="M0,0 L8,4 L0,8 Z" fill="context-stroke" />
                  </marker>
                </defs>
                {depLinks.map((l) => {
                  const onSelected =
                    selectedId &&
                    (l.predecessorId === selectedId || l.successorId === selectedId)
                  const onHovered =
                    hoveredId &&
                    (l.predecessorId === hoveredId || l.successorId === hoveredId)
                  const onLinkHover = hoveredLinkId === l.id
                  const active = onSelected || onHovered || onLinkHover || (linkDrag && (
                    l.predecessorId === linkDrag.fromId || l.successorId === linkDrag.fromId
                  ))
                  const muted = !!linkDrag && !active
                  const cls = ['gantt-dep-path']
                  if (l.overlap) cls.push('overlap')
                  if (critical?.criticalLinks.has(`${l.predecessorId}->${l.successorId}`)) cls.push('is-critical')
                  if (active) cls.push('is-active')
                  if (muted) cls.push('is-muted')
                  return (
                    <path
                      key={l.id}
                      d={l.d}
                      className={cls.join(' ')}
                      markerEnd="url(#gantt-dep-arrow)"
                    />
                  )
                })}
                {linkPreview && (
                  <path
                    d={linkPreview.d}
                    className={`gantt-dep-path is-active is-preview${linkDrag?.valid ? ' is-snapped' : ''}`}
                    markerEnd="url(#gantt-dep-arrow)"
                  />
                )}
              </svg>
            )}

            {/* 依存線のクリック当たり判定はタスクバーより手前の別レイヤーに分離
                （バーの下に隠れる区間もクリックで解除できるようにする） */}
            {depLinks.length > 0 && (
              <svg
                className="gantt-dep-hit-overlay"
                style={{ left: leftW, top: headH, width: canvasW, height: rows.length * ROW_H }}
                viewBox={`0 0 ${canvasW} ${rows.length * ROW_H}`}
                aria-hidden
              >
                {depLinks.map((l) => (
                  <path
                    key={l.id}
                    d={l.d}
                    className="gantt-dep-path-hit"
                    onMouseEnter={() => setHoveredLinkId(l.id)}
                    onMouseLeave={() => setHoveredLinkId(null)}
                    onClick={(e) => {
                      e.stopPropagation()
                      actions.removeDependency(l.predecessorId, l.successorId)
                    }}
                  >
                    <title>クリックで依存関係を解除</title>
                  </path>
                ))}
              </svg>
            )}
          </div>
        </div>
      )}

      {popTask && (
        <DatePopover
          task={popTask}
          x={datePopover.x}
          y={datePopover.y}
          onClose={() => setDatePopover(null)}
        />
      )}
      {linkPopover && (
        <TaskPicker
          predecessorId={linkPopover.taskId}
          onClose={() => setLinkPopover(null)}
          fixed
          style={{ left: linkPopover.x, top: linkPopover.y }}
        />
      )}
      {tagPopover && (
        <TagPicker
          taskId={tagPopover.taskId}
          onClose={() => setTagPopover(null)}
          fixed
          style={{ left: tagPopover.x, top: tagPopover.y }}
        />
      )}
      {assigneePopover && (
        <AssigneePicker
          taskId={assigneePopover.taskId}
          onClose={() => setAssigneePopover(null)}
          fixed
          style={{ left: assigneePopover.x, top: assigneePopover.y }}
        />
      )}
      {bulkPopover && selectionCount > 0 && (bulkPopover.kind === 'tag' ? (
        <TagPicker
          taskIds={selectionIds}
          onClose={() => setBulkPopover(null)}
          fixed
          style={{ left: bulkPopover.x, top: bulkPopover.y }}
        />
      ) : (
        <AssigneePicker
          taskIds={selectionIds}
          onClose={() => setBulkPopover(null)}
          fixed
          style={{ left: bulkPopover.x, top: bulkPopover.y }}
        />
      ))}
      {exportDialogOpen && (
        <ExportExcelDialog
          projects={visibleProjects}
          includeUnassigned={hasUnassignedTasks}
          initialSelectedIds={exportInitialSelectedIds}
          initialShowWeekends={showWeekends}
          initialShowHolidays={true}
          exporting={exporting}
          onExport={handleExport}
          onCancel={() => !exporting && setExportDialogOpen(false)}
        />
      )}
      {detailId && (
        <WbsTaskDetail
          taskId={detailId}
          node={findTreeNode(displayRoots, detailId)}
          wbsNo={taskIndex.get(detailId)?.wbsNo}
          today={today}
          blockEscape={!!(datePopover || linkPopover || tagPopover || assigneePopover || bulkPopover || editingId)}
          onClose={closeDetail}
          onSelectTask={(id) => {
            setSelectedId(id)
            setDetailId(id)
          }}
          onOpenDatePopover={openDatePopover}
          onOpenLinkPopover={openLinkPopover}
          onOpenTagPopover={openTagPopover}
          onOpenAssigneePopover={openAssigneePopover}
        />
      )}
      {scheduleOverviewOpen && (
        <ScheduleOverviewDialog
          title={multi ? 'すべてのプロジェクト' : project.name}
          nodes={visible}
          axis={axis}
          today={today}
          showWeekends={showWeekends}
          showWeekdays={showWeekdays}
          tasks={state.tasks}
          tags={state.tags}
          colOf={colOf}
          onClose={() => setScheduleOverviewOpen(false)}
        />
      )}
    </div>
  )
}

function findTreeNode(nodes, id) {
  for (const n of nodes ?? []) {
    if (!n.isProject && n.task?.id === id) return n
    const hit = findTreeNode(n.children, id)
    if (hit) return hit
  }
  return null
}

// 「現在 00:00」バッジの半幅（ドラッグ中の拡大込み）と、時間ズームの日付ラベル（左余白込み）の幅。
// 重なり判定用の概算で、実測はバッジ約61〜70px・ラベル約52px＋余白8px
const NOW_BADGE_HALF_W = 36
const HOUR_DAY_LABEL_W = 68

/** 現在時刻 — 線はバー/行ボーダーの下、バッジだけ前面 */
function GanttNowMarker({ left, time }) {
  return (
    <>
      <div className="gantt-now-line-layer" style={{ left }} aria-hidden>
        <span className="gantt-now-line" />
      </div>
      <div className="gantt-now-badge-layer" style={{ left }} aria-hidden>
        <span className="gantt-now-badge">現在 {time}</span>
      </div>
    </>
  )
}

// 開始/終了ラベルの中心間がこの距離未満なら重なるとみなし、まとめ表示に切り替える
const GANTT_TIME_LABEL_MERGE_PX = 96

/** ドラッグ中の開始/終了時刻ガイド。label が無いときは線だけ表示する */
function GanttTimeGuide({ left, label, sub, active, kind }) {
  return (
    <div
      className={`gantt-time-guide gantt-time-guide--${kind}${active ? ' is-active' : ''}`}
      style={{ left }}
      aria-hidden
    >
      {label && (
        <span className="gantt-time-guide-label">
          <span className="gantt-time-guide-time">{label}</span>
          {sub && <span className="gantt-time-guide-date">{sub}</span>}
        </span>
      )}
    </div>
  )
}

/** 開始〜終了間の所要時間表示（例: "3時間30分", "1日2時間"） */
function formatDurationJP(totalMinutes) {
  const total = Math.max(0, Math.round(totalMinutes))
  const days = Math.floor(total / 1440)
  const hours = Math.floor((total % 1440) / 60)
  const minutes = total % 60
  let s = ''
  if (days > 0) s += `${days}日`
  if (days > 0 || hours > 0) s += `${hours}時間`
  s += `${minutes}分`
  return s
}

/** バー右側の所要時間表示（日に繰り上げない。例: "57時間0分", "30分"） */
function formatHoursMinutesJP(totalMinutes) {
  const total = Math.max(0, Math.round(totalMinutes))
  const hours = Math.floor(total / 60)
  const minutes = total % 60
  return hours > 0 ? `${hours}時間${minutes}分` : `${minutes}分`
}

/** ドラッグ中の開始〜終了の所要時間バッジ。range 指定時は開始〜終了時刻も併記する */
function GanttDurationBadge({ left, minutes, range }) {
  return (
    <div className="gantt-time-duration" style={{ left }} aria-hidden>
      <span className="gantt-time-duration-label">
        {range && <span className="gantt-time-duration-range">{range}</span>}
        <span className="gantt-time-duration-value">{formatDurationJP(minutes)}</span>
      </span>
    </div>
  )
}

/** 期間未設定の葉タスク行: ダブルクリックで日付/時刻追加、ホバーでヒント表示 */
function UnscheduledGanttTrack({
  width,
  dayW,
  hourLayout,
  isHourZoom,
  rangeStart,
  ticks,
  onPickDate,
  onPickDateTime,
  onBackgroundMouseDown,
}) {
  const [hint, setHint] = useState(null) // { label, left }
  const hoverRef = useRef({ key: '', timer: null })

  useEffect(
    () => () => {
      if (hoverRef.current.timer) clearTimeout(hoverRef.current.timer)
    },
    [],
  )

  const pickFromEvent = (e) => {
    const x = e.clientX - e.currentTarget.getBoundingClientRect().left
    if (isHourZoom) {
      const picked = hourXToSchedule(x, rangeStart, hourLayout)
      const dayOff = diffDays(rangeStart, picked.date)
      if (dayOff < 0 || dayOff >= ticks.length) return null
      return {
        ...picked,
        left: hourXOf(picked.date, picked.time, rangeStart, hourLayout),
      }
    }
    const col = Math.floor(x / dayW)
    const d = ticks[col]?.d
    return d ? { date: d, time: null, left: col * dayW + dayW / 2 } : null
  }

  const clearHint = () => {
    if (hoverRef.current.timer) {
      clearTimeout(hoverRef.current.timer)
      hoverRef.current.timer = null
    }
    hoverRef.current.key = ''
    setHint(null)
  }

  const onMouseMove = (e) => {
    const picked = pickFromEvent(e)
    if (!picked) {
      clearHint()
      return
    }
    const key = picked.time ? `${picked.date}T${picked.time}` : picked.date
    if (hoverRef.current.key === key) return
    if (hoverRef.current.timer) clearTimeout(hoverRef.current.timer)
    setHint(null)
    hoverRef.current.key = key
    hoverRef.current.timer = setTimeout(() => {
      setHint({
        label: picked.time
          ? `${formatMonthDayJP(picked.date)} ${picked.time}に追加`
          : `${formatMonthDayJP(picked.date)}に追加`,
        left: picked.left,
      })
    }, 1000)
  }

  return (
    <div
      className="gantt-track gantt-track-unscheduled"
      style={{ width }}
      onDoubleClick={(e) => {
        const picked = pickFromEvent(e)
        if (!picked) return
        if (isHourZoom && picked.time) onPickDateTime?.(picked.date, picked.time)
        else onPickDate(picked.date)
      }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onBackgroundMouseDown?.()
      }}
      onMouseMove={onMouseMove}
      onMouseLeave={clearHint}
    >
      {hint && (
        <div className="gantt-add-hint" style={{ left: hint.left }} role="tooltip">
          {hint.label}
        </div>
      )}
    </div>
  )
}

/** 短いバーの拡張当たり判定。端ゾーンなら伸縮、それ以外は移動。 */
function compactDragMode(e) {
  const edge = e.target?.closest?.('.gantt-bar-slop-edge')
  if (!edge) return 'move'
  return edge.classList.contains('left') ? 'start' : 'end'
}

function GanttBar({
  node,
  span,
  dayW,
  hourLayout,
  isHourZoom,
  rangeStart,
  canvasW,
  today,
  colOf,
  dragging,
  isSelected,
  onStartDrag,
  onStartLink,
  onSelect,
  onOpenDetail,
  tagColor,
  linking,
  linkFromId,
  linkOverId,
  linkValid,
  showDuration,
  critical = false,
}) {
  const showBarLabel = useBarLabel()
  const { rollup, isLeaf, isProject, project } = node
  const isMilestone = isLeaf && !isProject && !!node.task.is_milestone && !isHourZoom
  let left
  let width
  if (isMilestone) {
    left = colOf(span.end) * dayW + dayW / 2 - 10
    width = 20
  } else if (isHourZoom) {
    const rawLeft = hourXOf(span.start, span.startTime, rangeStart, hourLayout)
    const rawRight = hourXOf(span.end, span.endTime, rangeStart, hourLayout)
    // 時間ズームは focus 起点の設定日数分のみ。長いタスクは見える範囲だけ描画し横スクロール肥大を防ぐ
    const clippedLeft = Math.max(0, rawLeft)
    const clippedRight = Math.min(canvasW, Math.max(rawLeft, rawRight))
    if (clippedRight <= 0 || clippedLeft >= canvasW) return null
    left = clippedLeft
    width = Math.max(hourLayout.bizHourW / 4, clippedRight - clippedLeft)
  } else {
    const startCol = colOf(span.start)
    const endCol = colOf(span.end)
    left = startCol * dayW
    width = Math.max(1, endCol - startCol + 1) * dayW
  }
  const pct = rollup.total ? Math.round((rollup.done / rollup.total) * 100) : 0
  const completed = rollup.done >= rollup.total
  const deadline = deadlineInfo(span.end, { today, completed, progressPct: pct })

  const isCompact = isLeaf && !isProject && !isMilestone && width < COMPACT_BAR_PX
  const cls = ['gantt-bar']
  if (isProject) cls.push('project')
  else cls.push(isLeaf ? 'leaf' : 'summary')
  if (isCompact) cls.push('is-compact')
  if (isMilestone) cls.push('is-milestone')
  if (critical) cls.push('is-critical')
  if (dragging) cls.push('dragging')
  if (isSelected) cls.push('is-multi-selected')
  if (deadline) cls.push(`deadline-end--${deadline.tier}`)
  if (!isProject && linking && linkFromId === node.task.id) cls.push('is-link-source')
  if (!isProject && linking && linkOverId === node.task.id) {
    cls.push(linkValid ? 'is-link-target' : 'is-link-reject')
  }

  const deadlineNote = deadline ? deadline.label : ''
  const timeLabel = isHourZoom
    ? ` ${span.startTime}〜${span.endTime}`
    : ''
  const title = isMilestone
    ? `◆ ${formatMonthDayJP(span.end)}・マイルストーン${critical ? '・クリティカルパス' : ''}`
    : `${formatMonthDayJP(span.start)}〜${formatMonthDayJP(span.end)}${timeLabel}・${pct}%${deadlineNote ? `・${deadlineNote}` : ''}${critical ? '・クリティカルパス' : ''}`
  const barStyle = { left, width }
  const fillStyle = { width: `${pct}%` }
  if (isProject) {
    const c = project?.color || 'var(--primary)'
    barStyle.background = project?.color ? project.color + '44' : undefined
    barStyle.borderColor = project?.color || undefined
    fillStyle.background = c
  } else if (tagColor) {
    barStyle.borderColor = tagColor
    if (isLeaf) barStyle.background = tagColor + '33'
    fillStyle.background = tagColor
  }

  return (
    <div
      className={cls.join(' ')}
      style={barStyle}
      title={linking ? undefined : title}
      data-gantt-task={isProject ? undefined : node.task.id}
      onMouseDown={(e) => {
        if (linking) {
          e.stopPropagation()
          return
        }
        if (onSelect && onSelect(e) === false) {
          e.stopPropagation()
          return
        }
        if (isLeaf) onStartDrag(e, node, compactDragMode(e))
        else e.stopPropagation()
      }}
      onClick={(e) => {
        if (linking) return
        e.stopPropagation()
      }}
      onDoubleClick={(e) => {
        if (linking || isProject || !onOpenDetail) return
        if (e.target.closest('.gantt-bar-handle, .gantt-bar-link, .gantt-bar-slop')) return
        e.stopPropagation()
        onOpenDetail()
      }}
    >
      {isMilestone ? (
        <span className="gantt-milestone-diamond" aria-hidden />
      ) : (
        <span className="gantt-bar-fill" style={fillStyle} />
      )}
      {showBarLabel && isLeaf && !isProject && (
        <span className="gantt-bar-label">{node.task.title}</span>
      )}
      {showDuration && (
        <span className="gantt-bar-duration" aria-hidden>
          {formatHoursMinutesJP(
            toAbsoluteMinutes(span.end, span.endTime) - toAbsoluteMinutes(span.start, span.startTime),
          )}
        </span>
      )}
      {isLeaf && !isCompact && !isMilestone && (
        <>
          <span className="gantt-bar-handle left" onMouseDown={(e) => onStartDrag(e, node, 'start')} />
          <span className="gantt-bar-handle right" onMouseDown={(e) => onStartDrag(e, node, 'end')} />
        </>
      )}
      {isCompact && (
        <span className="gantt-bar-slop" aria-hidden="true">
          <span className="gantt-bar-slop-edge left" />
          <span className="gantt-bar-slop-edge right" />
        </span>
      )}
      {!isProject && (
        <>
          <span
            className="gantt-bar-link left"
            data-gantt-link="start"
            title="先行タスクからつなぐ"
            onMouseDown={(e) => onStartLink?.(e, node, 'start')}
          />
          <span
            className="gantt-bar-link right"
            data-gantt-link="end"
            title="後続タスクへつなぐ"
            onMouseDown={(e) => onStartLink?.(e, node, 'end')}
          />
        </>
      )}
    </div>
  )
}

function InsertHit({ depth, onInsert }) {
  return (
    <button
      type="button"
      className="wbs-insert-hit"
      style={{ '--insert-indent': `${(depth ?? 0) * 12 + 20}px` }}
      title="ここにタスクを追加"
      aria-label="ここにタスクを追加"
      tabIndex={-1}
      onMouseDown={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
      onClick={(e) => {
        e.stopPropagation()
        onInsert?.()
      }}
    />
  )
}

function ProjectLeftRow({ node, today, collapsed, onToggleCollapse, onAddChild }) {
  const { project, rollup } = node
  const isCollapsed = collapsed.has(node.task.id)
  const pct = rollup.total ? Math.round((rollup.done / rollup.total) * 100) : 0
  const deadline = node.span?.end
    ? deadlineInfo(node.span.end, { today, completed: node.allDone, progressPct: pct })
    : null

  return (
    <div className="gantt-name-inner is-project">
      <button
        className="wbs-caret"
        onClick={() => onToggleCollapse(node.task.id)}
        onMouseDown={(e) => e.preventDefault()}
        tabIndex={0}
        aria-label={isCollapsed ? '展開' : '折りたたむ'}
      >
        {isCollapsed ? '▸' : '▾'}
      </button>
      {project.color && <span className="proj-dot" style={{ background: project.color }} />}
      <span className="wbs-title wbs-project-title" title={project.name}>
        {project.name}
      </span>
      {deadline && (
        <span
          className={`wbs-deadline-badge wbs-deadline-badge--${deadline.tier}`}
          title={`終了: ${formatMonthDayJP(node.span.end)}・${deadline.label}`}
        >
          {deadline.label}
        </span>
      )}
      <span className="wbs-project-progress">
        {pct}% <span className="wbs-count-sub">({rollup.done}/{rollup.total})</span>
      </span>
      <div className="wbs-actions">
        <button className="wbs-act" onClick={onAddChild} title="ルートタスクを追加" aria-label="ルートタスクを追加"><BtnLabel icon={CornerDownRight} size={13}>＋子</BtnLabel></button>
      </div>
    </div>
  )
}

function LeftRow({
  node,
  projectTasks,
  checklistItems,
  collapsed,
  editing,
  setEditing,
  onToggleCollapse,
  onExpand,
  onFocusDate,
  onSelect,
  editMode = false,
  selected = false,
  selectionSize = 0,
  onToggleSelect,
  onCopySelection,
  onDeleteSelection,
  today,
  onOpenDatePopover,
  onOpenLinkPopover,
  onOpenTagPopover,
  onOpenAssigneePopover,
  onOpenDetail,
  onAddChild,
  onInsertBelow,
  onFocusTasks,
  focusMenuLabel = 'このタスクに絞る',
  onTreeDragStart,
  onTreeDragEnd,
  showBaseline = false,
}) {
  const { state, actions, clipboardTask } = useStore()
  const { task, depth, wbsNo, allDone, isLeaf } = node
  const slip = showBaseline ? baselineSlip(taskBaseline(task), node.span) : null
  const hasChildren = !isLeaf
  const checkTotal = checklistItems.length
  const checkDone = checklistItems.filter((i) => i.done).length
  const canCollapse = hasChildren
  const isCollapsed = collapsed.has(task.id)
  const [draft, setDraft] = useState(task.title)
  const [moreOpen, setMoreOpen] = useState(false)
  const [morePos, setMorePos] = useState({ top: 0, left: 0 })
  const editRef = useRef(null)
  const moreBtnRef = useRef(null)
  const moreMenuRef = useRef(null)

  useEffect(() => {
    if (editing) {
      setDraft(task.title)
      editRef.current?.focus()
    }
  }, [editing, task.title])

  useEffect(() => {
    if (!moreOpen) return
    function onDoc(e) {
      if (moreMenuRef.current?.contains(e.target) || moreBtnRef.current?.contains(e.target)) return
      setMoreOpen(false)
    }
    function onKey(e) {
      if (e.key === 'Escape') setMoreOpen(false)
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [moreOpen])

  useLayoutEffect(() => {
    if (!moreOpen) return
    const menuEl = moreMenuRef.current
    const btnEl = moreBtnRef.current
    if (!menuEl) return
    const menuRect = menuEl.getBoundingClientRect()
    const overflow = menuRect.bottom - (window.innerHeight - 8)
    if (overflow > 0) {
      const btnRect = btnEl?.getBoundingClientRect()
      const above = btnRect ? btnRect.top - menuRect.height - 4 : menuRect.top - overflow
      setMorePos((prev) => ({ ...prev, top: Math.max(8, above) }))
    }
  }, [moreOpen])

  const done = hasChildren ? allDone : task.status === 'DONE'
  const endDate = node.span?.end ?? null
  const progressPct = hasChildren
    ? (node.rollup.total ? Math.round((node.rollup.done / node.rollup.total) * 100) : 0)
    : done
      ? 100
      : 0
  const deadline = endDate
    ? deadlineInfo(endDate, { today, completed: done, progressPct })
    : null
  const hasSuccessor = successorIds(task.id, state.dependencies).length > 0
  const hasPredecessor = predecessorIds(task.id, state.dependencies).length > 0
  const hasAnyDep = hasSuccessor || hasPredecessor
  const tag = ownTag(task, state.tags)
  const canApplyTagToChildren =
    !!tag &&
    hasChildren &&
    descendantIds(task.id, state.tasks).some((id) => {
      const child = state.tasks.find((t) => t.id === id)
      return child && child.tag_id !== tag.id
    })
  const assignees = assigneesOf(task.id, state)
  const assigneeInfo = assigneeSummary(assignees)
  const hasDate = !!(task.start_date || task.scheduled_date)
  const moreHasSet = !!(tag || assignees.length || hasAnyDep || hasDate)

  function commitTitle() {
    const t = draft.trim()
    if (t && t !== task.title) actions.updateTask(task.id, { title: t })
    setEditing(false)
  }
  function toggleDone() {
    if (hasChildren) actions.setSubtreeDone(task.id, !allDone)
    else actions.toggleComplete(task.id)
  }
  function indent() {
    const prev = prevSibling(task, projectTasks)
    if (prev) {
      actions.setTaskParent(task.id, prev.id)
      onExpand(prev.id)
    }
    setMoreOpen(false)
  }
  function outdent() {
    const move = promotedSiblingOrder(projectTasks, task)
    if (!move) return
    actions.moveInTree(task.id, move)
    setMoreOpen(false)
  }
  function applyTagToChildren() {
    actions.applyTagToDescendants(task.id)
    setMoreOpen(false)
  }
  function insertBelow() {
    setMoreOpen(false)
    onInsertBelow?.()
  }
  function toggleMore(e) {
    e.stopPropagation()
    if (moreOpen) {
      setMoreOpen(false)
      return
    }
    const r = e.currentTarget.getBoundingClientRect()
    const menuW = 200
    setMorePos({
      top: r.bottom + 4,
      left: Math.max(8, Math.min(r.right - menuW, window.innerWidth - menuW - 8)),
    })
    setMoreOpen(true)
  }
  function openFromMore(openFn) {
    return (e) => {
      const rect = e.currentTarget.getBoundingClientRect()
      setMoreOpen(false)
      openFn(task.id, rect)
    }
  }
  function startEditFromMore() {
    setMoreOpen(false)
    setEditing(true)
  }
  function openContextMenu(e) {
    if (editing) return
    if (e.target.closest('input, textarea, .wbs-select-check')) return
    e.preventDefault()
    onSelect?.({ keepIfSelected: true })
    const menuW = 200
    setMorePos({
      top: e.clientY,
      left: Math.max(8, Math.min(e.clientX, window.innerWidth - menuW - 8)),
    })
    setMoreOpen(true)
  }
  function openDetailFromMore() {
    setMoreOpen(false)
    onOpenDetail?.()
  }
  function openDetailOnDoubleClick(e) {
    if (editing) return
    if (e.target.closest('button, input, textarea, .wbs-grip, .wbs-select-check, .wbs-more-pop')) return
    onOpenDetail?.()
  }
  function focusFromMore() {
    setMoreOpen(false)
    onFocusTasks?.()
  }
  const copyingMany = editMode && selected && selectionSize > 1
  const clipCount = clipboardTask?.bundle?.items?.length ?? (clipboardTask ? 1 : 0)
  function copyTaskFromMore() {
    setMoreOpen(false)
    if (copyingMany) onCopySelection?.()
    else actions.copyTask(task)
  }
  function pasteTaskFromMore() {
    setMoreOpen(false)
    actions.pasteTask(task)
  }
  function focusTaskDate(e) {
    if (editMode) {
      onSelect?.(e)
      return
    }
    onSelect?.()
    const d =
      node.span?.start ??
      task.start_date ??
      task.scheduled_date ??
      today
    onFocusDate?.(d)
  }

  return (
    <div className="gantt-name-inner" onContextMenu={openContextMenu} onDoubleClick={openDetailOnDoubleClick}>
      <span
        className="grip wbs-grip"
        draggable={!editing}
        onDragStart={(e) => {
          e.dataTransfer.setData(TASK_DND_TYPE, task.id)
          e.dataTransfer.setData('text/plain', task.id)
          e.dataTransfer.effectAllowed = 'move'
          onTreeDragStart?.(task.id)
        }}
        onDragEnd={() => onTreeDragEnd?.()}
        title="ドラッグで並び替え"
        aria-label="ドラッグで並び替え"
      >
        ⠿
      </span>
      {editMode && (
        <button
          type="button"
          className={`wbs-select-check${selected ? ' is-on' : ''}`}
          role="checkbox"
          aria-checked={selected}
          aria-label={selected ? '選択を解除' : '選択'}
          title="選択（Shiftで範囲を追加）"
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.stopPropagation()
            onToggleSelect?.(e)
          }}
        />
      )}
      <span className="gantt-indent" style={{ width: depth * 12 }} />
      <button
        className={`wbs-caret${canCollapse ? '' : ' empty'}`}
        onClick={() => canCollapse && onToggleCollapse(task.id)}
        onMouseDown={(e) => e.preventDefault()}
        tabIndex={canCollapse ? 0 : -1}
        aria-label={isCollapsed ? '展開' : '折りたたむ'}
      >
        {canCollapse ? (isCollapsed ? '▸' : '▾') : ''}
      </button>
      <span className="wbs-no-group">
        <span className="wbs-no">{wbsNo}</span>
      </span>
      <button
        className={`check ${done ? 'done' : ''}`}
        onClick={toggleDone}
        title={done ? '未完了に戻す' : '完了にする'}
        aria-label={done ? '未完了に戻す' : '完了にする'}
      >
        {done ? '✓' : ''}
      </button>

      {editing ? (
        <input
          ref={editRef}
          className="wbs-edit"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitTitle}
          onKeyDown={(e) => {
            if (e.key === 'Enter') commitTitle()
            if (e.key === 'Escape') setEditing(false)
          }}
        />
      ) : (
        <>
          <span
            className="wbs-title wbs-title-focus"
            onMouseDown={(e) => {
              if (e.detail > 1) e.preventDefault()
            }}
            onClick={focusTaskDate}
            title={`${task.title || '(無題)'}（クリックで日付へ、ダブルクリックで詳細）`}
          >
            {task.title || '(無題)'}
          </span>
          {deadline && (
            <span
              className={`wbs-deadline-badge wbs-deadline-badge--${deadline.tier}`}
              title={`終了: ${formatMonthDayJP(endDate)}・${deadline.label}`}
            >
              {deadline.label}
            </span>
          )}
          {slip && slip.endSlip !== 0 && !(allDone && slip.endSlip < 0) && (
            <span
              className={`wbs-slip-badge${slip.endSlip > 0 ? ' is-late' : ' is-early'}`}
              title={`ベースラインの終了 ${formatMonthDayJP(task.baseline_end)} から ${slipLabel(slip.endSlip)}`}
            >
              {slipLabel(slip.endSlip)}
            </span>
          )}
          {checkTotal > 0 && (
            <span className="wbs-check-badge" title={`チェックリスト ${checkDone}/${checkTotal}`}>
              {checkDone}/{checkTotal}
            </span>
          )}
          {tag && (
            <span
              className="wbs-tag-badge"
              title={`タグ: ${tag.name}`}
              style={tag.color ? { borderColor: tag.color, color: tag.color, background: tag.color + '22' } : undefined}
            >
              [{tag.name}]
            </span>
          )}
          {assignees.length > 0 && (
            <span className="wbs-assignee-list" title={`担当: ${assigneeInfo.title}`}>
              {assigneeInfo.shown.map((m) => (
                <span
                  key={m.id}
                  className="wbs-assignee-badge"
                  style={m.color ? { borderColor: m.color } : undefined}
                >
                  {m.name}
                </span>
              ))}
              {assigneeInfo.rest > 0 && (
                <span className="wbs-assignee-badge is-more">他{assigneeInfo.rest}</span>
              )}
            </span>
          )}
        </>
      )}

      <div className={`wbs-actions${moreOpen ? ' is-open' : ''}`}>
        <button className="wbs-act" onClick={onAddChild} title="子タスクを追加" aria-label="子タスクを追加"><BtnLabel icon={CornerDownRight} size={13}>＋子</BtnLabel></button>
        <span className="wbs-more-wrap">
          <button
            ref={moreBtnRef}
            type="button"
            className={`wbs-act${moreHasSet ? ' set' : ''}${moreOpen ? ' active' : ''}`}
            onClick={toggleMore}
            title="その他の操作"
            aria-label="その他の操作"
            aria-expanded={moreOpen}
            aria-haspopup="menu"
          >
            ⋯
          </button>
          {moreOpen &&
            createPortal(
              <div
                ref={moreMenuRef}
                className="wbs-more-pop"
                role="menu"
                style={{ top: morePos.top, left: morePos.left }}
              >
                <button type="button" role="menuitem" onClick={openDetailFromMore}>
                  <MenuIcon icon={FileText} />
                  詳細
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={focusFromMore}
                  title="このタスクだけ表示。親なら配下も表示します"
                >
                  <MenuIcon icon={Filter} />
                  {focusMenuLabel}
                </button>
                <button type="button" role="menuitem" onClick={startEditFromMore}>
                  <MenuIcon icon={Pencil} />
                  名前を編集
                </button>
                <button type="button" role="menuitem" onClick={insertBelow}>
                  <MenuIcon icon={ListPlus} />
                  この下に追加
                </button>
                <button type="button" role="menuitem" onClick={copyTaskFromMore}>
                  <MenuIcon icon={Copy} />
                  {copyingMany ? `コピー（${selectionSize}件）` : 'コピー'}
                </button>
                {clipboardTask && (
                  <button type="button" role="menuitem" onClick={pasteTaskFromMore}>
                    <MenuIcon icon={ClipboardPaste} />
                    {clipCount > 1 ? `貼り付け（${clipCount}件）` : '貼り付け'}
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className={tag ? 'set' : undefined}
                  onClick={openFromMore(onOpenTagPopover)}
                >
                  <MenuIcon icon={Tag} />
                  タグ{tag ? ` · ${tag.name}` : ''}
                </button>
                {canApplyTagToChildren && (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={applyTagToChildren}
                    title="配下のすべてのタスクに、このタグを付けます"
                  >
                    <MenuIcon icon={Tags} />
                    子にタグを付ける
                  </button>
                )}
                <button
                  type="button"
                  role="menuitem"
                  className={assignees.length ? 'set' : undefined}
                  onClick={openFromMore(onOpenAssigneePopover)}
                >
                  <MenuIcon icon={User} />
                  担当者
                  {assignees.length
                    ? ` · ${assignees[0].name}${assignees.length > 1 ? ` 他${assignees.length - 1}` : ''}`
                    : ''}
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className={hasAnyDep ? 'set' : undefined}
                  onClick={openFromMore(onOpenLinkPopover)}
                >
                  <MenuIcon icon={Link2} />
                  依存関係
                </button>
                <button type="button" role="menuitem" onClick={indent}>
                  <MenuIcon icon={ListIndentIncrease} />
                  階層を下げる →
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={outdent}
                  disabled={task.parent_id == null}
                >
                  <MenuIcon icon={ListIndentDecrease} />
                  階層を上げる ←
                </button>
                {isLeaf && (
                  <button
                    type="button"
                    role="menuitem"
                    className={hasDate ? 'set' : undefined}
                    onClick={openFromMore(onOpenDatePopover)}
                  >
                    <MenuIcon icon={CalendarDays} />
                    期間を設定
                  </button>
                )}
              </div>,
              document.body,
            )}
        </span>
        <button
          className="wbs-act wbs-act-del"
          onClick={() => (copyingMany ? onDeleteSelection?.() : actions.deleteTask(task))}
          title={copyingMany ? `${selectionSize}件を削除` : '削除'}
          aria-label={copyingMany ? `${selectionSize}件を削除` : 'タスクを削除'}
        >
          <Trash2 size={13} strokeWidth={2} aria-hidden />
        </button>
      </div>
    </div>
  )
}

function DatePopover({ task, x, y, onClose }) {
  const { actions } = useStore()
  const ref = useRef(null)
  const start = task.start_date ?? task.scheduled_date ?? ''
  const end = task.end_date ?? task.console_end_date ?? ''
  const [startTime, setStartTime] = useState(
    () => normalizeTimeStr(task.start_time) ?? DEFAULT_START_TIME,
  )
  const [endTime, setEndTime] = useState(
    () => normalizeTimeStr(task.end_time) ?? DEFAULT_END_TIME,
  )
  const [timesDirty, setTimesDirty] = useState(false)
  const timesDirtyRef = useRef(false)

  useEffect(() => {
    setStartTime(normalizeTimeStr(task.start_time) ?? DEFAULT_START_TIME)
    setEndTime(normalizeTimeStr(task.end_time) ?? DEFAULT_END_TIME)
    setTimesDirty(false)
    timesDirtyRef.current = false
  }, [task.id, task.start_time, task.end_time])

  useEffect(() => {
    function onDoc(e) {
      if (e.target.closest('[data-slot="popover-content"]')) return
      if (ref.current && !ref.current.contains(e.target)) onClose()
    }
    function onKey(e) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('mousedown', onDoc)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDoc)
      document.removeEventListener('keydown', onKey)
    }
  }, [onClose])

  function setRange(nextStart, nextEnd) {
    const s = nextStart || null
    const e = nextEnd && s && nextEnd < s ? s : nextEnd || null
    actions.setTaskDates(task.id, s, e)
  }

  function applyTimes(nextStartTime = startTime, nextEndTime = endTime) {
    if (!start) return
    const s = start
    const e = end || start
    let st = normalizeTimeStr(nextStartTime) ?? DEFAULT_START_TIME
    let et = normalizeTimeStr(nextEndTime) ?? DEFAULT_END_TIME
    if (s === e && et <= st) {
      const next = addMinutesToDateTime(s, st, TIME_SNAP_MINUTES)
      et = next.time
    }
    actions.setTaskSchedule(task.id, s, e, st, et)
  }

  function shouldPersistTimes() {
    return timesDirtyRef.current || timesDirty || !!(task.start_time || task.end_time)
  }

  function markTimesDirty() {
    timesDirtyRef.current = true
    setTimesDirty(true)
  }

  return (
    <div
      className="wbs-date-pop"
      ref={ref}
      style={{ top: Math.max(8, Math.min(y + 6, window.innerHeight - 420)), left: x }}
    >
      <DatePicker
        inline
        value={start}
        endValue={end}
        onRangeChange={setRange}
        allowClear={false}
      />
      <div className="wbs-date-times">
        <label className="wbs-date-time-field">
          <span>開始時刻</span>
          <TimeInput
            ariaLabel="開始時刻"
            step={TIME_SNAP_MINUTES}
            allowEmpty={false}
            value={startTime}
            onChange={(v) => {
              setStartTime(v)
              markTimesDirty()
              applyTimes(v, endTime)
            }}
          />
        </label>
        <label className="wbs-date-time-field">
          <span>終了時刻</span>
          <TimeInput
            ariaLabel="終了時刻"
            step={TIME_SNAP_MINUTES}
            allowEmpty={false}
            value={endTime}
            onChange={(v) => {
              setEndTime(v)
              markTimesDirty()
              applyTimes(startTime, v)
            }}
          />
        </label>
      </div>
      <div className="wbs-date-summary">
        <span>開始 {start ? `${formatMonthDayJP(start)} ${startTime}` : '未設定'}</span>
        <span>終了 {(end || start) ? `${formatMonthDayJP(end || start)} ${endTime}` : '未設定'}</span>
      </div>
      <div className="wbs-date-actions">
        <button
          className="btn btn-sm"
          onClick={() => {
            actions.setTaskDates(task.id, null, null)
            onClose()
          }}
        >
          クリア
        </button>
        <button
          className="btn btn-sm btn-primary"
          onClick={() => {
            if (shouldPersistTimes()) applyTimes()
            onClose()
          }}
        >
          閉じる
        </button>
      </div>
    </div>
  )
}

function parseTitleLines(text) {
  return text.split(/\r?\n/).map((s) => s.trim()).filter(Boolean)
}

function autoResizeAddChild(el) {
  if (!el) return
  el.style.height = 'auto'
  el.style.height = `${Math.max(el.scrollHeight, 28)}px`
}

function AddChildRow({ parentId, projectId, beforeId, between, depth, onClose }) {
  const { state, actions } = useStore()
  const [title, setTitle] = useState('')
  const ref = useRef(null)
  useEffect(() => {
    ref.current?.focus()
  }, [])

  function submit() {
    const titles = parseTitleLines(title)
    if (titles.length === 0) return
    if (parentId && !beforeId) {
      const parent = state.tasks.find((x) => x.id === parentId)
      if (parent) {
        for (const line of titles) actions.addSubtask(parent, line)
      }
    } else if (parentId) {
      const parent = state.tasks.find((x) => x.id === parentId)
      if (!parent) return
      for (const line of titles) {
        actions.addTask({
          title: line,
          project_id: parent.project_id ?? null,
          parent_id: parent.id,
          scheduled_date: null,
          insert_before_id: beforeId,
        })
      }
    } else {
      for (const line of titles) {
        actions.addTask({
          title: line,
          project_id: projectId ?? null,
          parent_id: null,
          scheduled_date: null,
          ...(beforeId ? { insert_before_id: beforeId } : {}),
        })
      }
    }
    setTitle('')
    if (ref.current) {
      ref.current.style.height = 'auto'
      ref.current.focus()
    }
  }

  return (
    <div className="gantt-name-inner wbs-add-child" style={{ paddingLeft: depth * 12 }}>
      <span className="wbs-no wbs-no-ghost">＋</span>
      <textarea
        ref={ref}
        className="wbs-edit wbs-edit-multiline"
        rows={1}
        value={title}
        placeholder={between ? 'タスク名（改行で複数 · Enter追加 / Esc閉じる）' : '子タスク名（改行で複数 · Enter追加 / Esc閉じる）'}
        onChange={(e) => {
          setTitle(e.target.value)
          autoResizeAddChild(e.target)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            onClose()
            return
          }
          if (e.key !== 'Enter' || e.nativeEvent.isComposing) return
          if (e.shiftKey) return
          e.preventDefault()
          submit()
        }}
        onBlur={() => !title.trim() && onClose()}
      />
    </div>
  )
}
