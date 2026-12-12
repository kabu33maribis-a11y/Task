// main ウィンドウ ⇔ ミニ窓（常に最前面）のブリッジ。
//
// 状態は main の store だけが持つ。ミニ窓は DB に触れず、ここから送る `mini:state` を描画し、
// 操作は意図イベント（mini:complete / mini:switch / mini:stop / mini:open-main / mini:ready）で返す。
//
//   useMiniBridge({ openTaskById: (taskId) => void }) — main の Shell で 1 回だけ呼ぶ。
//   appCommands: 'focus:start' {taskId} / 'focus:stop' / 'mini:toggle'

import { useEffect, useMemo, useRef } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { emitTo, listen } from '@tauri-apps/api/event'
import { useStore, useProjectMap } from '../store/StoreContext.jsx'
import { useAppCommands } from '../lib/appCommands.js'
import { isTauri } from '../lib/tauri.js'
import { todayStr } from '../lib/date.js'
import { isWaiting, todayPicks, waitingLabel } from '../lib/dailyFlow.js'
import { onFocusEnded, startFocus, stopFocus, useFocusSession } from '../lib/focusSession.js'
import { timerEntryDraft } from '../lib/timeTracking.js'
import { startWorkPatch } from '../lib/workflow.js'

const MINI_LABEL = 'mini'

// useMiniBridge は App（main ウィンドウ）からしか呼ばれないが、ミニ窓ルートでは念のため無効にする。
function isMainWindow() {
  return isTauri() && window.location.hash !== '#mini'
}

function isUnfinished(task) {
  return !!task && task.status === 'TODO' && !isWaiting(task)
}

/** 次に取り組む候補: 今日の3つのうち、現在より後ろの未完了 → 先頭に戻って未完了。 */
export function nextPick(picks, currentId) {
  const idx = picks.findIndex((t) => t.id === currentId)
  const ordered = idx >= 0 ? [...picks.slice(idx + 1), ...picks.slice(0, idx)] : picks
  return ordered.find((t) => t.id !== currentId && isUnfinished(t)) ?? null
}

/** ミニ窓に送る payload（純関数）。 */
export function buildMiniState({ tasks, projectMap, focus, today }) {
  const picks = todayPicks(tasks, today)
  const task = focus ? tasks.find((t) => t.id === focus.taskId) ?? null : null
  const next = nextPick(picks, task?.id ?? null)
  return {
    task: task
      ? {
          id: task.id,
          title: task.title,
          projectName: (task.project_id && projectMap.get(task.project_id)?.name) || '',
          status: task.status,
          waitingLabel: waitingLabel(task, today) || undefined,
        }
      : null,
    startedAt: task ? focus.startedAt : null,
    picks: picks.map((t, i) => ({
      id: t.id,
      title: t.title,
      status: t.status,
      order: t.today_pick_order ?? i + 1,
    })),
    next: next ? { id: next.id, title: next.title } : null,
  }
}

function sendState(payload) {
  emitTo(MINI_LABEL, 'mini:state', payload).catch(() => {
    /* ミニ窓が閉じている */
  })
}

export function useMiniBridge({ openTaskById } = {}) {
  const active = useMemo(isMainWindow, [])
  const { state, actions } = useStore()
  const projectMap = useProjectMap()
  const focus = useFocusSession()
  const today = todayStr()

  const focusedTask = focus ? state.tasks.find((t) => t.id === focus.taskId) ?? null : null

  // 取り組み中のタスクが削除・別画面で完了されたら取り組みを終える。
  useEffect(() => {
    if (focus && (!focusedTask || focusedTask.status === 'DONE')) stopFocus()
  }, [focus, focusedTask])

  const payload = useMemo(
    () => buildMiniState({ tasks: state.tasks, projectMap, focus, today }),
    [state.tasks, projectMap, focus, today],
  )
  const payloadJson = useMemo(() => JSON.stringify(payload), [payload])

  const latest = useRef({})
  latest.current = { payload, state, actions, openTaskById, today }
  const lastSentRef = useRef(null)

  // 取り組みを始める。未着手のタスクは「進行中」にする。
  const begin = (taskId) => {
    const { state: s, actions: a } = latest.current
    const task = s.tasks.find((t) => t.id === taskId)
    if (startWorkPatch(task)) a.setWorkflowState(taskId, 'doing')
    startFocus(taskId)
  }

  // 変化があったときだけ送る。
  useEffect(() => {
    if (!active) return
    if (lastSentRef.current === payloadJson) return
    lastSentRef.current = payloadJson
    sendState(JSON.parse(payloadJson))
  }, [active, payloadJson])

  // 取り組みが終わったら作業記録として保存する（main ウィンドウだけ）。
  useEffect(() => {
    if (!active) return undefined
    return onFocusEnded((session) => {
      const draft = timerEntryDraft(session)
      if (draft) latest.current.actions.addTimeEntry(draft)
    })
  }, [active])

  useAppCommands({
    'focus:start': (p) => {
      if (!active || !p?.taskId) return
      begin(p.taskId)
      invoke('open_mini_window').catch((e) => console.error('open mini window failed', e))
    },
    'focus:stop': () => {
      if (!active) return
      stopFocus()
    },
    'mini:toggle': () => {
      if (!active) return
      invoke('toggle_mini_window').catch((e) => console.error('toggle mini window failed', e))
    },
  })

  useEffect(() => {
    if (!active) return undefined
    let cancelled = false
    const unlisteners = []
    const on = (name, fn) => {
      listen(name, (e) => fn(e.payload ?? {}))
        .then((un) => {
          if (cancelled) un()
          else unlisteners.push(un)
        })
        .catch((e) => console.error(`listen ${name} failed`, e))
    }

    on('mini:ready', () => {
      lastSentRef.current = JSON.stringify(latest.current.payload)
      sendState(latest.current.payload)
    })
    on('mini:complete', ({ taskId }) => {
      const { state: s, actions: a, today: d } = latest.current
      const task = s.tasks.find((t) => t.id === taskId)
      if (!task) return
      if (task.status === 'TODO') a.toggleComplete(taskId)
      const next = nextPick(todayPicks(s.tasks, d), taskId)
      if (next) begin(next.id)
      else stopFocus()
    })
    on('mini:switch', ({ taskId }) => {
      const task = latest.current.state.tasks.find((t) => t.id === taskId)
      if (task && task.status === 'TODO') begin(taskId)
    })
    on('mini:stop', () => stopFocus())
    on('mini:open-main', ({ taskId }) => {
      latest.current.openTaskById?.(taskId ?? null)
    })

    return () => {
      cancelled = true
      for (const un of unlisteners) un()
    }
  }, [active])
}
