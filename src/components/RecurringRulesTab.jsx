import { useMemo, useState } from 'react'
import { createPortal } from 'react-dom'
import { Pause, Pencil, Play, Plus, Repeat, Trash2 } from 'lucide-react'
import { useStore } from '../store/StoreContext.jsx'
import { todayStr } from '../lib/date.js'
import {
  WEEKDAY_LABEL,
  WEEKDAY_ORDER,
  RECURRING_HORIZON_DAYS,
  formatRuleLabel,
  normalizeRuleTimes,
} from '../lib/recurringRules.js'
import ConfirmDialog from './ConfirmDialog.jsx'
import TimeInput from './TimeInput.jsx'
import { ChipToggle, EmptyState, EntityList, IconButton, MetaChip } from './settingsShared.jsx'

const PRIORITY_LABEL = { high: '高', medium: '中', low: '低' }
const fieldStyle = { display: 'flex', flexDirection: 'column', gap: 4, marginBottom: 12 }
const WEEKDAYS = [1, 2, 3, 4, 5]
const EVERY_DAY = [0, 1, 2, 3, 4, 5, 6]
const sameSet = (a, b) => a.size === b.length && b.every((d) => a.has(d))

// 定期タスクのルールを追加・編集するダイアログ
function RuleEditor({ rule, onClose }) {
  const { state, actions } = useStore()
  const [title, setTitle] = useState(rule?.title ?? '')
  const [kind, setKind] = useState(rule?.kind === 'event' ? 'event' : 'task')
  const isEvent = kind === 'event'
  const [days, setDays] = useState(() => new Set(rule?.weekdays ?? [1]))
  const [allDay, setAllDay] = useState(() => !rule?.start_time)
  const [start, setStart] = useState(rule?.start_time ?? '09:00')
  const [end, setEnd] = useState(rule?.end_time ?? '10:00')
  const [projectId, setProjectId] = useState(rule?.project_id ?? '')
  const [categoryId, setCategoryId] = useState(rule?.category_id ?? '')
  const [tagId, setTagId] = useState(rule?.tag_id ?? '')
  const [priority, setPriority] = useState(rule?.priority ?? '')
  const [startDate, setStartDate] = useState(rule?.start_date ?? todayStr())
  const [endDate, setEndDate] = useState(rule?.end_date ?? '')

  const projects = useMemo(
    () => (state.projects ?? []).filter((p) => !p.hidden || p.id === rule?.project_id),
    [state.projects, rule?.project_id],
  )

  const errors = []
  if (!title.trim()) errors.push('タイトルを入力してください')
  if (!days.size) errors.push('曜日を1つ以上選んでください')
  if (!allDay && !start) errors.push('開始時刻を入力してください')
  if (endDate && startDate && endDate < startDate) errors.push('終了日は開始日以降にしてください')
  const canSave = errors.length === 0

  function toggleDay(d) {
    setDays((prev) => {
      const next = new Set(prev)
      if (next.has(d)) next.delete(d)
      else next.add(d)
      return next
    })
  }

  function save() {
    if (!canSave) return
    const times = allDay ? { start_time: null, end_time: null } : normalizeRuleTimes(start, end)
    const input = {
      title: title.trim(),
      kind,
      weekdays: [...days],
      ...times,
      project_id: projectId || null,
      category_id: categoryId || null,
      tag_id: tagId || null,
      priority: priority || null,
      start_date: startDate || null,
      end_date: endDate || null,
    }
    if (rule) actions.updateRecurringRule(rule.id, input)
    else actions.addRecurringRule(input)
    onClose()
  }

  const preview = formatRuleLabel({
    weekdays: [...days],
    ...(allDay ? { start_time: null } : normalizeRuleTimes(start, end)),
  })

  return createPortal(
    <div className="overlay confirm-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" style={{ maxWidth: 480, padding: 24, margin: 'auto', maxHeight: '90vh', overflowY: 'auto' }}>
        <h2 style={{ marginTop: 0 }}>{rule ? '定期タスクを編集' : '定期タスクを追加'}</h2>

        <label style={fieldStyle}>
          <span className="meta-note">タスク名</span>
          <input
            className="btn"
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="例: 週次定例"
            maxLength={200}
            autoFocus
          />
        </label>

        <div style={fieldStyle}>
          <span className="meta-note">種類</span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} role="group" aria-label="種類">
            <button
              type="button"
              className={`btn btn-sm${!isEvent ? ' btn-primary' : ''}`}
              aria-pressed={!isEvent}
              onClick={() => setKind('task')}
            >
              タスク（完了をチェック）
            </button>
            <button
              type="button"
              className={`btn btn-sm${isEvent ? ' btn-primary' : ''}`}
              aria-pressed={isEvent}
              onClick={() => setKind('event')}
            >
              予定（チェックしない）
            </button>
          </div>
          <span className="meta-note">
            {isEvent
              ? '朝会・定例など、時間が埋まるだけのもの。タスクは作らず、カレンダーの日表示とミニ窓の「次の予定」に出します'
              : '業務記録・日報など、やったかを後で確かめたいもの。やり残すと翌日以降も「未完了」に残ります'}
          </span>
        </div>

        <div style={fieldStyle}>
          <span className="meta-note">曜日</span>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }} role="group" aria-label="曜日">
            {WEEKDAY_ORDER.map((d) => (
              <ChipToggle key={d} on={days.has(d)} onClick={() => toggleDay(d)}>
                {WEEKDAY_LABEL[d]}
              </ChipToggle>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 6, marginTop: 4 }}>
            <button type="button" className={`btn btn-sm${sameSet(days, WEEKDAYS) ? ' btn-primary' : ''}`} onClick={() => setDays(new Set(WEEKDAYS))}>
              平日
            </button>
            <button type="button" className={`btn btn-sm${sameSet(days, EVERY_DAY) ? ' btn-primary' : ''}`} onClick={() => setDays(new Set(EVERY_DAY))}>
              毎日
            </button>
          </div>
        </div>

        <div style={fieldStyle}>
          <span className="meta-note">時間</span>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
            <button
              type="button"
              className={`btn btn-sm${allDay ? ' btn-primary' : ''}`}
              aria-pressed={allDay}
              onClick={() => setAllDay((v) => !v)}
            >
              終日
            </button>
            <TimeInput ariaLabel="開始時刻" value={allDay ? '' : start} disabled={allDay} onChange={setStart} />
            <span aria-hidden>—</span>
            <TimeInput ariaLabel="終了時刻" value={allDay ? '' : end} disabled={allDay} onChange={setEnd} />
          </div>
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          <label style={{ ...fieldStyle, marginBottom: 0 }}>
            <span className="meta-note">プロジェクト</span>
            <select className="btn" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
              <option value="">なし</option>
              {projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
          </label>
          <label style={{ ...fieldStyle, marginBottom: 0 }}>
            <span className="meta-note">カテゴリ</span>
            <select className="btn" value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
              <option value="">なし</option>
              {state.categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </label>
          <label style={{ ...fieldStyle, marginBottom: 0 }}>
            <span className="meta-note">タグ</span>
            <select className="btn" value={tagId} onChange={(e) => setTagId(e.target.value)}>
              <option value="">なし</option>
              {(state.tags ?? []).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
          </label>
          {/* 予定はタスクにならないので優先度は使わない（値は残し、タスクに戻したら効く） */}
          {!isEvent && (
            <label style={{ ...fieldStyle, marginBottom: 0 }}>
              <span className="meta-note">優先度</span>
              <select className="btn" value={priority} onChange={(e) => setPriority(e.target.value)}>
                <option value="">なし</option>
                <option value="high">高</option>
                <option value="medium">中</option>
                <option value="low">低</option>
              </select>
            </label>
          )}
        </div>

        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
          <label style={{ ...fieldStyle, marginBottom: 0 }}>
            <span className="meta-note">開始日</span>
            <input className="btn" type="date" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
          </label>
          <label style={{ ...fieldStyle, marginBottom: 0 }}>
            <span className="meta-note">終了日（空欄なら無期限）</span>
            <input className="btn" type="date" value={endDate} min={startDate || undefined} onChange={(e) => setEndDate(e.target.value)} />
          </label>
        </div>

        <p className="meta-note" style={{ margin: '0 0 12px' }}>
          {isEvent ? (
            <>
              {preview} / タスクは作りません
              {rule && rule.kind !== 'event' && '（作成済みで未着手の今日以降分は取り下げます）'}
            </>
          ) : (
            <>
              {preview} / 今日から{RECURRING_HORIZON_DAYS}日分を自動で作ります
              {rule && '（未着手の今日以降分は作り直します）'}
            </>
          )}
        </p>
        {!canSave && <p className="meta-note" role="alert" style={{ color: 'var(--shu, #c0402e)', margin: '0 0 12px' }}>{errors[0]}</p>}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
          <button className="btn" onClick={onClose}>キャンセル</button>
          <button className="btn btn-primary" onClick={save} disabled={!canSave}>保存</button>
        </div>
      </div>
    </div>,
    document.body,
  )
}

// 設定画面の「定期タスク」タブ本体
export default function RecurringRulesTab() {
  const { state, actions } = useStore()
  const [editing, setEditing] = useState(null) // null | 'new' | rule
  const [confirm, setConfirm] = useState(null)
  const list = useMemo(
    () => [...(state.recurringRules ?? [])].sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0)),
    [state.recurringRules],
  )
  const projName = (id) => state.projects.find((p) => p.id === id)?.name
  const catName = (id) => state.categories.find((c) => c.id === id)?.name

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
        <button className="btn btn-primary" onClick={() => setEditing('new')}>
          <Plus size={14} style={{ verticalAlign: -2 }} /> 定期タスクを追加
        </button>
      </div>
      <EntityList
        empty={
          <EmptyState
            icon={Repeat}
            title="定期タスクはまだありません"
            hint="曜日と時間を登録すると、今日から1週間先までのタスクが自動で作られます。朝会などチェック不要なものは「予定」にできます。"
          />
        }
      >
        {list.map((r) => (
          <div
            key={r.id}
            style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 4px', borderBottom: '1px solid var(--rule)', opacity: r.active ? 1 : 0.55 }}
          >
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 14 }}>{r.title}</div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 4 }}>
                {r.kind === 'event' && <MetaChip>予定（チェックなし）</MetaChip>}
                <MetaChip>{formatRuleLabel(r)}</MetaChip>
                {!r.active && <MetaChip>停止中</MetaChip>}
                {r.project_id && projName(r.project_id) && <MetaChip>{projName(r.project_id)}</MetaChip>}
                {r.category_id && catName(r.category_id) && <MetaChip>{catName(r.category_id)}</MetaChip>}
                {r.priority && <MetaChip>優先度 {PRIORITY_LABEL[r.priority] ?? r.priority}</MetaChip>}
                {(r.start_date || r.end_date) && (
                  <MetaChip>{`${r.start_date ?? ''}〜${r.end_date ?? ''}`}</MetaChip>
                )}
              </div>
            </div>
            <IconButton
              icon={r.active ? Pause : Play}
              label={r.active ? '一時停止（未着手の今日以降分を取り下げ）' : '再開'}
              onClick={() => actions.updateRecurringRule(r.id, { active: !r.active })}
            />
            <IconButton icon={Pencil} label="編集" onClick={() => setEditing(r)} />
            <IconButton
              icon={Trash2}
              label="削除"
              danger
              onClick={() =>
                setConfirm({
                  message: `「${r.title}」を削除しますか？`,
                  detail: '今日以降の未着手の回は消えます。完了・着手済みの回は通常のタスクとして残ります。',
                  okLabel: '削除する',
                  danger: true,
                  onOk: () => { setConfirm(null); actions.deleteRecurringRule(r.id) },
                })
              }
            />
          </div>
        ))}
      </EntityList>
      {editing && <RuleEditor rule={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
      {confirm && <ConfirmDialog {...confirm} onCancel={() => setConfirm(null)} />}
    </>
  )
}
