// AI でタスクを子タスクに分解するダイアログ。案を編集してから追加する。
import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { useStore } from '../store/StoreContext.jsx'
import { decomposeTask } from '../lib/ai/index.js'
import { countBusinessDays, layoutChildDates } from '../lib/decompose.js'
import { formatMonthDayJP, todayStr } from '../lib/date.js'
import { runAppCommand } from '../lib/appCommands.js'

const MEMO_LIMIT = 600

export default function DecomposeDialog({ taskId, onClose }) {
  const { state, actions } = useStore()
  const task = state.tasks.find((t) => t.id === taskId) ?? null

  const existingChildren = useMemo(
    () => state.tasks.filter((t) => t.parent_id === taskId).map((t) => t.title),
    [state.tasks, taskId],
  )
  // 案件にメンバーが登録されていればその人たち、なければ全メンバー
  const members = useMemo(() => {
    const all = [...(state.members ?? [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0))
    const inProject = new Set(
      (state.projectMembers ?? []).filter((pm) => pm.project_id === task?.project_id).map((pm) => pm.member_id),
    )
    return inProject.size ? all.filter((m) => inProject.has(m.id)) : all
  }, [state.members, state.projectMembers, task?.project_id])

  const [startDate, setStartDate] = useState(() => {
    const s = task?.start_date
    return s && s >= todayStr() ? s : todayStr()
  })
  const [instruction, setInstruction] = useState('')
  const [rows, setRows] = useState([]) // { title, days, member_id, note, on }
  const [chain, setChain] = useState(true)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const abortRef = useRef(null)

  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  useEffect(() => {
    function onKey(e) {
      // 下にある WBS 詳細パネルまで閉じないよう、最初に受けて止める
      if (e.key === 'Escape' && !e.isComposing) {
        e.stopImmediatePropagation()
        onCloseRef.current()
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('keydown', onKey, true)
      abortRef.current?.abort()
    }
  }, [])

  const start = /^\d{4}-\d{2}-\d{2}$/.test(startDate) ? startDate : todayStr()
  const endDate = task?.end_date && task.end_date >= start ? task.end_date : null
  const availableDays = endDate ? countBusinessDays(start, endDate) : null

  const chosen = rows.filter((r) => r.on && r.title.trim())
  const dates = layoutChildDates(chosen, start)
  const totalDays = chosen.reduce((s, r) => s + Math.max(1, Number(r.days) || 1), 0)
  const lastEnd = dates.at(-1)?.end_date ?? null

  async function generate() {
    if (!task || loading) return
    setLoading(true)
    setError('')
    const ac = new AbortController()
    abortRef.current = ac
    try {
      const memo = (state.activities ?? [])
        .filter((a) => a.task_id === task.id)
        .map((a) => a.body)
        .join('\n')
        .slice(0, MEMO_LIMIT)
      const project = state.projects.find((p) => p.id === task.project_id)?.name ?? null
      const result = await decomposeTask(
        {
          task: { title: task.title, project, memo: memo || null, start_date: start, end_date: endDate },
          existingChildren,
          members: members.map((m) => m.name),
          availableBusinessDays: availableDays,
          instruction,
        },
        { signal: ac.signal },
      )
      const byName = new Map(members.map((m) => [m.name, m.id]))
      setRows(
        result.map((c) => ({
          title: c.title,
          days: c.days,
          member_id: (c.assignee && byName.get(c.assignee)) || '',
          note: c.note,
          on: true,
        })),
      )
    } catch (e) {
      if (!ac.signal.aborted) setError(e instanceof Error ? e.message : String(e))
    } finally {
      if (abortRef.current === ac) abortRef.current = null
      setLoading(false)
    }
  }

  function patchRow(i, patch) {
    setRows((prev) => prev.map((r, idx) => (idx === i ? { ...r, ...patch } : r)))
  }

  function apply() {
    if (!chosen.length) return
    actions.addDecomposedChildren(
      task.id,
      chosen.map((r, i) => ({
        title: r.title.trim(),
        start_date: dates[i].start_date,
        end_date: dates[i].end_date,
        member_id: r.member_id || null,
      })),
      { chain },
    )
    onClose()
  }

  if (!task) return null

  let dateIdx = 0
  return createPortal(
    <div className="overlay confirm-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal decompose" role="dialog" aria-label="AI でタスクを分解">
        <h2 className="decompose-title">AI でタスクを分解</h2>
        <p className="decompose-task">{task.title}</p>

        <div className="decompose-form">
          <label className="decompose-field">
            <span className="meta-note">開始日</span>
            <input className="btn" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </label>
          <span className="meta-note decompose-range">
            {endDate ? `終了予定 ${formatMonthDayJP(endDate)}（営業日 ${availableDays} 日）` : '終了日なし（AI が日数を見積もる）'}
          </span>
        </div>
        <textarea
          className="btn decompose-instruction"
          rows={2}
          value={instruction}
          placeholder="補足（任意）例: レビュー工程を入れる / 2週間で終えたい / 外注部分は分ける"
          onChange={(e) => setInstruction(e.target.value)}
        />
        <div className="decompose-gen">
          <button type="button" className="btn btn-primary btn-sm" onClick={generate} disabled={loading}>
            {loading ? '考えています…' : rows.length ? '作り直す' : '案を作る'}
          </button>
          {existingChildren.length > 0 && (
            <span className="meta-note">既存の子 {existingChildren.length} 件と重ならないように提案します</span>
          )}
        </div>
        {error && (
          <p className="decompose-error">
            {error}{' '}
            <button type="button" className="wbs-detail-textbtn" onClick={() => runAppCommand('nav', { id: 'ailab' })}>
              AI ラボで確認
            </button>
          </p>
        )}

        {rows.length > 0 && (
          <>
            <ul className="decompose-rows">
              {rows.map((r, i) => {
                const d = r.on && r.title.trim() ? dates[dateIdx++] : null
                return (
                  <li key={i} className={`decompose-row${r.on ? '' : ' is-off'}`}>
                    <input
                      type="checkbox"
                      checked={r.on}
                      onChange={(e) => patchRow(i, { on: e.target.checked })}
                      aria-label="この子タスクを追加する"
                    />
                    <div className="decompose-row-main">
                      <input
                        className="decompose-row-title"
                        value={r.title}
                        onChange={(e) => patchRow(i, { title: e.target.value })}
                        aria-label="子タスク名"
                      />
                      {r.note && <span className="meta-note">{r.note}</span>}
                    </div>
                    <label className="decompose-days">
                      <input
                        type="number"
                        min={1}
                        max={60}
                        value={r.days}
                        onChange={(e) => patchRow(i, { days: e.target.value })}
                        aria-label="日数"
                      />
                      <span className="meta-note">日</span>
                    </label>
                    {members.length > 0 && (
                      <select
                        className="decompose-member"
                        value={r.member_id}
                        onChange={(e) => patchRow(i, { member_id: e.target.value })}
                        aria-label="担当"
                      >
                        <option value="">担当なし</option>
                        {members.map((m) => (
                          <option key={m.id} value={m.id}>
                            {m.name}
                          </option>
                        ))}
                      </select>
                    )}
                    <span className="meta-note decompose-dates">
                      {d ? (d.start_date === d.end_date ? formatMonthDayJP(d.start_date) : `${formatMonthDayJP(d.start_date)}〜${formatMonthDayJP(d.end_date)}`) : ''}
                    </span>
                  </li>
                )
              })}
            </ul>
            <div className="decompose-summary">
              <label className="decompose-chain">
                <input type="checkbox" checked={chain} onChange={(e) => setChain(e.target.checked)} />
                上から順に依存線を引く
              </label>
              <span className={`meta-note${endDate && lastEnd && lastEnd > endDate ? ' decompose-over' : ''}`}>
                合計 {totalDays} 営業日{lastEnd ? ` → ${formatMonthDayJP(lastEnd)} 終了` : ''}
                {endDate && lastEnd && lastEnd > endDate ? '（終了予定を超えています）' : ''}
              </span>
            </div>
          </>
        )}

        <div className="decompose-footer">
          <button type="button" className="btn" onClick={onClose}>
            キャンセル
          </button>
          <button type="button" className="btn btn-primary" onClick={apply} disabled={!chosen.length || loading}>
            {chosen.length ? `${chosen.length} 件を子タスクに追加` : '子タスクに追加'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  )
}
