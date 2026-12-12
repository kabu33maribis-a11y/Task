import { useState } from 'react'
import { Copy } from 'lucide-react'
import { useProjectMap } from '../store/StoreContext.jsx'
import { taskKey } from '../lib/taskKeys.js'
import '../styles/taskKeys.css'

/** タスク番号（WEB-12 / #12）。copy=true ならクリックで「番号 タイトル」をコピーする。 */
export default function TaskKeyChip({ task, copy = false, className = '' }) {
  const projectMap = useProjectMap()
  const [copied, setCopied] = useState(false)
  const key = taskKey(task, task?.project_id ? projectMap.get(task.project_id) : null)
  if (!key) return null
  if (!copy) return <span className={`tk-key ${className}`}>{key}</span>

  function doCopy(e) {
    e.stopPropagation()
    const text = `${key} ${task.title ?? ''}`.trim()
    const done = () => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    }
    navigator.clipboard?.writeText(text).then(done, () => {})
  }

  return (
    <button
      type="button"
      className={`tk-key${copied ? ' is-copied' : ''} ${className}`}
      onClick={doCopy}
      title="番号とタイトルをコピー（コミットメッセージや PR に貼れます）"
    >
      {copied ? 'コピーしました' : key}
      {!copied && <Copy size={11} strokeWidth={2} aria-hidden />}
    </button>
  )
}
