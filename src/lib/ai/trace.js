// AI 呼び出しの「トレース」記録。AI ラボ画面で、各段階の変数に何が入っていたかを見せるために使う。
// React・localStorage に依存しない（providers からも呼ぶため）。記録はメモリだけで、永続化しない。
//
// 1 回の呼び出し = 1 トレース。段階（step）ごとに「コード上の変数名」と「その値」を積む。
// API キーは必ず maskKey を通してから記録する。

const MAX_TRACES = 20

/** @type {Trace[]} 新しい順 */
let traces = []
const listeners = new Set()
let seq = 0

/**
 * @typedef {object} TraceStep
 * @property {string} id        段階の識別子（input / settings / prompt / request / response / message / candidate / text / parsed / result / error）
 * @property {string} label     画面に出す段階名
 * @property {string} varName   コード上の変数名・式
 * @property {string} [file]    その変数があるファイル
 * @property {*} value          値（JSON 化できる形に複製済み）
 * @property {number} atMs      トレース開始からの経過 ms
 */

/**
 * @typedef {object} Trace
 * @property {string} id
 * @property {string} source       呼び出し元（クイック追加 / 接続テスト / AI ラボ）
 * @property {string} input
 * @property {number} startedAt    epoch ms
 * @property {'running'|'ok'|'error'} status
 * @property {number|null} durationMs
 * @property {string|null} provider
 * @property {string|null} model
 * @property {string|null} error
 * @property {TraceStep[]} steps
 */

/** API キーを「先頭4…末尾4」に伏せる */
export function maskKey(key) {
  const s = String(key ?? '')
  if (!s) return ''
  if (s.length <= 10) return '••••'
  return `${s.slice(0, 4)}…${s.slice(-4)}`
}

/** 記録用に JSON 化できる値へ複製する（後から元オブジェクトが変わっても影響しない） */
export function toPlain(value) {
  if (value === undefined) return null
  try {
    return JSON.parse(JSON.stringify(value))
  } catch {
    return String(value)
  }
}

function now() {
  return typeof performance !== 'undefined' ? performance.now() : Date.now()
}

function emit() {
  for (const fn of listeners) fn()
}

function update(id, fn) {
  traces = traces.map((t) => (t.id === id ? fn(t) : t))
  emit()
}

/** 直近のトレース一覧（新しい順）。useSyncExternalStore のスナップショットにそのまま使える */
export function getTraces() {
  return traces
}

/** 変更を購読する。戻り値で解除 */
export function subscribeTraces(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

/** テスト用 */
export function clearTraces() {
  traces = []
  emit()
}

/**
 * トレースを始める。戻り値の recorder で段階を積む。
 * @param {{ source?: string, input?: string }} opts
 */
export function createTrace({ source = '不明', input = '' } = {}) {
  const id = `tr_${Date.now().toString(36)}_${(seq++).toString(36)}`
  const t0 = now()
  /** @type {Trace} */
  const trace = {
    id,
    source,
    input,
    startedAt: Date.now(),
    status: 'running',
    durationMs: null,
    provider: null,
    model: null,
    error: null,
    steps: [],
  }
  traces = [trace, ...traces].slice(0, MAX_TRACES)
  emit()

  const elapsed = () => Math.round(now() - t0)

  return {
    id,
    /** 段階を追加する */
    step(stepId, { label, varName, value, file } = {}) {
      const s = { id: stepId, label: label ?? stepId, varName: varName ?? '', file, value: toPlain(value), atMs: elapsed() }
      update(id, (t) => ({ ...t, steps: [...t.steps, s] }))
    },
    /** provider / model など見出し情報を設定する */
    set(patch) {
      update(id, (t) => ({ ...t, ...patch }))
    },
    finish() {
      update(id, (t) => ({ ...t, status: 'ok', durationMs: elapsed() }))
    },
    fail(err) {
      const message = err instanceof Error ? err.message : String(err)
      const s = { id: 'error', label: 'エラー', varName: 'err.message', value: message, atMs: elapsed() }
      update(id, (t) => ({ ...t, status: 'error', error: message, durationMs: elapsed(), steps: [...t.steps, s] }))
    },
  }
}

/** @typedef {ReturnType<typeof createTrace>} TraceRecorder */
