import test from 'node:test'
import assert from 'node:assert/strict'

// focusSession は localStorage に置く。node には無いので最小の代用品を入れてから読み込む。
const store = new Map()
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
}
const {
  FOCUS_STORAGE_KEY,
  getFocus,
  onFocusEnded,
  setFocusNote,
  setFocusTimebox,
  startFocus,
  stopFocus,
} = await import('./focusSession.js')

test('focusSession: メモ・戻り先・タイムボックスを持ち、終了時にメモを渡す', () => {
  const ended = []
  const off = onFocusEnded((s) => ended.push(s))
  try {
    startFocus('a')
    assert.deepEqual(getFocus().returnTo, [])
    assert.equal(getFocus().note, '')

    setFocusNote('  見出しまで\n書いた ')
    assert.equal(getFocus().note, '見出しまで 書いた')
    setFocusTimebox(25)
    const box = getFocus().timebox
    assert.equal(box.minutes, 25)
    assert.ok(Date.parse(box.endsAt) > Date.now())
    // 不正な分数は無視
    setFocusTimebox(0)
    assert.deepEqual(getFocus().timebox, box)

    // 切り替え: 前の取り組みはメモ付きで終わり、メモは空に戻る。タイムボックスは引き継ぐ。戻り先は呼び出し側が渡す
    startFocus('b', { returnTo: ['a', 'b'] })
    assert.equal(ended.length, 1)
    assert.equal(ended[0].taskId, 'a')
    assert.equal(ended[0].note, '見出しまで 書いた')
    assert.equal(getFocus().taskId, 'b')
    assert.equal(getFocus().note, '')
    assert.deepEqual(getFocus().returnTo, ['a'])
    assert.deepEqual(getFocus().timebox, box)

    // 同じタスクの開始は何もしない
    startFocus('b')
    assert.equal(ended.length, 1)

    // 永続化された値を読み直しても同じ
    const saved = JSON.parse(store.get(FOCUS_STORAGE_KEY))
    assert.equal(saved.taskId, 'b')
    assert.deepEqual(saved.returnTo, ['a'])

    setFocusTimebox(null)
    assert.equal(getFocus().timebox, null)

    stopFocus()
    assert.equal(getFocus(), null)
    assert.equal(ended.length, 2)
    assert.equal(store.has(FOCUS_STORAGE_KEY), false)
    // 取り組みがなければメモ・タイムボックスは何もしない
    setFocusNote('x')
    setFocusTimebox(25)
    assert.equal(getFocus(), null)
  } finally {
    off()
  }
})

test('focusSession: 終わったタイムボックスは切り替えで引き継がない', () => {
  startFocus('a')
  setFocusTimebox(15)
  const realNow = Date.now
  try {
    // 16 分後に切り替えた
    const later = realNow() + 16 * 60000
    Date.now = () => later
    startFocus('b')
    assert.equal(getFocus().taskId, 'b')
    assert.equal(getFocus().timebox, null)
  } finally {
    Date.now = realNow
    stopFocus()
  }
})
