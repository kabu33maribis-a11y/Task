// ミニ窓（常に最前面・枠なし）。いま取り組んでいる 1 件と経過時間、見積の進み具合、チェックリスト、
// 次の予定、取り組みメモ、割り込み前のタスクへの戻り、今日の3つ、割り込みメモ、タイムボックスを出す。
//
// DB・store には一切触れない。main ウィンドウ（src/hooks/useMiniBridge.js）から届く
// `mini:state` を描画し、操作は意図イベントで main に返すだけ。高さは内容に合わせて Rust 側で調整する。
// 仕様: docs/features/mini_window_specification.md

import { useCallback, useEffect, useRef, useState } from 'react'
import { invoke } from '@tauri-apps/api/core'
import { emit, listen } from '@tauri-apps/api/event'
import { ChevronDown, Clock, CornerUpLeft, Pencil, Square, SquareCheck, Timer } from 'lucide-react'
import { applyTheme, getSavedTheme, THEME_STORAGE_KEY } from '../lib/theme.js'
import {
  CAPTURE_MAX_LENGTH,
  FOCUS_NOTE_MAX_LENGTH,
  TIMEBOX_PRESETS,
  formatUntil,
  nextUpcoming,
} from '../lib/miniState.js'
import { effortStatus, formatDurationInput, formatMinutes } from '../lib/timeTracking.js'
import '../styles/mini.css'

const CIRCLED = ['①', '②', '③', '④', '⑤']
const READY_RETRY_MS = 1000
const SEAL_MS = 520
const FLASH_MS = 1600
/** 次の予定がこれ以内なら強調する。 */
const SOON_MS = 10 * 60 * 1000
const ICON = { size: 12, strokeWidth: 2, 'aria-hidden': true }

function pad2(n) {
  return String(n).padStart(2, '0')
}

/** h:mm:ss（経過時間） */
function formatElapsed(ms) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return `${h}:${pad2(m)}:${pad2(s)}`
}

/** m:ss（1 時間以上は h:mm:ss）。タイムボックスの残り用。 */
function formatClock(ms) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return h ? `${h}:${pad2(m)}:${pad2(s)}` : `${m}:${pad2(s)}`
}

function formatHm(iso) {
  const d = new Date(iso)
  return `${d.getHours()}:${pad2(d.getMinutes())}`
}

/** IME 変換中の Enter は確定であって送信ではない。 */
function isComposing(e) {
  return e.nativeEvent?.isComposing || e.keyCode === 229
}

function send(name, payload) {
  emit(name, payload).catch((e) => console.error(`emit ${name} failed`, e))
}

/** 1 秒ごとの現在時刻（経過・残り・次の予定の表示用）。 */
function useNow() {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [])
  return now
}

/** main からの状態を受け取る。届くまで 1 秒ごとに mini:ready を送り直す。 */
function useMiniState() {
  const [state, setState] = useState(null)
  const received = useRef(false)

  useEffect(() => {
    let cancelled = false
    let unlisten
    let timer
    listen('mini:state', (e) => {
      received.current = true
      setState(e.payload ?? null)
    }).then((fn) => {
      if (cancelled) {
        fn()
        return
      }
      unlisten = fn
      const ping = () => {
        if (cancelled || received.current) return
        send('mini:ready', {})
        timer = setTimeout(ping, READY_RETRY_MS)
      }
      ping()
    })
    return () => {
      cancelled = true
      clearTimeout(timer)
      unlisten?.()
    }
  }, [])

  return state
}

/** 本体でテーマを変えたら追従する（localStorage は同一オリジンで共有）。 */
function useThemeSync() {
  useEffect(() => {
    function onStorage(e) {
      if (e.key === THEME_STORAGE_KEY) applyTheme(getSavedTheme())
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])
}

/** ウィンドウの高さを内容に合わせる（幅は固定）。 */
function useFitWindow(ref) {
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === 'undefined') return undefined
    let last = 0
    let frame = 0
    const fit = () => {
      frame = 0
      const h = Math.ceil(el.getBoundingClientRect().height)
      if (!h || h === last) return
      last = h
      invoke('fit_mini_window', { height: h }).catch((e) => console.error('fit mini window failed', e))
    }
    const ro = new ResizeObserver(() => {
      if (!frame) frame = requestAnimationFrame(fit)
    })
    ro.observe(el)
    return () => {
      ro.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [ref])
}

function PickChips({ picks, currentId, onSwitch }) {
  if (!picks?.length) return null
  return (
    <div className="mini-picks" role="group" aria-label="今日の3つ">
      {picks.map((p, i) => {
        const done = p.status === 'DONE'
        const current = p.id === currentId
        return (
          <button
            key={p.id}
            type="button"
            className={`mini-chip${done ? ' mini-chip-done' : ''}`}
            aria-current={current ? 'true' : undefined}
            disabled={done || current}
            title={p.title}
            onClick={() => onSwitch(p.id)}
          >
            {CIRCLED[(p.order ?? i + 1) - 1] ?? CIRCLED[i]} {p.title}
          </button>
        )
      })}
    </div>
  )
}

function EmptyBody({ picks, onSwitch }) {
  const open = picks?.filter((p) => p.status !== 'DONE') ?? []
  if (!open.length) {
    return <p className="mini-empty">本体で『ミニ窓で開始』を選ぶか、下の欄から追加して「今やる」</p>
  }
  return (
    <>
      <ul className="mini-pick-list">
        {picks.map((p, i) => (
          <li key={p.id}>
            <button
              type="button"
              className="mini-pick-row"
              disabled={p.status === 'DONE'}
              title={p.title}
              onClick={() => onSwitch(p.id)}
            >
              <span className="mini-pick-num">{CIRCLED[(p.order ?? i + 1) - 1] ?? CIRCLED[i]}</span>
              <span>{p.title}</span>
            </button>
          </li>
        ))}
      </ul>
      <div className="mini-pick-hint">今日の3つから選んで開始</div>
    </>
  )
}

/** 見積に対する進み具合（記録済み + いまの計測分）。 */
function EffortLine({ effort, elapsedMs }) {
  if (!effort) return null
  const live = (Number(effort.actual) || 0) + Math.floor(Math.max(0, elapsedMs) / 60000)
  if (effort.estimate == null) {
    if (live < 1) return null
    return (
      <div className="mini-effort" title={`実績 ${formatMinutes(live)}（見積なし）`}>
        <span className="mini-effort-text">累計 {formatDurationInput(live)}</span>
      </div>
    )
  }
  const { ratio, level } = effortStatus(effort.estimate, live)
  return (
    <div
      className={`mini-effort is-${level}`}
      title={`実績 ${formatMinutes(live)} / 見積 ${formatMinutes(effort.estimate)}`}
    >
      <div className="mini-effort-bar" aria-hidden="true">
        <span style={{ width: `${Math.min(100, Math.round((ratio ?? 0) * 100))}%` }} />
      </div>
      <span className="mini-effort-text">
        {formatDurationInput(live) || '0m'} / {formatDurationInput(effort.estimate)}
      </span>
    </div>
  )
}

/** チェックリスト: 次の未チェック項目をその場でチェックでき、▾ で全件を開く。 */
function ChecklistLine({ items, onToggle }) {
  const [open, setOpen] = useState(false)
  if (!items?.length) return null
  const doneCount = items.filter((i) => i.done).length
  const nextItem = items.find((i) => !i.done)
  return (
    <div className="mini-check">
      <div className="mini-check-row">
        {nextItem ? (
          <>
            <button
              type="button"
              className="mini-check-box"
              title={`チェックする: ${nextItem.title}`}
              aria-label={`チェックする: ${nextItem.title}`}
              onClick={() => onToggle(nextItem.id)}
            >
              <Square {...ICON} />
            </button>
            <span className="mini-check-title" title={nextItem.title}>
              {nextItem.title}
            </span>
          </>
        ) : (
          <span className="mini-check-title mini-check-all">
            <SquareCheck {...ICON} /> チェックリスト完了
          </span>
        )}
        <button
          type="button"
          className="mini-check-count"
          aria-expanded={open}
          title={open ? 'チェックリストを閉じる' : 'チェックリストを全部表示'}
          onClick={() => setOpen((v) => !v)}
        >
          {doneCount}/{items.length}
          <ChevronDown {...ICON} className={open ? 'is-open' : undefined} />
        </button>
      </div>
      {open && (
        <ul className="mini-check-list">
          {items.map((i) => (
            <li key={i.id}>
              <button
                type="button"
                className={`mini-check-item${i.done ? ' is-done' : ''}`}
                title={i.title}
                aria-pressed={i.done}
                onClick={() => onToggle(i.id)}
              >
                {i.done ? <SquareCheck {...ICON} /> : <Square {...ICON} />}
                <span>{i.title}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}

/** 次の予定（今日の開始時刻・期限）までの時間。 */
function UpcomingLine({ events, now }) {
  const ev = nextUpcoming(events, now)
  if (!ev) return null
  const ms = Date.parse(ev.at) - now
  const label = ev.kind === 'due' ? '〆' : '開始'
  return (
    <div
      className={`mini-upcoming${ms <= SOON_MS ? ' is-soon' : ''}`}
      title={`${formatHm(ev.at)} ${label}: ${ev.title}`}
    >
      <Clock {...ICON} />
      <span className="mini-upcoming-time">{formatHm(ev.at)}</span>
      {ev.kind === 'due' && <span className="mini-upcoming-kind">〆</span>}
      <span className="mini-upcoming-title">{ev.title}</span>
      <span className="mini-upcoming-until">あと{formatUntil(ms)}</span>
    </div>
  )
}

/** 取り組みメモ。停止・切り替え・完了で作業記録のメモになる。 */
function NoteLine({ note }) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const skipBlur = useRef(false)

  function beginEdit() {
    setDraft(note ?? '')
    skipBlur.current = false
    setEditing(true)
  }
  function commit() {
    if (skipBlur.current) return
    skipBlur.current = true
    if (draft.trim() !== (note ?? '')) send('mini:note', { note: draft })
    setEditing(false)
  }
  function cancel() {
    skipBlur.current = true
    setEditing(false)
  }

  if (editing) {
    return (
      <input
        className="mini-input mini-note-input"
        autoFocus
        value={draft}
        maxLength={FOCUS_NOTE_MAX_LENGTH}
        placeholder="どこまでやったか（停止・切り替えで作業記録に残る）"
        aria-label="取り組みメモ"
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (isComposing(e)) return
          if (e.key === 'Enter') {
            e.preventDefault()
            commit()
          } else if (e.key === 'Escape') {
            e.preventDefault()
            cancel()
          }
        }}
      />
    )
  }
  return (
    <button
      type="button"
      className={`mini-note${note ? ' has-note' : ''}`}
      title={note ? `メモ: ${note}（クリックで編集）` : '取り組みメモを書く（停止・切り替えで作業記録に残る）'}
      onClick={beginEdit}
    >
      <Pencil {...ICON} />
      <span>{note || 'メモ（どこまでやったか）'}</span>
    </button>
  )
}

/** 割り込みメモ: Enter で受信箱へ、Ctrl+Enter / 「今やる」で追加してすぐ取り組む。 */
function CaptureRow() {
  const [text, setText] = useState('')
  const [flash, setFlash] = useState('')
  const flashTimer = useRef(null)

  useEffect(() => () => clearTimeout(flashTimer.current), [])

  function submit(start) {
    const title = text.trim()
    if (!title) return
    send('mini:capture', { title, start })
    setText('')
    setFlash(start ? '追加して開始しました' : '受信箱に追加しました')
    clearTimeout(flashTimer.current)
    flashTimer.current = setTimeout(() => setFlash(''), FLASH_MS)
  }

  return (
    <div className="mini-capture">
      <input
        className="mini-input"
        value={text}
        maxLength={CAPTURE_MAX_LENGTH}
        placeholder={flash || '割り込みメモ（Enter で受信箱へ）'}
        aria-label="割り込みメモ"
        title="Enter: 受信箱に追加 / Ctrl+Enter: 追加してすぐ取り組む"
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if (isComposing(e)) return
          if (e.key === 'Enter') {
            e.preventDefault()
            submit(e.ctrlKey || e.metaKey)
          } else if (e.key === 'Escape') {
            e.preventDefault()
            setText('')
            e.currentTarget.blur()
          }
        }}
      />
      <button
        type="button"
        className="mini-btn mini-capture-now"
        disabled={!text.trim()}
        title="追加してすぐ取り組む（いまのタスクは「戻る」で再開できる）"
        onClick={() => submit(true)}
      >
        今やる
      </button>
      <span className="mini-sr-only" role="status">
        {flash}
      </span>
    </div>
  )
}

function TimeboxChip({ timebox, now, open, onToggle }) {
  if (!timebox) {
    return (
      <button
        type="button"
        className="mini-icon-btn"
        title="タイムボックス（時間を区切る）"
        aria-label="タイムボックス"
        aria-expanded={open}
        onClick={onToggle}
      >
        <Timer {...ICON} />
      </button>
    )
  }
  const ms = Date.parse(timebox.endsAt) - now
  const over = ms <= 0
  return (
    <button
      type="button"
      className={`mini-timebox${over ? ' is-over' : ''}`}
      title={`タイムボックス ${timebox.minutes}分（${formatHm(timebox.endsAt)} まで）`}
      aria-expanded={open}
      onClick={onToggle}
    >
      <Timer {...ICON} />
      {over ? `時間 +${formatClock(-ms)}` : formatClock(ms)}
    </button>
  )
}

function TimeboxMenu({ timebox, onPick }) {
  return (
    <div className="mini-timebox-menu" role="group" aria-label="タイムボックス">
      <span className="mini-timebox-label">区切る</span>
      {TIMEBOX_PRESETS.map((m) => (
        <button key={m} type="button" className="mini-btn" onClick={() => onPick(m)}>
          {m}分
        </button>
      ))}
      {timebox && (
        <button type="button" className="mini-btn" onClick={() => onPick(null)}>
          解除
        </button>
      )}
    </div>
  )
}

export default function MiniApp() {
  useThemeSync()
  const rootRef = useRef(null)
  useFitWindow(rootRef)
  const state = useMiniState()
  const now = useNow()
  const task = state?.task ?? null
  const startedMs = task && state?.startedAt ? Date.parse(state.startedAt) : NaN
  const elapsedMs = Number.isFinite(startedMs) ? now - startedMs : null
  const timebox = task ? state?.timebox ?? null : null
  const [sealFor, setSealFor] = useState(null) // 完了の朱印を出しているタスク id
  const [boxMenu, setBoxMenu] = useState(false)
  const sealTimer = useRef(null)
  const dueSent = useRef(null)

  useEffect(() => () => clearTimeout(sealTimer.current), [])

  // タイムボックスが終わったら main に知らせる（通知は main が 1 回だけ出す）。
  useEffect(() => {
    if (!timebox || dueSent.current === timebox.endsAt) return
    if (Date.parse(timebox.endsAt) <= now) {
      dueSent.current = timebox.endsAt
      send('mini:timebox-due', { endsAt: timebox.endsAt })
    }
  }, [timebox, now])

  // 取り組みが終わったらタイムボックスの選択も閉じる
  useEffect(() => {
    if (!task) setBoxMenu(false)
  }, [task])

  const onSwitch = useCallback((taskId) => send('mini:switch', { taskId }), [])
  const onToggleCheck = useCallback((itemId) => send('mini:checklist-toggle', { itemId }), [])

  function onComplete() {
    if (!task || sealFor) return
    const taskId = task.id
    setSealFor(taskId)
    // 朱印を一瞬見せてから main に完了を依頼する。
    sealTimer.current = setTimeout(() => {
      send('mini:complete', { taskId })
      setSealFor(null)
    }, SEAL_MS)
  }

  function onPickTimebox(minutes) {
    send('mini:timebox', { minutes })
    setBoxMenu(false)
  }

  function onClose() {
    import('@tauri-apps/api/window')
      .then(({ getCurrentWindow }) => getCurrentWindow().close())
      .catch((e) => console.error('close mini failed', e))
  }

  return (
    <div className="mini" ref={rootRef}>
      <div className="mini-bar" data-tauri-drag-region>
        <span className="mini-bar-drag" data-tauri-drag-region>
          いま
        </span>
        {task && (
          <TimeboxChip timebox={timebox} now={now} open={boxMenu} onToggle={() => setBoxMenu((v) => !v)} />
        )}
        <button
          type="button"
          className="mini-icon-btn"
          title="本体を開く"
          onClick={() => send('mini:open-main', { taskId: task?.id ?? null })}
        >
          本体
        </button>
        <button type="button" className="mini-icon-btn" title="閉じる" aria-label="閉じる" onClick={onClose}>
          ×
        </button>
      </div>

      {task && boxMenu && <TimeboxMenu timebox={timebox} onPick={onPickTimebox} />}

      <div className="mini-body">
        {state == null ? (
          <p className="mini-empty">本体と接続しています…</p>
        ) : task ? (
          <>
            <div className="mini-head">
              <div className="mini-title-wrap">
                <h1 className="mini-title" title={task.title}>
                  {task.title}
                </h1>
                {(task.projectName || task.waitingLabel) && (
                  <div className="mini-sub">
                    {[task.projectName, task.waitingLabel].filter(Boolean).join(' · ')}
                  </div>
                )}
              </div>
              {elapsedMs != null && (
                <div className="mini-elapsed" aria-label="経過時間">
                  {formatElapsed(elapsedMs)}
                </div>
              )}
            </div>
            <EffortLine effort={state.effort} elapsedMs={elapsedMs ?? 0} />
            <ChecklistLine key={`c-${task.id}`} items={state.checklist} onToggle={onToggleCheck} />
            <UpcomingLine events={state.upcoming} now={now} />
            <NoteLine key={`n-${task.id}-${state.startedAt}`} note={state.note} />
            {state.returnTo && (
              <button
                type="button"
                className="mini-return"
                disabled={!!sealFor}
                title={`割り込み前のタスクに戻る: ${state.returnTo.title}`}
                onClick={() => send('mini:return', {})}
              >
                <CornerUpLeft {...ICON} />
                <span className="mini-return-title">{state.returnTo.title}</span>
                <span className="mini-return-suffix">に戻る</span>
              </button>
            )}
            <PickChips picks={state.picks} currentId={task.id} onSwitch={onSwitch} />
            <div className="mini-actions">
              <button
                type="button"
                className="mini-btn mini-btn-done"
                disabled={task.status !== 'TODO' || !!sealFor}
                onClick={onComplete}
              >
                完了
              </button>
              <button
                type="button"
                className="mini-btn"
                disabled={!state.next || !!sealFor}
                title={state.next ? `次へ: ${state.next.title}` : '次の候補がありません'}
                onClick={() => state.next && onSwitch(state.next.id)}
              >
                次へ
              </button>
              <button type="button" className="mini-btn" disabled={!!sealFor} onClick={() => send('mini:stop', {})}>
                停止
              </button>
            </div>
          </>
        ) : (
          <>
            <EmptyBody picks={state.picks} onSwitch={onSwitch} />
            <UpcomingLine events={state.upcoming} now={now} />
          </>
        )}
      </div>

      {state != null && <CaptureRow />}

      {sealFor && sealFor === task?.id && (
        <div className="mini-seal" aria-hidden="true">
          完
        </div>
      )}
    </div>
  )
}
