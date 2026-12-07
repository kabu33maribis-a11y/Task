// ミニ窓（常に最前面・枠なし）。いま取り組んでいる 1 件と経過時間、今日の3つを出す。
//
// DB・store には一切触れない。main ウィンドウ（src/hooks/useMiniBridge.js）から届く
// `mini:state` を描画し、操作は意図イベントで main に返すだけ。

import { useCallback, useEffect, useRef, useState } from 'react'
import { emit, listen } from '@tauri-apps/api/event'
import { applyTheme, getSavedTheme, THEME_STORAGE_KEY } from '../lib/theme.js'
import '../styles/mini.css'

const CIRCLED = ['①', '②', '③', '④', '⑤']
const READY_RETRY_MS = 1000
const SEAL_MS = 520

function formatElapsed(ms) {
  const total = Math.max(0, Math.floor(ms / 1000))
  const h = Math.floor(total / 3600)
  const m = Math.floor((total % 3600) / 60)
  const s = total % 60
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
}

function send(name, payload) {
  emit(name, payload).catch((e) => console.error(`emit ${name} failed`, e))
}

function useElapsed(startedAt) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!startedAt) return undefined
    setNow(Date.now())
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [startedAt])
  if (!startedAt) return null
  const start = Date.parse(startedAt)
  return Number.isFinite(start) ? formatElapsed(now - start) : null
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
    return <p className="mini-empty">本体で『ミニ窓で開始』を選んでください</p>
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

export default function MiniApp() {
  useThemeSync()
  const state = useMiniState()
  const task = state?.task ?? null
  const elapsed = useElapsed(task ? state?.startedAt : null)
  const [sealFor, setSealFor] = useState(null) // 完了の朱印を出しているタスク id
  const sealTimer = useRef(null)

  useEffect(() => () => clearTimeout(sealTimer.current), [])

  const onSwitch = useCallback((taskId) => send('mini:switch', { taskId }), [])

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

  function onClose() {
    import('@tauri-apps/api/window')
      .then(({ getCurrentWindow }) => getCurrentWindow().close())
      .catch((e) => console.error('close mini failed', e))
  }

  return (
    <div className="mini">
      <div className="mini-bar" data-tauri-drag-region>
        <span className="mini-bar-drag" data-tauri-drag-region>
          いま
        </span>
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
              {elapsed && (
                <div className="mini-elapsed" aria-label="経過時間">
                  {elapsed}
                </div>
              )}
            </div>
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
          <EmptyBody picks={state.picks} onSwitch={onSwitch} />
        )}
      </div>

      {sealFor && sealFor === task?.id && (
        <div className="mini-seal" aria-hidden="true">
          完
        </div>
      )}
    </div>
  )
}
