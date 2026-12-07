import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { X } from 'lucide-react'
import { useStore, useHiddenProjectIds, useProjectMap } from '../store/StoreContext.jsx'
import { addDays, formatConsoleDateRange, formatFullJP, taskConsoleEndDate, todayStr } from '../lib/date.js'
import { TODAY_PICK_LIMIT, isWaiting, nextBusinessDay, todayPicks, togglePickIds, waitingLabel } from '../lib/dailyFlow.js'
import { markMorningPlanShown, morningPlanColumns } from '../lib/morningPlan.js'
import WaitingPopover, { formatFollowDate } from './WaitingPopover.jsx'
import '../styles/daily.css'

const PICK_ORDINALS = ['①', '②', '③']

/**
 * 朝の段取り画面。昨日までの残り・今日の予定・Inbox を振り分け、「今日の3つ」を選ぶ。
 * 列は state から毎回計算するので、振り分けた行はその場で消える／移る。
 * 閉じ方（開始・スキップ・Esc・×）に関わらず markMorningPlanShown(today) を記録する。
 */
export default function MorningPlanDialog({ onClose }) {
  const { state, actions } = useStore()
  const hiddenIds = useHiddenProjectIds()
  const projMap = useProjectMap()
  // 開いている間に日付が変わっても、開いた日の段取りとして扱う
  const [today] = useState(() => todayStr())
  const tomorrow = addDays(today, 1)

  const { followUps, overdue, todays, inbox } = useMemo(
    () => morningPlanColumns(state.tasks, today, hiddenIds),
    [state.tasks, today, hiddenIds],
  )

  const [pickIds, setPickIds] = useState(() => todayPicks(state.tasks, today).map((t) => t.id))
  const taskById = useMemo(() => new Map(state.tasks.map((t) => [t.id, t])), [state.tasks])
  // 削除されたタスク・待ちにしたタスクは選択から外す（待ちは今日の3つに入れない）
  const livePickIds = pickIds.filter((id) => taskById.has(id) && !isWaiting(taskById.get(id)))
  const pickFull = livePickIds.length >= TODAY_PICK_LIMIT

  const closedRef = useRef(false)
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose

  function close() {
    if (closedRef.current) return
    closedRef.current = true
    markMorningPlanShown(today)
    onCloseRef.current?.()
  }
  function skip() {
    close()
  }
  function start() {
    actions.setTodayPicks(livePickIds, today)
    close()
  }

  const skipRef = useRef(skip)
  skipRef.current = skip
  useEffect(() => {
    // capture で受けて背後の画面（WBS 詳細など）の Esc を止める。
    // 待ちポップオーバー等が開いているときは、そちらを閉じるだけにする。
    function onKey(e) {
      if (e.key !== 'Escape' || e.defaultPrevented) return
      if (document.querySelector('[data-radix-popper-content-wrapper]')) return
      e.preventDefault()
      e.stopPropagation()
      skipRef.current()
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [])

  // 開いたらダイアログへフォーカス（背後の入力欄にキー入力が行かないように）
  const dialogRef = useRef(null)
  useEffect(() => {
    dialogRef.current?.focus()
  }, [])

  function togglePick(id) {
    setPickIds((cur) => togglePickIds(cur.filter((x) => taskById.has(x) && !isWaiting(taskById.get(x))), id))
  }
  function unpick(id) {
    setPickIds((cur) => cur.filter((x) => x !== id))
  }

  // ---- 振り分け ----
  function moveTo(id, date) {
    actions.moveToDate(id, date)
    if (date !== today) unpick(id)
  }
  function complete(id) {
    actions.toggleComplete(id)
  }
  function extend(id) {
    actions.updateTask(id, { follow_up_date: nextBusinessDay(today) })
  }

  const projectName = (t) => (t.project_id ? projMap.get(t.project_id)?.name : null)
  const restCount = followUps.length + overdue.length

  const body = (
    <div className="overlay daily-plan-overlay" role="presentation">
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="modal daily-plan"
        role="dialog"
        aria-modal="true"
        aria-labelledby="daily-plan-title"
      >
        <header className="daily-plan-head">
          <div className="daily-plan-head-text">
            <p className="dtd-eyebrow">{formatFullJP(today)}</p>
            <h2 id="daily-plan-title">今日の段取り</h2>
            <p className="daily-plan-lead">残りを振り分けて、今日いちばん進めたい3つを選びます。</p>
          </div>
          <button type="button" className="dtd-icon-btn" onClick={skip} aria-label="閉じる" title="閉じる（Esc）">
            <X size={18} strokeWidth={2} />
          </button>
        </header>

        <div className="daily-plan-body">
          {/* ---- 昨日までの残り ---- */}
          <section className="daily-plan-col" aria-labelledby="daily-plan-rest">
            <div className="daily-plan-col-head">
              <h3 id="daily-plan-rest">
                昨日までの残り
                {restCount > 0 && <span className="daily-plan-count">{restCount}</span>}
              </h3>
              {overdue.length > 1 && (
                <button
                  type="button"
                  className="daily-mini-btn"
                  onClick={() => actions.bulkMoveToDate(overdue.map((t) => t.id), today)}
                >
                  すべて今日へ
                </button>
              )}
            </div>
            {restCount === 0 ? (
              <p className="daily-plan-empty">持ち越しはありません</p>
            ) : (
              <ul className="daily-plan-list">
                {followUps.map((t) => (
                  <li key={t.id} className="daily-plan-row">
                    <div className="daily-plan-row-main">
                      <span className="daily-plan-tag">フォロー</span>
                      <span className="daily-plan-title">{t.title || '(無題)'}</span>
                    </div>
                    <div className="daily-plan-meta">
                      {waitingLabel(t, today)} · {formatFollowDate(t.follow_up_date)}
                    </div>
                    <div className="daily-plan-acts">
                      <button type="button" className="daily-mini-btn" onClick={() => actions.clearWaiting(t.id)}>
                        解除
                      </button>
                      <button
                        type="button"
                        className="daily-mini-btn"
                        onClick={() => extend(t.id)}
                        title={`フォロー日を ${formatFollowDate(nextBusinessDay(today))} にする`}
                      >
                        延長
                      </button>
                      <button type="button" className="daily-mini-btn" onClick={() => complete(t.id)}>
                        完了
                      </button>
                    </div>
                  </li>
                ))}
                {overdue.map((t) => (
                  <li key={t.id} className="daily-plan-row">
                    <div className="daily-plan-row-main">
                      <span className="daily-plan-title">{t.title || '(無題)'}</span>
                    </div>
                    <div className="daily-plan-meta">
                      {formatConsoleDateRange(t)}の予定
                      {projectName(t) ? ` · ${projectName(t)}` : ''}
                    </div>
                    <div className="daily-plan-acts">
                      <button type="button" className="daily-mini-btn" onClick={() => moveTo(t.id, today)}>
                        今日へ
                      </button>
                      <button type="button" className="daily-mini-btn" onClick={() => moveTo(t.id, tomorrow)}>
                        明日へ
                      </button>
                      <button type="button" className="daily-mini-btn" onClick={() => moveTo(t.id, null)}>
                        Inbox
                      </button>
                      <button type="button" className="daily-mini-btn" onClick={() => complete(t.id)}>
                        完了
                      </button>
                      <WaitingPopover task={t} align="start">
                        <button type="button" className="daily-mini-btn">待ち</button>
                      </WaitingPopover>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* ---- 今日の予定 ---- */}
          <section className="daily-plan-col" aria-labelledby="daily-plan-today">
            <div className="daily-plan-col-head">
              <h3 id="daily-plan-today">
                今日の予定
                {todays.length > 0 && <span className="daily-plan-count">{todays.length}</span>}
              </h3>
              {todays.length > 0 && (
                <span className="daily-plan-hint">
                  {pickFull ? '3つ選びました' : `押して今日の3つに（あと${TODAY_PICK_LIMIT - livePickIds.length}）`}
                </span>
              )}
            </div>
            {todays.length === 0 ? (
              <p className="daily-plan-empty">今日の予定はまだありません</p>
            ) : (
              <ul className="daily-plan-list">
                {todays.map((t) => {
                  const idx = livePickIds.indexOf(t.id)
                  const picked = idx !== -1
                  const singleDay = taskConsoleEndDate(t) === t.scheduled_date
                  return (
                    <li key={t.id} className={`daily-plan-row is-pickable${picked ? ' is-picked' : ''}`}>
                      <button
                        type="button"
                        className="daily-plan-pick"
                        aria-pressed={picked}
                        disabled={!picked && pickFull}
                        onClick={() => togglePick(t.id)}
                        title={picked ? '今日の3つから外す' : pickFull ? '今日の3つは3件までです' : '今日の3つに選ぶ'}
                      >
                        <span className="daily-ordinal" aria-hidden>{picked ? PICK_ORDINALS[idx] : '○'}</span>
                        <span className="daily-plan-title">{t.title || '(無題)'}</span>
                      </button>
                      <div className="daily-plan-acts">
                        {projectName(t) && <span className="daily-plan-meta is-inline">{projectName(t)}</span>}
                        <span className="daily-plan-acts-gap" />
                        {singleDay && (
                          <button type="button" className="daily-mini-btn" onClick={() => moveTo(t.id, tomorrow)}>
                            明日へ
                          </button>
                        )}
                        <WaitingPopover task={t} align="end">
                          <button type="button" className="daily-mini-btn">待ち</button>
                        </WaitingPopover>
                      </div>
                    </li>
                  )
                })}
              </ul>
            )}
          </section>

          {/* ---- Inbox ---- */}
          <section className="daily-plan-col" aria-labelledby="daily-plan-inbox">
            <div className="daily-plan-col-head">
              <h3 id="daily-plan-inbox">
                Inbox
                {inbox.length > 0 && <span className="daily-plan-count">{inbox.length}</span>}
              </h3>
            </div>
            {inbox.length === 0 ? (
              <p className="daily-plan-empty">Inboxは空です</p>
            ) : (
              <ul className="daily-plan-list">
                {inbox.map((t) => (
                  <li key={t.id} className="daily-plan-row is-inline">
                    <span className="daily-plan-title">{t.title || '(無題)'}</span>
                    <button type="button" className="daily-mini-btn" onClick={() => moveTo(t.id, today)}>
                      今日へ
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>

        <footer className="daily-plan-foot">
          <div className="daily-plan-picks" aria-label="今日の3つ">
            <span className="daily-plan-picks-label">今日の3つ</span>
            {Array.from({ length: TODAY_PICK_LIMIT }, (_, i) => {
              const id = livePickIds[i]
              const t = id ? taskById.get(id) : null
              if (!t) {
                return (
                  <span key={`empty-${i}`} className="daily-plan-pickchip is-empty">
                    <span className="daily-ordinal" aria-hidden>{PICK_ORDINALS[i]}</span>
                    <span className="daily-plan-pickchip-title">—</span>
                  </span>
                )
              }
              return (
                <button
                  key={t.id}
                  type="button"
                  className={`daily-plan-pickchip${t.status === 'DONE' ? ' is-done' : ''}`}
                  onClick={() => unpick(t.id)}
                  title={`${t.title || '(無題)'} — 押すと外す`}
                >
                  <span className="daily-ordinal" aria-hidden>{PICK_ORDINALS[i]}</span>
                  <span className="daily-plan-pickchip-title">{t.title || '(無題)'}</span>
                </button>
              )
            })}
          </div>
          <div className="daily-plan-foot-actions">
            <button type="button" className="btn btn-sm" onClick={skip}>
              今日はスキップ
            </button>
            <button type="button" className="btn btn-sm daily-btn-ink" onClick={start}>
              この内容で始める
            </button>
          </div>
        </footer>
      </div>
    </div>
  )

  return createPortal(body, document.body)
}
