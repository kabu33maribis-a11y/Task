// main ウィンドウ ⇔ ミニ窓（常に最前面）のブリッジ。
//
// 状態は main の store だけが持つ。ミニ窓は DB に触れず、ここから送る `mini:state` を描画し、
// 操作は意図イベントで返す:
//   mini:ready / mini:complete {taskId} / mini:switch {taskId} / mini:stop / mini:open-main {taskId}
//   mini:return（割り込み前のタスクに戻る）/ mini:capture {title, start}（割り込みメモ）
//   mini:checklist-toggle {itemId} / mini:note {note} / mini:timebox {minutes|null} / mini:timebox-due {endsAt}
// payload の組み立て・戻り先の判定は src/lib/miniState.js（純関数）。
// 仕様: docs/features/mini_window_specification.md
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
import { todayPicks } from '../lib/dailyFlow.js'
import { uid } from '../lib/id.js'
import {
  getFocus,
  onFocusEnded,
  setFocusNote,
  setFocusTimebox,
  startFocus,
  stopFocus,
  useFocusSession,
} from '../lib/focusSession.js'
import {
  CAPTURE_MAX_LENGTH,
  buildMiniState,
  nextPick,
  popReturn,
  pushReturn,
  retainReturn,
  sanitizeLine,
  shouldNotifyTimebox,
} from '../lib/miniState.js'
import { timerEntryDraft } from '../lib/timeTracking.js'
import { startWorkPatch } from '../lib/workflow.js'

const MINI_LABEL = 'mini'

// useMiniBridge は App（main ウィンドウ）からしか呼ばれないが、ミニ窓ルートでは念のため無効にする。
function isMainWindow() {
  return isTauri() && window.location.hash !== '#mini'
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

  const payload = useMemo(
    () => buildMiniState({
      tasks: state.tasks,
      projectMap,
      focus,
      today,
      timeEntries: state.timeEntries,
      checklistItems: state.checklistItems,
      recurringRules: state.recurringRules,
    }),
    [state.tasks, state.timeEntries, state.checklistItems, state.recurringRules, projectMap, focus, today],
  )
  const payloadJson = useMemo(() => JSON.stringify(payload), [payload])

  const latest = useRef({})
  latest.current = { payload, state, actions, openTaskById, today }
  const lastSentRef = useRef(null)
  // 「今やる」で追加したタスク。store に入ってから取り組みを始める（入る前に始めると「削除された」扱いで止まる）。
  const pendingStartRef = useRef(null)
  const notifiedTimeboxRef = useRef(null)

  /**
   * 取り組みを始める。未着手のタスクは「進行中」にする。
   * interrupt: いまの取り組みを戻り先に積む（本体の ▶・ミニ窓の「今やる」）
   * returnTo: 戻り先を明示する（戻る操作）。どちらもなければ戻り先はそのまま
   */
  const begin = (taskId, { interrupt = false, returnTo } = {}) => {
    const { state: s, actions: a } = latest.current
    const task = s.tasks.find((t) => t.id === taskId)
    if (startWorkPatch(task)) a.setWorkflowState(taskId, 'doing')
    const cur = getFocus()
    let stack
    if (returnTo) stack = returnTo
    else if (interrupt && cur && cur.taskId !== taskId) stack = pushReturn(cur.returnTo, cur.taskId, taskId)
    else stack = retainReturn(cur?.returnTo, taskId)
    startFocus(taskId, { returnTo: stack })
  }

  /** 戻り先があれば戻る。戻れたら true。 */
  const resumeReturn = () => {
    const cur = getFocus()
    const back = cur ? popReturn(cur.returnTo, latest.current.state.tasks) : null
    if (!back) return false
    begin(back.taskId, { returnTo: back.rest })
    return true
  }

  // 取り組み中のタスクが削除・別画面で完了されたら、割り込み前のタスクに戻る（なければ終える）。
  useEffect(() => {
    if (focus && (!focusedTask || focusedTask.status === 'DONE')) {
      if (!resumeReturn()) stopFocus()
    }
    // begin / resumeReturn は latest 経由で最新の state を読むので依存に入れない
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus, focusedTask])

  // 「今やる」で追加したタスクが store に入ったら取り組みを始める。
  useEffect(() => {
    const pending = pendingStartRef.current
    if (!pending || !state.tasks.some((t) => t.id === pending)) return
    pendingStartRef.current = null
    begin(pending, { interrupt: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.tasks])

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

  // タイムボックスの終了をデスクトップ通知する。ミニ窓からの mini:timebox-due と、この timeout の早い方で 1 回だけ。
  // （main が非表示だとタイマーが間引かれて遅れることがあるので、表示中のミニ窓からも知らせてもらう）
  const notifyTimebox = (endsAt) => {
    const cur = getFocus()
    if (!cur?.timebox || cur.timebox.endsAt !== endsAt) return
    if (notifiedTimeboxRef.current === endsAt) return
    if (!shouldNotifyTimebox(endsAt, Date.now())) return
    notifiedTimeboxRef.current = endsAt
    const task = latest.current.state.tasks.find((t) => t.id === cur.taskId)
    invoke('notify_timebox', {
      taskId: cur.taskId,
      title: task?.title ?? '',
      minutes: cur.timebox.minutes,
    }).catch((e) => console.error('notify timebox failed', e))
  }
  const timeboxEndsAt = focus?.timebox?.endsAt ?? null
  useEffect(() => {
    if (!active || !timeboxEndsAt) return undefined
    const ms = Date.parse(timeboxEndsAt) - Date.now()
    const id = setTimeout(() => notifyTimebox(timeboxEndsAt), Math.max(0, ms))
    return () => clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, timeboxEndsAt])

  useAppCommands({
    'focus:start': (p) => {
      if (!active || !p?.taskId) return
      // 本体から別タスクを始めたら割り込みとして扱い、いまのタスクを戻り先に積む。
      begin(p.taskId, { interrupt: true })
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
      if (getFocus()?.taskId !== taskId) return
      // 割り込みを終えたら元のタスクへ。なければ今日の3つの次へ。
      if (resumeReturn()) return
      const next = nextPick(todayPicks(s.tasks, d), taskId)
      if (next) begin(next.id)
      else stopFocus()
    })
    on('mini:switch', ({ taskId }) => {
      const task = latest.current.state.tasks.find((t) => t.id === taskId)
      if (task && task.status === 'TODO') begin(taskId)
    })
    on('mini:return', () => {
      resumeReturn()
    })
    on('mini:stop', () => stopFocus())
    on('mini:open-main', ({ taskId }) => {
      latest.current.openTaskById?.(taskId ?? null)
    })
    on('mini:capture', ({ title, start }) => {
      const name = sanitizeLine(title, CAPTURE_MAX_LENGTH)
      if (!name) return
      const { actions: a, today: d } = latest.current
      const id = uid('t')
      // メモは受信箱（日付なし）へ。「今やる」は今日の日付で追加してすぐ取り組む。
      a.addTask({ preset_id: id, title: name, scheduled_date: start ? d : null })
      if (start) pendingStartRef.current = id
    })
    on('mini:checklist-toggle', ({ itemId }) => {
      const { state: s, actions: a } = latest.current
      const item = (s.checklistItems ?? []).find((i) => i.id === itemId)
      // 取り組み中のタスクの項目だけ受け付ける
      if (item && item.task_id === getFocus()?.taskId) a.toggleChecklistItem(itemId)
    })
    on('mini:note', ({ note }) => setFocusNote(typeof note === 'string' ? note : ''))
    on('mini:timebox', ({ minutes }) => setFocusTimebox(minutes ?? null))
    on('mini:timebox-due', ({ endsAt }) => {
      if (typeof endsAt === 'string') notifyTimebox(endsAt)
    })

    return () => {
      cancelled = true
      for (const un of unlisteners) un()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active])
}
