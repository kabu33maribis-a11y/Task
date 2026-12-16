// 「いま取り組んでいるタスク」1 件（ミニ窓用）。main ウィンドウ側だけで使う。
// 進行中の取り組みは localStorage に置き、再起動しても続きから数えられるようにする。
// 取り組みが終わる（停止・別タスクへ切り替え）と onFocusEnded の購読者へ通知し、
// main 側（useMiniBridge）がそれを作業記録（time_entries）として保存する。
//
// 値: { taskId, startedAt, returnTo, note, timebox }
//   returnTo — 割り込みで中断したタスク id（最後が直前）。戻る先の決め方は useMiniBridge / miniState.js
//   note     — この取り組みのメモ。終わったときに作業記録の note になる（切り替えで空に戻る）
//   timebox  — { minutes, endsAt } | null。タスクの切り替えでは引き継ぎ（終了済みなら外す）、停止で消える

import { useSyncExternalStore } from 'react'
import { FOCUS_NOTE_MAX_LENGTH, RETURN_STACK_LIMIT, coerceTimeboxMinutes, sanitizeLine } from './miniState.js'

export const FOCUS_STORAGE_KEY = 'taskmanager.focus'

const listeners = new Set()
const endListeners = new Set()
let cache // undefined = 未読込, null = なし, { taskId, startedAt, returnTo, note, timebox }

function normalizeTimebox(v) {
  if (!v || typeof v.endsAt !== 'string' || !Number.isFinite(Date.parse(v.endsAt))) return null
  const minutes = coerceTimeboxMinutes(v.minutes)
  return minutes ? { minutes, endsAt: v.endsAt } : null
}

function normalize(v) {
  if (!v || typeof v.taskId !== 'string' || typeof v.startedAt !== 'string') return null
  return {
    taskId: v.taskId,
    startedAt: v.startedAt,
    returnTo: Array.isArray(v.returnTo)
      ? v.returnTo.filter((id) => typeof id === 'string' && id && id !== v.taskId).slice(-RETURN_STACK_LIMIT)
      : [],
    note: sanitizeLine(v.note ?? '', FOCUS_NOTE_MAX_LENGTH),
    timebox: normalizeTimebox(v.timebox),
  }
}

function read() {
  if (cache !== undefined) return cache
  try {
    const raw = localStorage.getItem(FOCUS_STORAGE_KEY)
    cache = raw ? normalize(JSON.parse(raw)) : null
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

/** @returns {{ taskId: string, startedAt: string, returnTo: string[], note: string, timebox: { minutes: number, endsAt: string } | null } | null} */
export function getFocus() {
  return read()
}

function emitEnded(session, endedAt) {
  if (!session) return
  const ended = { taskId: session.taskId, startedAt: session.startedAt, endedAt, note: session.note || '' }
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
 * @param {(s: { taskId: string, startedAt: string, endedAt: string, note: string }) => void} fn
 * @returns {() => void} 解除
 */
export function onFocusEnded(fn) {
  endListeners.add(fn)
  return () => endListeners.delete(fn)
}

/**
 * 取り組みを開始する。同じタスクに取り組み中なら開始時刻を据え置く。別タスクからの切り替えは前の分を終える。
 * @param {string} taskId
 * @param {{ returnTo?: string[] }} [opts] 戻り先（呼び出し側が決める。省略時は空）
 */
export function startFocus(taskId, { returnTo = [] } = {}) {
  if (!taskId) return
  const cur = read()
  if (cur?.taskId === taskId) return
  const now = new Date().toISOString()
  const timebox = cur?.timebox && Date.parse(cur.timebox.endsAt) > Date.now() ? cur.timebox : null
  write(normalize({ taskId, startedAt: now, returnTo, note: '', timebox }))
  emitEnded(cur, now)
}

export function stopFocus() {
  const cur = read()
  if (cur == null) return
  write(null)
  emitEnded(cur, new Date().toISOString())
}

/** 取り組み中のメモを書き換える（取り組みは続く）。 */
export function setFocusNote(note) {
  const cur = read()
  if (!cur) return
  const next = sanitizeLine(note ?? '', FOCUS_NOTE_MAX_LENGTH)
  if (next === cur.note) return
  write({ ...cur, note: next })
}

/** タイムボックスを始める（minutes）/ 外す（null）。取り組み中でなければ何もしない。 */
export function setFocusTimebox(minutes) {
  const cur = read()
  if (!cur) return
  if (minutes == null) {
    if (cur.timebox) write({ ...cur, timebox: null })
    return
  }
  const m = coerceTimeboxMinutes(minutes)
  if (!m) return
  write({ ...cur, timebox: { minutes: m, endsAt: new Date(Date.now() + m * 60000).toISOString() } })
}

function subscribe(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function useFocusSession() {
  return useSyncExternalStore(subscribe, getFocus, () => null)
}
