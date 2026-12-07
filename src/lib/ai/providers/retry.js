// 一時的なサーバーエラー（混雑など）のときに待って再試行する。
// React・localStorage に依存させない（scripts/ai-smoke.js から Node で呼ぶため）

/** 再試行する HTTP ステータス（混雑・一時的な障害） */
const RETRY_STATUSES = new Set([500, 502, 503, 504])

/**
 * fetch を呼び、混雑系のステータスなら間隔を倍にしながら再試行する。
 * 再試行が尽きたら最後のレスポンスをそのまま返す（エラー判定は呼び出し側）。
 * @param {() => Promise<Response>} doFetch
 * @param {{ retries?: number, baseDelayMs?: number, signal?: AbortSignal, sleep?: (ms: number, signal?: AbortSignal) => Promise<void> }} [opts]
 * @returns {Promise<Response>}
 */
export async function fetchWithRetry(doFetch, { retries = 3, baseDelayMs = 1000, signal, sleep = abortableSleep } = {}) {
  for (let attempt = 0; ; attempt++) {
    const res = await doFetch()
    if (!RETRY_STATUSES.has(res.status) || attempt >= retries) return res
    // 1秒 → 2秒 → 4秒
    await sleep(baseDelayMs * 2 ** attempt, signal)
  }
}

/** 中断されたら待機をやめて AbortError を投げる */
function abortableSleep(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) return reject(signal.reason)
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    function onAbort() {
      clearTimeout(timer)
      reject(signal.reason)
    }
    signal?.addEventListener('abort', onAbort, { once: true })
  })
}
