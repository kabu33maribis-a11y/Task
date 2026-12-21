import { useMemo, useState } from 'react'
import { CalendarOff } from 'lucide-react'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover.jsx'
import DatePicker from './DatePicker.jsx'
import { useStore } from '../store/StoreContext.jsx'
import {
  DAY_OFF_PARTS,
  DAY_OFF_PART_LABEL,
  DAY_OFF_NAME_MAX,
  DEFAULT_DAY_OFF_NAME,
  dayOffDatesInRange,
  dayOffMap,
  dayOffText,
} from '../lib/daysOff.js'
import '../styles/daily.css'

/** ポップオーバー内のイベントを親（カレンダーのマスなど）に伝えない。 */
const stop = (e) => e.stopPropagation()

/**
 * 日付の見出しに置く「お休み」ボタン。休みがあればその表示名、無ければ「休み」。
 * 押すと DayOffPopover（終日 / 午前休 / 午後休、名前、期間）を開く。
 */
export function DayOffButton({ date, align = 'start' }) {
  const { state } = useStore()
  const entry = useMemo(() => dayOffMap(state.daysOff).get(date) ?? null, [state.daysOff, date])
  if (!date) return null
  return (
    <DayOffPopover date={date} align={align}>
      <button
        type="button"
        className={`day-off-btn${entry ? ' is-set' : ''}`}
        title={entry ? 'お休みを編集' : 'この日をお休みにする（タスクにはしません）'}
        aria-label={entry ? `お休み: ${dayOffText(entry)}（編集）` : 'お休みにする'}
      >
        <CalendarOff size={12} strokeWidth={2} aria-hidden />
        {entry ? dayOffText(entry) : '休み'}
      </button>
    </DayOffPopover>
  )
}

/**
 * お休みを入れる・直す・外す小さなポップオーバー。children がトリガー（ref を受け取れる要素）。
 */
export default function DayOffPopover({ date, children, align = 'start', side = 'bottom' }) {
  const [open, setOpen] = useState(false)
  if (!date) return children
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        className="waiting-pop"
        align={align}
        side={side}
        sideOffset={6}
        collisionPadding={8}
        onOpenAutoFocus={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => e.stopPropagation()}
        onClick={stop}
        onMouseDown={stop}
        onKeyDown={stop}
        onContextMenu={stop}
        onDoubleClick={stop}
      >
        {open && <DayOffForm date={date} onClose={() => setOpen(false)} />}
      </PopoverContent>
    </Popover>
  )
}

function DayOffForm({ date, onClose }) {
  const { state, actions } = useStore()
  const byDate = useMemo(() => dayOffMap(state.daysOff), [state.daysOff])
  const existing = byDate.get(date) ?? null
  const [part, setPart] = useState(existing?.part ?? 'full')
  const [name, setName] = useState(existing?.name ?? '')
  const [start, setStart] = useState(date)
  const [end, setEnd] = useState('')

  const isRange = !!end && end > start
  const dates = useMemo(() => dayOffDatesInRange(start, end), [start, end])
  // 外すのは期間内にある休みすべて（取り込んだデータなどで土日祝に付いていても外せるように）
  const removable = useMemo(() => {
    const last = isRange ? end : start
    return [...byDate.keys()].filter((d) => d >= start && d <= last).sort()
  }, [byDate, start, end, isRange])

  // これまでに使った名前（新しい順・最大 6 件）
  const usedNames = useMemo(() => {
    const sorted = [...(state.daysOff ?? [])].sort((a, b) => (b.updated_at ?? '').localeCompare(a.updated_at ?? ''))
    const names = sorted.map((d) => d.name).filter(Boolean)
    return [...new Set(names)].filter((n) => n !== name.trim()).slice(0, 6)
  }, [state.daysOff, name])

  function submit() {
    if (!dates.length) return
    actions.setDaysOff(dates, { part, name })
    onClose()
  }

  function remove() {
    if (!removable.length) return
    actions.removeDaysOff(removable)
    onClose()
  }

  return (
    <form
      className="waiting-form"
      aria-label="お休み"
      onSubmit={(e) => {
        e.preventDefault()
        e.stopPropagation()
        submit()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.preventDefault()
          onClose()
        }
      }}
    >
      <p className="waiting-form-title">{existing ? 'お休みを編集' : 'お休みにする'}</p>

      <div className="waiting-field">
        <span className="waiting-field-label">時間</span>
        <div className="waiting-quick" role="group" aria-label="時間">
          {DAY_OFF_PARTS.map((p) => {
            const on = p === part
            return (
              <button
                key={p}
                type="button"
                className={`daily-chip${on ? ' is-on' : ''}`}
                aria-pressed={on}
                onClick={() => setPart(p)}
              >
                {DAY_OFF_PART_LABEL[p]}
              </button>
            )
          })}
        </div>
      </div>

      <label className="waiting-field">
        <span className="waiting-field-label">名前</span>
        <input
          name="day_off_name"
          className="waiting-input"
          type="text"
          value={name}
          maxLength={DAY_OFF_NAME_MAX}
          placeholder={`${DEFAULT_DAY_OFF_NAME}（空のままなら「${DEFAULT_DAY_OFF_NAME}」）`}
          autoComplete="off"
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
        />
      </label>
      {usedNames.length > 0 && (
        <div className="waiting-suggest" role="list" aria-label="使った名前">
          {usedNames.map((n) => (
            <button key={n} type="button" role="listitem" className="daily-chip" onClick={() => setName(n)}>
              {n}
            </button>
          ))}
        </div>
      )}

      <div className="waiting-field">
        <span className="waiting-field-label">期間</span>
        <DatePicker
          value={start}
          endValue={end}
          allowClear={false}
          onRangeChange={(s, e) => {
            if (!s) return
            setStart(s)
            setEnd(e && e > s ? e : '')
          }}
          className="waiting-date"
        />
        <span className="day-off-hint">
          {dates.length === 0
            ? '土日・祝日は休みにできません'
            : isRange
              ? `土日・祝日を除いて ${dates.length} 日`
              : '複数日はカレンダーで終了日まで選びます'}
        </span>
      </div>

      <div className="waiting-actions">
        {removable.length > 0 && (
          <button type="button" className="btn btn-sm daily-btn-quiet" onClick={remove}>
            {isRange ? `外す（${removable.length} 日）` : '外す'}
          </button>
        )}
        <span className="waiting-actions-gap" />
        <button type="button" className="btn btn-sm" onClick={onClose}>
          キャンセル
        </button>
        <button type="submit" className="btn btn-sm daily-btn-ink" disabled={dates.length === 0}>
          {existing && !isRange ? '更新' : 'お休みにする'}
        </button>
      </div>
    </form>
  )
}
