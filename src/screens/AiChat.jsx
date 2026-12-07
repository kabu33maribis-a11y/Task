// タスクに質問するチャット。AI が taskQuery.js のツール（MCP サーバーと同じもの）を呼んで答える。
import { useEffect, useRef, useState } from 'react'
import { useStore } from '../store/StoreContext.jsx'
import { askAboutTasks } from '../lib/ai/index.js'
import { getChatMessages, queueChatQuestion, setChatMessages, takeQueuedQuestion } from '../lib/ai/chatSession.js'
import { snapshotFromState } from '../lib/taskQuery.js'
import { runAppCommand } from '../lib/appCommands.js'
import '../styles/aichat.css'

const TOOL_LABEL = {
  get_overview: '全体の概要',
  search_tasks: 'タスク検索',
  get_task: 'タスク詳細',
  get_agenda: '日別の予定',
  get_wbs: 'WBS',
  get_stats: '完了の集計',
}

const EXAMPLES = ['今日やることは？', '先週何をした？', '遅れているタスクは？', '待ちになっているものは？']

// AI に渡す会話履歴は直近だけ（長くなるとコストが増える）
const HISTORY_LIMIT = 6

export default function AiChat() {
  const { state } = useStore()
  const stateRef = useRef(state)
  stateRef.current = state
  const [messages, setMessages] = useState(getChatMessages)
  const [input, setInput] = useState('')
  const [busy, setBusy] = useState(false)
  const [progress, setProgress] = useState([])
  const abortRef = useRef(null)
  const listRef = useRef(null)
  const inputRef = useRef(null)

  useEffect(() => setChatMessages(messages), [messages])

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight })
  }, [messages, progress])

  // パレットから渡された質問を送る。StrictMode の二重マウントでも 1 回だけ送るよう、遅らせて取り消し時は戻す
  useEffect(() => {
    const q = takeQueuedQuestion()
    if (!q) {
      inputRef.current?.focus()
      return undefined
    }
    const timer = setTimeout(() => ask(q), 0)
    return () => {
      clearTimeout(timer)
      queueChatQuestion(q)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 画面を閉じたら問い合わせを止める
  useEffect(() => () => abortRef.current?.abort(), [])

  async function ask(text) {
    const q = text.trim()
    if (!q || busy) return
    const history = messages
      .filter((m) => !m.error)
      .slice(-HISTORY_LIMIT)
      .map(({ role, text }) => ({ role, text }))
    setMessages((prev) => [...prev, { role: 'user', text: q }])
    setInput('')
    setBusy(true)
    setProgress([])
    const ac = new AbortController()
    abortRef.current = ac
    try {
      const res = await askAboutTasks(q, {
        history,
        getSnapshot: () => snapshotFromState(stateRef.current),
        signal: ac.signal,
        onStep: ({ tool }) => setProgress((p) => [...p, TOOL_LABEL[tool] ?? tool]),
      })
      setMessages((prev) => [
        ...prev,
        { role: 'assistant', text: res.text, tools: res.toolCalls.map((c) => TOOL_LABEL[c.tool] ?? c.tool) },
      ])
    } catch (e) {
      if (ac.signal.aborted) return
      setMessages((prev) => [...prev, { role: 'assistant', text: e instanceof Error ? e.message : String(e), error: true }])
    } finally {
      if (abortRef.current === ac) abortRef.current = null
      setBusy(false)
      setProgress([])
    }
  }

  return (
    <div className="aichat">
      <div className="aichat-list" ref={listRef}>
        {messages.length === 0 && (
          <div className="aichat-empty">
            <p className="meta-note">タスクの状況を質問すると、AI がデータを調べて答えます。</p>
            <div className="aichat-examples">
              {EXAMPLES.map((ex) => (
                <button key={ex} type="button" className="btn btn-sm" onClick={() => ask(ex)}>
                  {ex}
                </button>
              ))}
            </div>
          </div>
        )}
        {messages.map((m, i) => (
          <div key={i} className={`aichat-msg is-${m.role}${m.error ? ' is-error' : ''}`}>
            <div className="aichat-bubble">{m.text}</div>
            {m.tools?.length > 0 && <div className="aichat-tools">参照: {m.tools.join(' → ')}</div>}
          </div>
        ))}
        {busy && (
          <div className="aichat-msg is-assistant">
            <div className="aichat-bubble aichat-pending">
              {progress.length ? `調べています: ${progress.join(' → ')}` : '考えています…'}
            </div>
          </div>
        )}
      </div>

      <div className="aichat-compose">
        <textarea
          ref={inputRef}
          className="aichat-input"
          rows={2}
          value={input}
          placeholder="例: 案件Aで残っているのは？（Enter で送信 · Shift+Enter で改行）"
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault()
              ask(input)
            }
          }}
        />
        <div className="aichat-actions">
          {busy ? (
            <button type="button" className="btn btn-sm" onClick={() => abortRef.current?.abort()}>
              止める
            </button>
          ) : (
            <button type="button" className="btn btn-primary btn-sm" onClick={() => ask(input)} disabled={!input.trim()}>
              送信
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => setMessages([])}
            disabled={busy || messages.length === 0}
          >
            会話を消す
          </button>
          <button type="button" className="btn btn-sm aichat-lablink" onClick={() => runAppCommand('nav', { id: 'ailab' })}>
            AI ラボで中身を見る
          </button>
        </div>
      </div>
    </div>
  )
}
