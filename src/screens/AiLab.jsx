// AI ラボ: AI 呼び出し 1 回ぶんの流れを、段階ごとの「変数名と値」で見せる学習用画面。
// ここから自由に送信できるほか、クイック追加・接続テストの呼び出しも履歴に出る（メモリのみ・直近 20 件）。
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { ArrowRight, Info, Send } from 'lucide-react'
import JsonTree from '../components/ai/JsonTree.jsx'
import { parseNaturalLanguageTask } from '../lib/ai/index.js'
import { lookupFieldDoc } from '../lib/ai/fieldDocs.js'
import { PROVIDERS } from '../lib/ai/providers/index.js'
import { useAiSettings } from '../lib/ai/settings.js'
import { getTraces, subscribeTraces } from '../lib/ai/trace.js'
import { runAppCommand } from '../lib/appCommands.js'
import '../styles/ailab.css'

const SAMPLE = '来週月曜までに企画書を作る。構成、執筆、見直しの順で。優先度高め'
const IDENT = /^[A-Za-z_$][\w$]*$/

function formatTime(ms) {
  const d = new Date(ms)
  return d.toTimeString().slice(0, 8)
}

function typeOf(v) {
  if (v === null) return 'null'
  if (Array.isArray(v)) return `配列（${v.length} 件）`
  if (typeof v === 'object') return `オブジェクト（${Object.keys(v).length} キー）`
  if (typeof v === 'string') return `文字列（${v.length} 文字）`
  return typeof v === 'number' ? '数値' : typeof v === 'boolean' ? '真偽値' : typeof v
}

/** コード上でその値を参照する式（message.content[0].text など）。作れないときは null */
function accessorOf(step, path) {
  if (!IDENT.test(step.varName) || step.id === 'request' || step.id === 'response') return null
  let s = step.varName
  for (const k of path) {
    if (typeof k === 'number') s += `[${k}]`
    else if (IDENT.test(k)) s += `.${k}`
    else s += `['${k}']`
  }
  return s
}

/** レスポンスからトークン使用量を拾う（Claude: usage / Gemini: usageMetadata） */
function usageOf(trace) {
  const res = [...trace.steps].reverse().find((s) => s.id === 'response')
  const body = res?.value?.body
  if (!body || typeof body !== 'object') return { status: res?.value?.status ?? null }
  if (body.usage) return { status: res.value.status, input: body.usage.input_tokens, output: body.usage.output_tokens }
  if (body.usageMetadata) {
    return { status: res.value.status, input: body.usageMetadata.promptTokenCount, output: body.usageMetadata.candidatesTokenCount }
  }
  return { status: res.value.status }
}

export default function AiLab() {
  const traces = useSyncExternalStore(subscribeTraces, getTraces)
  const settings = useAiSettings()
  const provider = PROVIDERS[settings.providerId]
  const hasKey = !!settings.keys[provider?.id]?.trim()
  const model = settings.models[provider?.id]?.trim() || provider?.defaultModel

  const [input, setInput] = useState(SAMPLE)
  const [running, setRunning] = useState(false)
  const [selectedId, setSelectedId] = useState(null)
  const [sel, setSel] = useState(null) // { stepIndex, path, value }

  // 新しい呼び出しが来たら、それを表示する
  const newestId = traces[0]?.id
  useEffect(() => {
    setSelectedId(null)
    setSel(null)
  }, [newestId])

  const trace = traces.find((t) => t.id === selectedId) ?? traces[0] ?? null

  async function send() {
    const t = input.trim()
    if (!t || running) return
    setRunning(true)
    try {
      await parseNaturalLanguageTask(t, { source: 'AI ラボ' })
    } catch {
      // 失敗はトレースに記録されて画面に出る
    } finally {
      setRunning(false)
    }
  }

  return (
    <div className="ailab">
      <div className="ailab-compose">
        <textarea
          className="ailab-input"
          value={input}
          rows={2}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) send()
          }}
          placeholder="AI に渡す文を入力（Ctrl+Enter で送信）"
        />
        <div className="ailab-compose-side">
          <button className="btn btn-primary ailab-send" type="button" onClick={send} disabled={running || !input.trim()}>
            <Send size={14} /> {running ? '送信中…' : '送信'}
          </button>
          <div className="ailab-meta">
            {provider?.label} / <code>{model}</code>
          </div>
        </div>
      </div>
      {!hasKey && (
        <div className="ailab-notice">
          {provider?.label} の API キーが未設定。
          <button type="button" className="btn btn-sm" onClick={() => runAppCommand('nav', { id: 'settings' })}>
            設定を開く
          </button>
        </div>
      )}

      <div className="ailab-main">
        <aside className="ailab-history" aria-label="呼び出し履歴">
          <div className="ailab-section-title">履歴</div>
          {traces.length === 0 && <p className="ailab-empty">まだ呼び出しがない。上から送信するか、クイック追加の AI ボタンを使うとここに出る。</p>}
          {traces.map((t) => (
            <button
              key={t.id}
              type="button"
              className={`ailab-hist-item${t.id === trace?.id ? ' is-active' : ''}`}
              onClick={() => {
                setSelectedId(t.id)
                setSel(null)
              }}
            >
              <span className={`ailab-dot is-${t.status}`} />
              <span className="ailab-hist-body">
                <span className="ailab-hist-top">
                  {formatTime(t.startedAt)} · {t.source}
                </span>
                <span className="ailab-hist-input">{t.input}</span>
                <span className="ailab-hist-sub">
                  {t.provider ?? '—'}
                  {t.durationMs != null && ` · ${t.durationMs}ms`}
                </span>
              </span>
            </button>
          ))}
        </aside>

        {trace ? (
          <TraceView trace={trace} sel={sel} setSel={setSel} />
        ) : (
          <div className="ailab-placeholder">
            送信すると、入力 → プロンプト → HTTP リクエスト → レスポンス → JSON 解析 → 正規化 の各段階で、変数に何が入っていたかを表示する。
          </div>
        )}
      </div>
    </div>
  )
}

function TraceView({ trace, sel, setSel }) {
  const usage = usageOf(trace)
  const selStep = sel ? trace.steps[sel.stepIndex] : null
  const doc = useMemo(
    () => (selStep ? lookupFieldDoc(trace.provider, selStep.id, sel.path) : null),
    [trace.provider, selStep, sel],
  )

  function jump(i) {
    document.getElementById(`ailab-step-${trace.id}-${i}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  return (
    <div className="ailab-trace">
      <div className="ailab-steps">
        <div className="ailab-summary">
          <span className={`ailab-chip is-${trace.status}`}>
            {trace.status === 'ok' ? '成功' : trace.status === 'error' ? '失敗' : '実行中'}
          </span>
          {trace.model && <span className="ailab-chip">{trace.model}</span>}
          {usage.status != null && <span className="ailab-chip">HTTP {usage.status}</span>}
          {usage.input != null && <span className="ailab-chip">入力 {usage.input} tok</span>}
          {usage.output != null && <span className="ailab-chip">出力 {usage.output} tok</span>}
          {trace.durationMs != null && <span className="ailab-chip">{trace.durationMs} ms</span>}
        </div>

        <nav className="ailab-flow" aria-label="処理の流れ">
          {trace.steps.map((s, i) => (
            <span key={i} className="ailab-flow-item">
              {i > 0 && <ArrowRight size={12} className="ailab-flow-arrow" />}
              <button type="button" className={`ailab-flow-chip${s.id === 'error' ? ' is-error' : ''}`} onClick={() => jump(i)}>
                {i + 1}. {s.label}
              </button>
            </span>
          ))}
        </nav>

        {trace.steps.map((s, i) => (
          <section key={i} id={`ailab-step-${trace.id}-${i}`} className={`ailab-card${s.id === 'error' ? ' is-error' : ''}`}>
            <header className="ailab-card-head">
              <span className="ailab-card-no">{i + 1}</span>
              <span className="ailab-card-label">{s.label}</span>
              <button
                type="button"
                className={`ailab-var${sel?.stepIndex === i && sel.path.length === 0 ? ' is-selected' : ''}`}
                onClick={() => setSel({ stepIndex: i, path: [], value: s.value })}
                title="この変数の説明を表示"
              >
                {s.varName}
              </button>
              <span className="ailab-card-at">+{s.atMs}ms</span>
            </header>
            {s.file && <div className="ailab-card-file">{s.file}</div>}
            <JsonTree
              key={`${trace.id}-${i}`}
              value={s.value}
              openDepth={s.id === 'request' || s.id === 'response' ? 2 : 3}
              selectedPath={sel?.stepIndex === i ? sel.path : null}
              onSelect={(path, value) => setSel({ stepIndex: i, path, value })}
              hasDoc={(path) => !!lookupFieldDoc(trace.provider, s.id, path)}
            />
          </section>
        ))}
      </div>

      <aside className="ailab-doc" aria-label="変数の説明">
        <div className="ailab-section-title">
          <Info size={13} /> 説明
        </div>
        {!selStep ? (
          <p className="ailab-empty">カード見出しの変数名や、ツリーのキーをクリックすると、そこに何が入っているかを説明する。下線付きのキーは解説あり。</p>
        ) : (
          <DocPanel step={selStep} path={sel.path} value={sel.value} doc={doc} />
        )}
      </aside>
    </div>
  )
}

function DocPanel({ step, path, value, doc }) {
  const accessor = accessorOf(step, path)
  const name = path.length ? path[path.length - 1] : step.varName
  const preview = (() => {
    const s = typeof value === 'string' ? value : JSON.stringify(value, null, 2)
    return s.length > 600 ? `${s.slice(0, 600)}…` : s
  })()
  return (
    <div className="ailab-doc-body">
      <div className="ailab-doc-name">{typeof name === 'number' ? `[${name}]` : name}</div>
      <dl className="ailab-doc-dl">
        <dt>段階</dt>
        <dd>{step.label}</dd>
        {accessor && (
          <>
            <dt>コードでの参照</dt>
            <dd>
              <code>{accessor}</code>
            </dd>
          </>
        )}
        <dt>型</dt>
        <dd>{typeOf(value)}</dd>
        <dt>説明</dt>
        <dd>{doc?.desc ?? '（この項目の解説はまだない）'}</dd>
        {doc?.values && (
          <>
            <dt>取りうる値</dt>
            <dd>{doc.values}</dd>
          </>
        )}
        {doc?.readAt && (
          <>
            <dt>コードで使っている箇所</dt>
            <dd>
              <code>{doc.readAt}</code>
            </dd>
          </>
        )}
        <dt>実際の値</dt>
        <dd>
          <pre className="ailab-doc-value">{preview}</pre>
        </dd>
      </dl>
    </div>
  )
}
