import { test } from 'node:test'
import assert from 'node:assert/strict'
import { assignOverlapColumns, partitionDayEvents } from './dayTimeline.js'

test('partitionDayEvents: 時刻ありは分数に、時刻なしは終日へ', () => {
  const events = [
    { id: 'a@d', title: '朝会', start_time: '09:30', end_time: '09:45' },
    { id: 'b@d', title: '在宅', start_time: null, end_time: null },
  ]
  const { allDay, timed } = partitionDayEvents(events)
  assert.deepEqual(allDay.map((e) => e.id), ['b@d'])
  assert.equal(timed.length, 1)
  assert.equal(timed[0].startMins, 570)
  assert.equal(timed[0].endMins, 585)
  assert.equal(timed[0].event, true)
  assert.equal(timed[0].task.id, 'a@d')
  assert.deepEqual(partitionDayEvents(), { allDay: [], timed: [] })
})

test('partitionDayEvents: 予定はタスクと同じ列割りに入り、重なれば横に並ぶ', () => {
  const task = { task: { id: 't1' }, startMins: 540, endMins: 600 }
  const { timed } = partitionDayEvents([{ id: 'e@d', start_time: '09:30', end_time: '10:00' }])
  const cols = assignOverlapColumns([task, ...timed])
  const ev = cols.find((c) => c.event)
  assert.equal(ev.colCount, 2)
  assert.notEqual(ev.col, cols.find((c) => !c.event).col)
})
