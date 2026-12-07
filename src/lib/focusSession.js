// 「いま取り組んでいるタスク」1 件（ミニ窓用）。main ウィンドウ側だけで使う。
// 経過時間は表示専用で DB には保存しない。再起動しても続きから数えられるよう localStorage に置く。

import { useSyncExternalStore } from 'react'

export const FOCUS_STORAGE_KEY = 'taskmanager.focus'

const listeners = new Set()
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

/** 取り組みを開始する。同じタスクに取り組み中なら開始時刻を据え置く。 */
export function startFocus(taskId) {
  if (!taskId) return
  const cur = read()
  if (cur?.taskId === taskId) return
  write({ taskId, startedAt: new Date().toISOString() })
}

export function stopFocus() {
  if (read() == null) return
  write(null)
}

function subscribe(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function useFocusSession() {
  return useSyncExternalStore(subscribe, getFocus, () => null)
}
