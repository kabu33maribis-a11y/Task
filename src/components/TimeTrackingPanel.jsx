import { useEffect, useMemo, useState } from 'react'
import { Play, Square, Trash2 } from 'lucide-react'
import { useStore } from '../store/StoreContext.jsx'
import { useFocusSession } from '../lib/focusSession.js'
import { runAppCommand } from '../lib/appCommands.js'
import { isTauri } from '../lib/tauri.js'
import { todayStr, formatMonthDayJP } from '../lib/date.js'
import {
  effortStatus,
  formatDurationInput,
  formatMinutes,
  minutesBetween,
  parseDuration,
  rollupEffort,
  sortEntriesDesc,
} from '../lib/timeTracking.js'
import '../styles/timeTracking.css'

// 全タスク分の集計を 1 回だけ作り、行ごとのコンポーネントで共有する。
let rollupCache = { tasks: null, entries: null, map: new Map() }
function sharedRollup(tasks, entries) {
  if (rollupCache.tasks !== tasks || rollupCache.entries !== entries) {
    rollupCache = { tasks, entries, map: rollupEffort(tasks, entries) }
  }
  return rollupCache.map
}

const EMPTY_ROLLUP = Object.freeze({ estimate: null, actual: 0, ownEstimate: null, ownActual: 0 })

/** 子孫込みの見積・実績（分）。 */
export function useEffort(taskId) {
  const { state } = useStore()
  return sharedRollup(state.tasks, state.timeEntries).get(taskId) ?? EMPTY_ROLLUP
}

function useNow(enabled, intervalMs = 15000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!enabled) return undefined
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), intervalMs)
    return () => clearInterval(id)
  }, [enabled, intervalMs])
  return now
}

const LEVEL_LABEL = { ok: '', near: '見積の 8 割を超えました', over: '見積を超えています' }

/**
 * 見積工数・実績工数（作業記録）の欄。WBS 詳細とコンソールのタスク行で使う。
 * 実績はタイマー（取り組み）の停止時に自動で記録され、ここから手入力・削除もできる。
 */
export default function TimeTrackingPanel({ task, compact = false }) {
  const { state, actions } = useStore()
  const focus = useFocusSession()
  const running = focus?.taskId === task.id
  const now = useNow(running)
  const today = todayStr()

  const [estimateDraft, setEstimateDraft] = useState(formatDurationInput(task.estimate_minutes))
  const [estimateError, setEstimateError] = useState(false)
  const [amount, setAmount] = useState('')
  const [workDate, setWorkDate] = useState(today)
  const [note, setNote] = useState('')
  const [amountError, setAmountError] = useState(false)

  useEffect(() => {
    setEstimateDraft(formatDurationInput(task.estimate_minutes))
    setEstimateError(false)
  }, [task.id, task.estimate_minutes])

  useEffect(() => {
    setAmount('')
    setNote('')
    setAmountError(false)
    setWorkDate(todayStr())
  }, [task.id])

  const rollup = useEffort(task.id)
  const entries = useMemo(
    () => sortEntriesDesc((state.timeEntries ?? []).filter((e) => e.task_id === task.id)),
    [state.timeEntries, task.id],
  )

  const runningMinutes = running ? minutesBetween(focus.startedAt, new Date(now).toISOString()) : 0
  const actual = rollup.actual + runningMinutes
  const hasChildActual = rollup.actual !== rollup.ownActual
  const childEstimateUsed = rollup.estimate != null && rollup.estimate !== rollup.ownEstimate
  const status = effortStatus(rollup.estimate, actual)
  const pct = status.ratio == null ? 0 : Math.min(100, Math.round(status.ratio * 100))

  function commitEstimate() {
    const raw = estimateDraft.trim()
    if (!raw) {
      setEstimateError(false)
      if (task.estimate_minutes != null) actions.setEstimate(task.id, null)
      return
    }
    const min = parseDuration(raw)
    if (min == null) {
      setEstimateError(true)
      return
    }
    setEstimateError(false)
    setEstimateDraft(formatDurationInput(min))
    if (min !== task.estimate_minutes) actions.setEstimate(task.id, min)
  }

  function addEntry() {
    const min = parseDuration(amount)
    if (min == null) {
      setAmountError(true)
      return
    }
    actions.addTimeEntry({ task_id: task.id, minutes: min, work_date: workDate || today, note })
    setAmount('')
    setNote('')
    setAmountError(false)
  }

  const canTime = isTauri() && task.status !== 'DONE'

  return (
    <div className={`tt-panel${compact ? ' is-compact' : ''}`}>
      <div className="tt-summary">
        <label className="tt-estimate">
          <span className="tt-label">見積</span>
          <input
            type="text"
            inputMode="text"
            className={`tt-input${estimateError ? ' is-error' : ''}`}
            value={estimateDraft}
            placeholder={childEstimateUsed ? formatDurationInput(rollup.estimate) : '例: 2h'}
            aria-label="見積工数"
            title="例: 90 / 90m / 1.5h / 1h30m / 1:30 / 0.5d（1日=8時間）"
            onChange={(e) => setEstimateDraft(e.target.value)}
            onBlur={commitEstimate}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
              if (e.key === 'Escape') {
                setEstimateDraft(formatDurationInput(task.estimate_minutes))
                setEstimateError(false)
              }
            }}
          />
        </label>
        <div className="tt-actual">
          <span className="tt-label">実績</span>
          <span className={`tt-actual-value is-${status.level}`}>{formatMinutes(actual)}</span>
          {rollup.estimate != null && (
            <span className="tt-of">/ {formatMinutes(rollup.estimate)}</span>
          )}
        </div>
        {canTime && (
          <button
            type="button"
            className={`tt-timer${running ? ' is-running' : ''}`}
            onClick={() => runAppCommand(running ? 'focus:stop' : 'focus:start', { taskId: task.id })}
            title={running ? '計測を止めて記録する' : '計測を始める（ミニ窓が開きます）'}
          >
            {running ? <Square size={12} strokeWidth={2.4} aria-hidden /> : <Play size={12} strokeWidth={2.4} aria-hidden />}
            {running ? `計測中 ${formatMinutes(runningMinutes)}` : '計測'}
          </button>
        )}
      </div>

      {rollup.estimate != null && (
        <div className={`tt-bar is-${status.level}`} title={LEVEL_LABEL[status.level] || undefined} aria-hidden>
          <span style={{ width: `${pct}%` }} />
        </div>
      )}
      {(childEstimateUsed || hasChildActual) && (
        <p className="tt-note">
          子タスクを含む合計です
          {childEstimateUsed ? `（見積は子の合計${rollup.ownEstimate != null ? `。このタスク自身の見積 ${formatMinutes(rollup.ownEstimate)} は使っていません` : ''}）` : ''}
        </p>
      )}
      {status.level === 'over' && <p className="tt-note is-over">{LEVEL_LABEL.over}</p>}

      <div className="tt-adder">
        <input
          type="text"
          className={`tt-input tt-amount${amountError ? ' is-error' : ''}`}
          value={amount}
          placeholder="30m"
          aria-label="作業時間"
          title="例: 30 / 45m / 1.5h / 1h30m"
          onChange={(e) => {
            setAmount(e.target.value)
            setAmountError(false)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') addEntry()
          }}
        />
        <input
          type="date"
          className="tt-input tt-date"
          value={workDate}
          aria-label="作業日"
          onChange={(e) => setWorkDate(e.target.value)}
        />
        <input
          type="text"
          className="tt-input tt-memo"
          value={note}
          placeholder="メモ（任意）"
          aria-label="作業メモ"
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') addEntry()
          }}
        />
        <button type="button" className="wbs-detail-textbtn" onClick={addEntry} disabled={!amount.trim()}>
          記録
        </button>
      </div>

      {entries.length > 0 && (
        <ul className="tt-entries">
          {entries.map((e) => (
            <li key={e.id}>
              <span className="tt-entry-date">{formatMonthDayJP(e.work_date)}</span>
              <span className="tt-entry-min">{formatMinutes(e.minutes)}</span>
              <span className="tt-entry-note">{e.note || (e.started_at ? 'タイマー' : '')}</span>
              <button
                type="button"
                className="tt-entry-del"
                onClick={() => actions.deleteTimeEntry(e.id)}
                aria-label="この記録を削除"
                title="この記録を削除"
              >
                <Trash2 size={12} strokeWidth={2} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** タスク行に出す小さな工数バッジ（見積か実績があるときだけ）。 */
export function EffortBadge({ estimate, actual }) {
  if (estimate == null && !actual) return null
  const status = effortStatus(estimate, actual)
  const text = estimate != null ? `${formatDurationInput(actual) || '0m'}/${formatDurationInput(estimate)}` : formatDurationInput(actual)
  return (
    <span
      className={`tt-badge is-${status.level}`}
      title={`実績 ${formatMinutes(actual)}${estimate != null ? ` / 見積 ${formatMinutes(estimate)}` : ''}`}
    >
      {text}
    </span>
  )
}
