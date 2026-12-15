// 「いま取り組んでいるタスク」1 件（ミニ窓用）。main ウィンドウ側だけで使う。
// 進行中の取り組みは localStorage に置き、再起動しても続きから数えられるようにする。
// 取り組みが終わる（停止・別タスクへ切り替え）と onFocusEnded の購読者へ通知し、
// main 側（useMiniBridge）がそれを作業記録（time_entries）として保存する。

import { useSyncExternalStore } from 'react'

export const FOCUS_STORAGE_KEY = 'taskmanager.focus'

const listeners = new Set()
const endListeners = new Set()
let cache // undefined = 未読込, null = なし, { taskId, startedAt }

function read() {
  if (cache !== undefined) return cache
  try {
    const raw = localStorage.getItem(FOCUS_STORAGE_KEY)
    const v = raw ? JSON.parse(raw) : null
    cache = v && typeof v.taskId === 'string' && typeof v.startedAt === 'string'
      ? { taskId: v.taskId, startedAt: v.startedAt }
      : null
  } catch {
    cache = null
  }
  return cache
}

function write(next) {
  cache = next
  try {
    if (next) localStorage.setItem(FOCUS_STORAGE_KEY, JSON.stringify(next))
    else localStorage.removeItem(FOCUS_STORAGE_KEY)
  } catch {
    /* storage unavailable */
  }
  for (const fn of listeners) fn()
}

/** @returns {{ taskId: string, startedAt: string } | null} */
export function getFocus() {
  return read()
}

function emitEnded(session, endedAt) {
  if (!session) return
  const ended = { taskId: session.taskId, startedAt: session.startedAt, endedAt }
  for (const fn of endListeners) {
    try {
      fn(ended)
    } catch (e) {
      console.error('focus end listener failed', e)
    }
  }
}

/**
 * 取り組みが終わったときに呼ばれる関数を登録する。
 * @param {(s: { taskId: string, startedAt: string, endedAt: string }) => void} fn
 * @returns {() => void} 解除
 */
export function onFocusEnded(fn) {
  endListeners.add(fn)
  return () => endListeners.delete(fn)
}

/** 取り組みを開始する。同じタスクに取り組み中なら開始時刻を据え置く。別タスクからの切り替えは前の分を終える。 */
export function startFocus(taskId) {
  if (!taskId) return
  const cur = read()
  if (cur?.taskId === taskId) return
  const now = new Date().toISOString()
  write({ taskId, startedAt: now })
  emitEnded(cur, now)
}

export function stopFocus() {
  const cur = read()
  if (cur == null) return
  write(null)
  emitEnded(cur, new Date().toISOString())
}

function subscribe(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function useFocusSession() {
  return useSyncExternalStore(subscribe, getFocus, () => null)
}
