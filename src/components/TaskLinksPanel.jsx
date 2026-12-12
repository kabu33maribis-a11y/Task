import { useEffect, useMemo, useState } from 'react'
import { ExternalLink, GitPullRequest, CircleDot, GitCommitHorizontal, FolderGit2, Link2, X } from 'lucide-react'
import { useStore } from '../store/StoreContext.jsx'
import { openExternal } from '../lib/tauri.js'
import { describeLink, normalizeUrl } from '../lib/taskKeys.js'
import '../styles/taskKeys.css'

const KIND_ICON = {
  'github-pr': GitPullRequest,
  'github-issue': CircleDot,
  'github-commit': GitCommitHorizontal,
  github: FolderGit2,
  web: Link2,
}

/** タスクに貼ったリンク（PR・Issue・仕様書など）。クリックで既定のブラウザを開く。 */
export default function TaskLinksPanel({ task }) {
  const { state, actions } = useStore()
  const [draft, setDraft] = useState('')
  const [error, setError] = useState(false)

  useEffect(() => {
    setDraft('')
    setError(false)
  }, [task.id])

  const links = useMemo(
    () =>
      (state.taskLinks ?? [])
        .filter((l) => l.task_id === task.id)
        .sort((a, b) => (a.sort_order ?? 0) - (b.sort_order ?? 0) || String(a.created_at).localeCompare(String(b.created_at))),
    [state.taskLinks, task.id],
  )

  function add() {
    const raw = draft.trim()
    if (!raw) return
    // 「タイトル https://…」の形なら前半をタイトルにする
    const m = raw.match(/^(.*?)\s*(https?:\/\/\S+)\s*$/i)
    const url = normalizeUrl(m ? m[2] : raw)
    if (!url) {
      setError(true)
      return
    }
    actions.addTaskLink(task.id, url, m?.[1] || null)
    setDraft('')
    setError(false)
  }

  return (
    <div className="tk-links">
      {links.length > 0 && (
        <ul className="tk-link-list">
          {links.map((l) => {
            const d = describeLink(l.url)
            const Icon = KIND_ICON[d.kind] ?? Link2
            return (
              <li key={l.id} className={`tk-link is-${d.kind}`}>
                <button
                  type="button"
                  className="tk-link-open"
                  onClick={() => openExternal(l.url).catch((e) => console.error('open link failed', e))}
                  title={l.url}
                >
                  <Icon size={14} strokeWidth={2} aria-hidden />
                  <span className="tk-link-label">{l.title || d.label}</span>
                  {l.title && <span className="tk-link-sub">{d.label}</span>}
                  <ExternalLink size={12} strokeWidth={2} className="tk-link-go" aria-hidden />
                </button>
                <button
                  type="button"
                  className="tk-link-del"
                  onClick={() => actions.deleteTaskLink(l.id)}
                  aria-label="リンクを外す"
                  title="リンクを外す"
                >
                  <X size={13} strokeWidth={2} aria-hidden />
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <div className="tk-link-adder">
        <input
          type="text"
          className={error ? 'is-error' : ''}
          value={draft}
          placeholder="URL を貼り付けて Enter（PR・Issue・仕様書など）"
          aria-label="リンクを追加"
          onChange={(e) => {
            setDraft(e.target.value)
            setError(false)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) add()
            if (e.key === 'Escape') setDraft('')
          }}
        />
        <button type="button" className="wbs-detail-textbtn" onClick={add} disabled={!draft.trim()}>
          追加
        </button>
      </div>
      {error && <p className="tk-error">http(s) の URL を入れてください</p>}
    </div>
  )
}
