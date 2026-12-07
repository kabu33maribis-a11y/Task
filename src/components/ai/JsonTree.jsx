// JSON 値を折りたたみ可能なツリーで表示する（AI ラボ用）。
// キーをクリックすると onSelect(path, value) を呼ぶ。説明があるキー（hasDoc(path) が true）は下線付き。
import { useState } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'

const LONG_STRING = 160

function samePath(a, b) {
  return !!a && !!b && a.length === b.length && a.every((k, i) => k === b[i])
}

function isContainer(v) {
  return v !== null && typeof v === 'object'
}

function Primitive({ value }) {
  const [full, setFull] = useState(false)
  if (value === null) return <span className="jt-null">null</span>
  if (typeof value === 'boolean') return <span className="jt-bool">{String(value)}</span>
  if (typeof value === 'number') return <span className="jt-num">{value}</span>
  const s = String(value)
  const long = s.length > LONG_STRING
  return (
    <span className="jt-str">
      &quot;{long && !full ? `${s.slice(0, LONG_STRING)}…` : s}&quot;
      {long && (
        <button type="button" className="jt-more" onClick={() => setFull((v) => !v)}>
          {full ? '短く' : `全文（${s.length} 文字）`}
        </button>
      )}
    </span>
  )
}

function Node({ name, value, path, depth, openDepth, onSelect, selectedPath, hasDoc }) {
  const container = isContainer(value)
  const [open, setOpen] = useState(depth < openDepth)
  const entries = container ? (Array.isArray(value) ? value.map((v, i) => [i, v]) : Object.entries(value)) : []
  const selected = samePath(path, selectedPath)
  const documented = hasDoc?.(path)

  const keyEl =
    name === undefined ? null : (
      <button
        type="button"
        className={`jt-key${documented ? ' has-doc' : ''}${selected ? ' is-selected' : ''}`}
        onClick={() => onSelect?.(path, value)}
        title={documented ? 'クリックで説明を表示' : 'クリックで値の情報を表示'}
      >
        {typeof name === 'number' ? `[${name}]` : name}
      </button>
    )

  if (!container) {
    return (
      <div className="jt-row" style={{ paddingLeft: depth * 14 }}>
        <span className="jt-caret-spacer" />
        {keyEl}
        {keyEl && <span className="jt-colon">:</span>}
        <Primitive value={value} />
      </div>
    )
  }

  const isArr = Array.isArray(value)
  const summary = isArr ? `[${entries.length}]` : `{${entries.length}}`
  return (
    <>
      <div className="jt-row" style={{ paddingLeft: depth * 14 }}>
        <button type="button" className="jt-caret" onClick={() => setOpen((v) => !v)} aria-label={open ? '閉じる' : '開く'}>
          {open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        </button>
        {keyEl}
        {keyEl && <span className="jt-colon">:</span>}
        <span className="jt-summary" onClick={() => setOpen((v) => !v)}>
          {isArr ? '配列' : 'オブジェクト'} {summary}
        </span>
      </div>
      {open &&
        entries.map(([k, v]) => (
          <Node
            key={k}
            name={k}
            value={v}
            path={[...path, k]}
            depth={depth + 1}
            openDepth={openDepth}
            onSelect={onSelect}
            selectedPath={selectedPath}
            hasDoc={hasDoc}
          />
        ))}
    </>
  )
}

/**
 * @param {{
 *   value: any,
 *   openDepth?: number,
 *   onSelect?: (path: (string|number)[], value: any) => void,
 *   selectedPath?: (string|number)[] | null,
 *   hasDoc?: (path: (string|number)[]) => boolean,
 * }} props
 */
export default function JsonTree({ value, openDepth = 2, onSelect, selectedPath, hasDoc }) {
  if (typeof value === 'string' && value.includes('\n')) {
    return <pre className="jt-pre">{value}</pre>
  }
  return (
    <div className="jt">
      <Node value={value} path={[]} depth={0} openDepth={openDepth} onSelect={onSelect} selectedPath={selectedPath} hasDoc={hasDoc} />
    </div>
  )
}
