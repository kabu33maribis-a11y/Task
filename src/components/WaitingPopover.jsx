import { useMemo, useRef, useState } from 'react'
import { Popover, PopoverContent, PopoverTrigger } from './ui/popover.jsx'
import DatePicker from './DatePicker.jsx'
import { useStore } from '../store/StoreContext.jsx'
import { candidateMembersFor } from '../lib/members.js'
import { addDays, formatMonthDayJP, formatWeekdayJP, todayStr } from '../lib/date.js'
import { isWaiting, nextBusinessDay } from '../lib/dailyFlow.js'
import '../styles/daily.css'

/** フォロー日の短い表示: "12月9日（水）"。 */
export function formatFollowDate(date) {
  if (!date) return ''
  return `${formatMonthDayJP(date)}（${formatWeekdayJP(date)}）`
}

/** ポップオーバー内のイベントを行（TaskItem / 段取りの行）に伝えない。 */
const stop = (e) => e.stopPropagation()

/**
 * 「待ち」を設定する小さなポップオーバー。children がトリガー（ref を受け取れる要素）。
 * 相手（メンバー候補付きの自由入力）とフォロー日を決めて actions.setWaiting。
 * すでに待ちなら値を引き継ぎ、「解除」を出す。
 */
export default function WaitingPopover({ task, children, align = 'end', side = 'bottom' }) {
  const [open, setOpen] = useState(false)
  if (!task) return children
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{children}</PopoverTrigger>
      <PopoverContent
        className="waiting-pop"
        align={align}
        side={side}
        sideOffset={6}
        collisionPadding={8}
        onOpenAutoFocus={(e) => {
          // 相手の入力欄にフォーカス
          e.preventDefault()
          const input = e.currentTarget?.querySelector?.('input[name="waiting_for"]')
          input?.focus()
        }}
        // Esc はこのポップオーバーだけを閉じる（詳細パネル・段取り画面まで閉じない）
        onEscapeKeyDown={(e) => e.stopPropagation()}
        onClick={stop}
        onMouseDown={stop}
        onKeyDown={stop}
        onContextMenu={stop}
        onDoubleClick={stop}
      >
        {open && <WaitingForm task={task} onClose={() => setOpen(false)} />}
      </PopoverContent>
    </Popover>
  )
}

function WaitingForm({ task, onClose }) {
  const { state, actions } = useStore()
  const today = todayStr()
  const already = isWaiting(task)
  const [who, setWho] = useState(task.waiting_for ?? '')
  const [follow, setFollow] = useState(task.follow_up_date ?? '')
  const inputRef = useRef(null)

  const quick = useMemo(
    () => [
      { id: 'tomorrow', label: '明日', date: addDays(today, 1) },
      { id: 'in3', label: '3日後', date: addDays(today, 3) },
      { id: 'biz', label: '次の営業日', date: nextBusinessDay(today) },
      { id: 'none', label: 'なし', date: '' },
    ],
    [today],
  )

  const memberNames = useMemo(() => {
    const names = candidateMembersFor(task, state).map((m) => m.name).filter(Boolean)
    return [...new Set(names)]
  }, [task, state])
  const q = who.trim()
  const suggestions = memberNames
    .filter((n) => n !== q && (!q || n.toLowerCase().includes(q.toLowerCase())))
    .slice(0, 8)

  function submit() {
    actions.setWaiting(task.id, { waiting_for: q || null, follow_up_date: follow || null })
    onClose()
  }

  function release() {
    actions.clearWaiting(task.id)
    onClose()
  }

  return (
    <form
      className="waiting-form"
      aria-label="待ちにする"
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
      <p className="waiting-form-title">{already ? '待ちを編集' : '待ちにする'}</p>

      <label className="waiting-field">
        <span className="waiting-field-label">相手</span>
        <input
          ref={inputRef}
          name="waiting_for"
          className="waiting-input"
          type="text"
          value={who}
          placeholder="誰の返事を待つか（任意）"
          autoComplete="off"
          onChange={(e) => setWho(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              submit()
            }
          }}
        />
      </label>
      {suggestions.length > 0 && (
        <div className="waiting-suggest" role="list" aria-label="メンバー">
          {suggestions.map((n) => (
            <button
              key={n}
              type="button"
              role="listitem"
              className="daily-chip"
              onClick={() => {
                setWho(n)
                inputRef.current?.focus()
              }}
            >
              {n}
            </button>
          ))}
        </div>
      )}

      <div className="waiting-field">
        <span className="waiting-field-label">フォロー日</span>
        <div className="waiting-quick" role="group" aria-label="フォロー日">
          {quick.map((c) => {
            const on = c.date === (follow || '')
            return (
              <button
                key={c.id}
                type="button"
                className={`daily-chip${on ? ' is-on' : ''}`}
                aria-pressed={on}
                title={c.date ? formatFollowDate(c.date) : 'フォロー日を決めない'}
                onClick={() => setFollow(c.date)}
              >
                {c.label}
              </button>
            )
          })}
        </div>
        <DatePicker
          value={follow}
          onChange={(d) => setFollow(d || '')}
          placeholder="日付を選ぶ"
          className="waiting-date"
        />
      </div>

      <div className="waiting-actions">
        {already && (
          <button type="button" className="btn btn-sm daily-btn-quiet" onClick={release}>
            解除
          </button>
        )}
        <span className="waiting-actions-gap" />
        <button type="button" className="btn btn-sm" onClick={onClose}>
          キャンセル
        </button>
        <button type="submit" className="btn btn-sm daily-btn-ink">
          {already ? '更新' : '待ちにする'}
        </button>
      </div>
    </form>
  )
}
