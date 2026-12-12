// 画面のどこからでも「アプリ全体の操作」を呼ぶための小さなコマンドバス。
// props をバケツリレーせずに、Today / TaskItem / パレット / ミニ窓ブリッジから
// Shell（App.jsx）や useMiniBridge に依頼を届ける。
//
// コマンド一覧（name → payload）:
//   'palette:open'    — Ctrl+K パレットを開く            payload: { query?: string }
//   'task:open'       — タスクを表示中レイアウトで開く   payload: { taskId }
//   'nav'             — 画面遷移                         payload: { id: NavId }
//   'focus:start'     — ミニ窓で取り組み開始             payload: { taskId }
//   'focus:stop'      — 取り組みを停止                   payload: なし
//   'mini:toggle'     — ミニ窓の表示切替                 payload: なし
//   'bulk:open'       — 一括登録ダイアログを開く         payload: { text?, date?, projectId?, onAdded? }
//
// NavId: 'console' | 'today' | 'calendar' | 'wbs' | 'inbox' | 'log' | 'notifications' | 'settings' | 'master' | 'ailab' | 'aichat'

import { useEffect, useRef } from 'react'

const EVENT = 'taskmanager:app-command'

export function runAppCommand(name, payload) {
  if (typeof window === 'undefined') return
  window.dispatchEvent(new CustomEvent(EVENT, { detail: { name, payload } }))
}

/**
 * コマンドを購読する。handlers は { [name]: (payload) => void }。
 * handlers は毎レンダー変わってよい（ref で最新を参照する）。
 */
export function useAppCommands(handlers) {
  const ref = useRef(handlers)
  ref.current = handlers
  useEffect(() => {
    function on(e) {
      const { name, payload } = e.detail ?? {}
      const fn = ref.current?.[name]
      if (fn) fn(payload)
    }
    window.addEventListener(EVENT, on)
    return () => window.removeEventListener(EVENT, on)
  }, [])
}
