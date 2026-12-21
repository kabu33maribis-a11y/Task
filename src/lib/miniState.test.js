import test from 'node:test'
import assert from 'node:assert/strict'
import {
  RETURN_STACK_LIMIT,
  TIMEBOX_NOTIFY_GRACE_MS,
  buildMiniState,
  coerceTimeboxMinutes,
  formatUntil,
  nextPick,
  nextUpcoming,
  popReturn,
  pushReturn,
  retainReturn,
  sanitizeLine,
  shouldNotifyTimebox,
  upcomingEvents,
} from './miniState.js'

const TODAY = '2026-12-16'
const T = (o) => ({
  id: o.id ?? 't',
  title: o.title ?? o.id ?? 't',
  status: 'TODO',
  scheduled_date: null,
  console_end_date: null,
  parent_id: null,
  ...o,
})
const at = (time, date = TODAY) => new Date(`${date}T${time}:00`).toISOString()

test('nextPick: 現在より後ろの未完了 → 先頭へ戻る。待ちと完了は飛ばす', () => {
  const picks = [T({ id: 'a' }), T({ id: 'b', status: 'DONE' }), T({ id: 'c', waiting_since: '2026-12-01' }), T({ id: 'd' })]
  assert.equal(nextPick(picks, 'a').id, 'd')
  assert.equal(nextPick(picks, 'd').id, 'a')
  assert.equal(nextPick([T({ id: 'a' })], 'a'), null)
  assert.equal(nextPick(picks, null).id, 'a')
})

test('sanitizeLine: 改行と連続空白を詰め、上限で切る。文字列以外は空', () => {
  assert.equal(sanitizeLine('  電話\n 折り返し  ', 50), '電話 折り返し')
  assert.equal(sanitizeLine('abcdef', 3), 'abc')
  assert.equal(sanitizeLine(null, 10), '')
  assert.equal(sanitizeLine({ title: 'x' }, 10), '')
})

test('pushReturn: 元のタスクを積み、切り替え先は除く。上限を超えたら古いものから落とす', () => {
  assert.deepEqual(pushReturn([], 'a', 'b'), ['a'])
  assert.deepEqual(pushReturn(['a'], 'b', 'c'), ['a', 'b'])
  // 戻り先にあるタスクへ割り込みで切り替えたら、そのタスクは戻り先から外れる
  assert.deepEqual(pushReturn(['a', 'b'], 'c', 'a'), ['b', 'c'])
  // 同じ id は二重に積まない
  assert.deepEqual(pushReturn(['a', 'b'], 'a', 'c'), ['b', 'a'])
  const many = Array.from({ length: RETURN_STACK_LIMIT }, (_, i) => `t${i}`)
  const pushed = pushReturn(many, 'x', 'y')
  assert.equal(pushed.length, RETURN_STACK_LIMIT)
  assert.equal(pushed.at(-1), 'x')
  assert.equal(pushed[0], 't1')
  // 不正な値は無視
  assert.deepEqual(pushReturn(null, 'a', 'b'), ['a'])
  assert.deepEqual(pushReturn(['a', 1, '', null], 'b', 'c'), ['a', 'b'])
})

test('retainReturn: 予定どおりの切り替えでは戻り先を保ち、切り替え先だけ除く', () => {
  assert.deepEqual(retainReturn(['a', 'b'], 'c'), ['a', 'b'])
  assert.deepEqual(retainReturn(['a', 'b'], 'a'), ['b'])
  assert.deepEqual(retainReturn(undefined, 'a'), [])
})

test('popReturn: 最後に積んだものから、未完了・待ちでない・存在するものへ戻る', () => {
  const tasks = [T({ id: 'a' }), T({ id: 'b', status: 'DONE' }), T({ id: 'c', waiting_since: '2026-12-10' })]
  assert.deepEqual(popReturn(['a', 'b'], tasks), { taskId: 'a', rest: [] })
  assert.deepEqual(popReturn(['a', 'c', 'gone'], tasks), { taskId: 'a', rest: [] })
  assert.deepEqual(popReturn(['x', 'a'], [...tasks, T({ id: 'x' })]), { taskId: 'a', rest: ['x'] })
  assert.equal(popReturn(['b', 'c'], tasks), null)
  assert.equal(popReturn([], tasks), null)
  assert.equal(popReturn(undefined, tasks), null)
})

test('upcomingEvents: 今日の開始時刻と今日が期限の due_at を時刻順に。完了・取り組み中の開始は除く', () => {
  const tasks = [
    T({ id: 'meet', title: '定例', scheduled_date: TODAY, start_time: '14:00', end_time: '15:00' }),
    T({ id: 'early', title: '朝会', scheduled_date: TODAY, start_time: '09:30' }),
    T({ id: 'done', status: 'DONE', scheduled_date: TODAY, start_time: '10:00' }),
    T({ id: 'tomorrow', scheduled_date: '2026-12-17', start_time: '10:00' }),
    T({ id: 'span', title: '研修', scheduled_date: '2026-12-15', console_end_date: '2026-12-17', start_time: '13:00' }),
    T({ id: 'due', title: '提出', due_at: at('17:00') }),
    T({ id: 'due-tomorrow', due_at: at('17:00', '2026-12-17') }),
    T({ id: 'cur', title: '作業中', scheduled_date: TODAY, start_time: '11:00', due_at: at('12:00') }),
    T({ id: 'bad', scheduled_date: TODAY, start_time: 'あとで' }),
  ]
  const events = upcomingEvents(tasks, { today: TODAY, currentId: 'cur' })
  assert.deepEqual(
    events.map((e) => [e.id, e.kind]),
    [['early', 'start'], ['cur', 'due'], ['span', 'start'], ['meet', 'start'], ['due', 'due']],
  )
  assert.equal(events[0].at, at('09:30'))
  // HH:MM:SS でも読める
  const sec = upcomingEvents([T({ id: 's', scheduled_date: TODAY, start_time: '08:15:00' })], { today: TODAY })
  assert.equal(sec[0].at, at('08:15'))
})

test('nextUpcoming / formatUntil: 現在より後の最初の予定と残り時間の表記', () => {
  const events = [{ id: 'a', at: at('09:00') }, { id: 'b', at: at('14:00') }]
  assert.equal(nextUpcoming(events, Date.parse(at('10:00'))).id, 'b')
  assert.equal(nextUpcoming(events, Date.parse(at('15:00'))), null)
  assert.equal(nextUpcoming(undefined, 0), null)
  assert.equal(formatUntil(25 * 60000), '25分')
  assert.equal(formatUntil(24 * 60000 + 1), '25分')
  assert.equal(formatUntil(65 * 60000), '1時間5分')
  assert.equal(formatUntil(120 * 60000), '2時間')
  assert.equal(formatUntil(10_000), '1分')
})

test('coerceTimeboxMinutes / shouldNotifyTimebox', () => {
  assert.equal(coerceTimeboxMinutes(25), 25)
  assert.equal(coerceTimeboxMinutes('50'), 50)
  assert.equal(coerceTimeboxMinutes(0), null)
  assert.equal(coerceTimeboxMinutes(2.5), null)
  assert.equal(coerceTimeboxMinutes(10_000), null)
  assert.equal(coerceTimeboxMinutes('abc'), null)
  const end = Date.parse('2026-12-16T05:00:00Z')
  const endsAt = new Date(end).toISOString()
  assert.equal(shouldNotifyTimebox(endsAt, end - 1000), false)
  assert.equal(shouldNotifyTimebox(endsAt, end), true)
  assert.equal(shouldNotifyTimebox(endsAt, end + TIMEBOX_NOTIFY_GRACE_MS), true)
  assert.equal(shouldNotifyTimebox(endsAt, end + TIMEBOX_NOTIFY_GRACE_MS + 1), false)
  assert.equal(shouldNotifyTimebox('bad', end), false)
})

test('buildMiniState: 取り組み中の見積・実績、チェックリスト、メモ、戻り先、予定を載せる', () => {
  const tasks = [
    T({ id: 'a', title: '資料作成', project_id: 'p1', estimate_minutes: 120, today_pick_date: TODAY, today_pick_order: 1 }),
    T({ id: 'b', title: '問い合わせ', today_pick_date: TODAY, today_pick_order: 2 }),
    T({ id: 'meet', title: '定例', scheduled_date: TODAY, start_time: '14:00' }),
  ]
  const projectMap = new Map([['p1', { name: '案件A' }]])
  const focus = {
    taskId: 'b',
    startedAt: '2026-12-16T01:00:00.000Z',
    returnTo: ['a'],
    note: '一次回答まで',
    timebox: { minutes: 25, endsAt: '2026-12-16T01:25:00.000Z' },
  }
  const timeEntries = [
    { id: 'e1', task_id: 'b', minutes: 30 },
    { id: 'e2', task_id: 'b', minutes: 12 },
    { id: 'e3', task_id: 'a', minutes: 60 },
  ]
  const checklistItems = [
    { id: 'c2', task_id: 'b', title: '返信', done: false, sort_order: 2 },
    { id: 'c1', task_id: 'b', title: '確認', done: true, sort_order: 1 },
    { id: 'cx', task_id: 'a', title: '別タスク', done: false, sort_order: 1 },
  ]
  const s = buildMiniState({ tasks, projectMap, focus, today: TODAY, timeEntries, checklistItems })
  assert.equal(s.task.id, 'b')
  assert.deepEqual(s.effort, { estimate: null, actual: 42 })
  assert.deepEqual(s.checklist, [
    { id: 'c1', title: '確認', done: true },
    { id: 'c2', title: '返信', done: false },
  ])
  assert.equal(s.note, '一次回答まで')
  assert.deepEqual(s.timebox, focus.timebox)
  assert.deepEqual(s.returnTo, { id: 'a', title: '資料作成' })
  assert.equal(s.next.id, 'a')
  assert.deepEqual(s.upcoming.map((e) => e.id), ['meet'])

  const onA = buildMiniState({ tasks, projectMap, focus: { ...focus, taskId: 'a', returnTo: [] }, today: TODAY, timeEntries, checklistItems })
  assert.deepEqual(onA.effort, { estimate: 120, actual: 60 })
  assert.equal(onA.task.projectName, '案件A')
  assert.equal(onA.returnTo, null)
})

test('buildMiniState: 取り組みなしなら task 系は空、今日の3つと予定だけ', () => {
  const tasks = [T({ id: 'a', today_pick_date: TODAY, today_pick_order: 1, due_at: at('18:00') })]
  const s = buildMiniState({ tasks, projectMap: new Map(), focus: null, today: TODAY })
  assert.equal(s.task, null)
  assert.equal(s.startedAt, null)
  assert.equal(s.effort, null)
  assert.deepEqual(s.checklist, [])
  assert.equal(s.note, '')
  assert.equal(s.timebox, null)
  assert.equal(s.returnTo, null)
  assert.deepEqual(s.picks.map((p) => p.id), ['a'])
  assert.deepEqual(s.upcoming.map((e) => e.kind), ['due'])
})

test('buildMiniState: 取り組み中のタスクが消えていたら取り組みなし扱い', () => {
  const s = buildMiniState({
    tasks: [],
    projectMap: new Map(),
    focus: { taskId: 'gone', startedAt: '2026-12-16T01:00:00.000Z', returnTo: ['x'], note: 'n', timebox: null },
    today: TODAY,
  })
  assert.equal(s.task, null)
  assert.equal(s.returnTo, null)
  assert.equal(s.note, '')
})

test('upcomingEvents: 定期の予定（時刻あり）もタスクと時刻順に混ぜる。終日の予定は出さない', () => {
  const tasks = [T({ id: 'meet', title: '定例', scheduled_date: TODAY, start_time: '14:00', end_time: '15:00' })]
  const events = [
    { id: 'rr1@2026-12-16', title: '朝会', start_time: '09:30', end_time: '09:45' },
    { id: 'rr2@2026-12-16', title: '在宅', start_time: null, end_time: null },
  ]
  const list = upcomingEvents(tasks, { today: TODAY, events })
  assert.deepEqual(
    list.map((e) => [e.id, e.kind, e.at]),
    [['rr1@2026-12-16', 'start', at('09:30')], ['meet', 'start', at('14:00')]],
  )
})

test('buildMiniState: 予定ルールを今日の予定に載せる（タスクルール・曜日違いは載せない）', () => {
  // 2026-12-16 は水曜
  const recurringRules = [
    { id: 'ev', title: '朝会', kind: 'event', weekdays: [3], start_time: '09:30', end_time: '09:45', active: true },
    { id: 'tk', title: '業務記録', kind: 'task', weekdays: [3], start_time: '17:30', end_time: '18:00', active: true },
    { id: 'thu', title: '木曜会', kind: 'event', weekdays: [4], start_time: '10:00', end_time: '11:00', active: true },
  ]
  const s = buildMiniState({ tasks: [], projectMap: new Map(), focus: null, today: TODAY, recurringRules })
  assert.deepEqual(s.upcoming.map((e) => e.title), ['朝会'])
  // 引数なしでも従来どおり動く
  assert.deepEqual(buildMiniState({ tasks: [], projectMap: new Map(), focus: null, today: TODAY }).upcoming, [])
})
