import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fetchWithRetry } from './retry.js'

function fakeFetch(statuses) {
  let i = 0
  const fn = async () => ({ status: statuses[Math.min(i++, statuses.length - 1)] })
  fn.calls = () => i
  return fn
}

test('503 の後に成功すれば成功を返す', async () => {
  const waits = []
  const f = fakeFetch([503, 503, 200])
  const res = await fetchWithRetry(f, { sleep: async (ms) => { waits.push(ms) } })
  assert.equal(res.status, 200)
  assert.equal(f.calls(), 3)
  assert.deepEqual(waits, [1000, 2000])
})

test('再試行が尽きたら最後のレスポンスを返す', async () => {
  const f = fakeFetch([503])
  const res = await fetchWithRetry(f, { retries: 2, sleep: async () => {} })
  assert.equal(res.status, 503)
  assert.equal(f.calls(), 3)
})

test('400 や 429 は再試行しない', async () => {
  for (const status of [400, 429]) {
    const f = fakeFetch([status])
    const res = await fetchWithRetry(f, { sleep: async () => {} })
    assert.equal(res.status, status)
    assert.equal(f.calls(), 1)
  }
})

test('待機中に中断されたら止まる', async () => {
  const ac = new AbortController()
  const f = fakeFetch([503])
  const p = fetchWithRetry(f, { baseDelayMs: 10_000, signal: ac.signal })
  ac.abort(new Error('中断'))
  await assert.rejects(p, /中断/)
  assert.equal(f.calls(), 1)
})
