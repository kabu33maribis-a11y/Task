import { test, beforeEach } from 'node:test'
import assert from 'node:assert/strict'
import { clearTraces, createTrace, getTraces, maskKey, subscribeTraces } from './trace.js'
import { makeTracedFetch } from './providers/tracedFetch.js'
import { docPath, lookupFieldDoc } from './fieldDocs.js'

beforeEach(() => clearTraces())

test('maskKey は先頭4と末尾4だけ残す', () => {
  assert.equal(maskKey('sk-ant-abcdefghijklmnop'), 'sk-a…mnop')
  assert.equal(maskKey('short'), '••••')
  assert.equal(maskKey(''), '')
})

test('段階を積み、成功で ok になる', () => {
  const t = createTrace({ source: 'テスト', input: 'abc' })
  t.step('input', { label: '入力', varName: 'trimmed', value: 'abc' })
  t.set({ provider: 'claude', model: 'm' })
  t.finish()
  const [tr] = getTraces()
  assert.equal(tr.status, 'ok')
  assert.equal(tr.provider, 'claude')
  assert.equal(tr.steps.length, 1)
  assert.equal(tr.steps[0].value, 'abc')
})

test('値は記録時点の複製になる', () => {
  const t = createTrace()
  const obj = { a: 1 }
  t.step('x', { value: obj })
  obj.a = 2
  assert.equal(getTraces()[0].steps[0].value.a, 1)
})

test('失敗はエラー段階を足して error になる', () => {
  const t = createTrace()
  t.fail(new Error('だめ'))
  const [tr] = getTraces()
  assert.equal(tr.status, 'error')
  assert.equal(tr.error, 'だめ')
  assert.equal(tr.steps.at(-1).id, 'error')
})

test('直近 20 件だけ残し、変更を通知する', () => {
  let n = 0
  const off = subscribeTraces(() => n++)
  for (let i = 0; i < 25; i++) createTrace({ input: String(i) })
  off()
  assert.equal(getTraces().length, 20)
  assert.equal(getTraces()[0].input, '24')
  assert.equal(n, 25)
})

test('tracedFetch はキーを伏せてリクエストとレスポンスを記録する', async () => {
  const orig = globalThis.fetch
  globalThis.fetch = async () => new Response('{"ok":true}', { status: 200, headers: { 'request-id': 'req_1' } })
  try {
    const t = createTrace()
    const f = makeTracedFetch(t)
    const res = await f('https://example.com/v1?key=AIzaSecretKey1234', {
      method: 'POST',
      headers: { 'x-api-key': 'sk-ant-secret-1234567', 'content-type': 'application/json' },
      body: '{"model":"m"}',
    })
    assert.deepEqual(await res.json(), { ok: true }) // 呼び出し側は本文をそのまま読める
    const [req, resp] = getTraces()[0].steps
    assert.equal(req.value.headers['x-api-key'], 'sk-a…4567')
    assert.ok(!req.value.url.includes('AIzaSecretKey1234'))
    assert.deepEqual(req.value.body, { model: 'm' })
    assert.equal(resp.value.status, 200)
    assert.equal(resp.value.headers['request-id'], 'req_1')
    assert.deepEqual(resp.value.body, { ok: true })
  } finally {
    globalThis.fetch = orig
  }
})

test('fieldDocs: パスの [] まとめと段階ごとの引き当て', () => {
  assert.equal(docPath(['body', 'content', 0, 'text']), 'body.content[].text')
  assert.ok(lookupFieldDoc('claude', 'message', ['stop_reason']))
  assert.ok(lookupFieldDoc('claude', 'response', ['body', 'usage', 'input_tokens']))
  assert.ok(lookupFieldDoc('claude', 'request', ['body', 'max_tokens']))
  assert.ok(lookupFieldDoc('gemini', 'candidate', ['finishReason']))
  assert.ok(lookupFieldDoc('gemini', 'response', ['body', 'candidates', 0, 'content', 'parts', 0, 'text']))
  assert.ok(lookupFieldDoc(null, 'result', ['priority']))
  assert.equal(lookupFieldDoc('claude', 'message', ['nope']), null)
})
