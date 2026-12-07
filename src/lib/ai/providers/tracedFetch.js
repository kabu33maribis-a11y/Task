// fetch を包んで、実際に送った HTTP リクエストと返ってきたレスポンスをトレースに記録する。
// trace がなければ素の fetch をそのまま使う（スモークテストなど）。
import { maskKey } from '../trace.js'

const SECRET_HEADERS = new Set(['x-api-key', 'x-goog-api-key', 'authorization'])

function headersToObject(h) {
  if (!h) return {}
  if (typeof h.forEach === 'function' && !Array.isArray(h)) {
    const out = {}
    h.forEach((v, k) => {
      out[k] = v
    })
    return out
  }
  if (Array.isArray(h)) return Object.fromEntries(h)
  return { ...h }
}

function maskHeaders(obj) {
  const out = {}
  for (const [k, v] of Object.entries(obj)) {
    out[k] = SECRET_HEADERS.has(k.toLowerCase()) ? maskKey(v) : v
  }
  return out
}

function maskUrl(url) {
  try {
    const u = new URL(url)
    if (u.searchParams.has('key')) u.searchParams.set('key', maskKey(u.searchParams.get('key')))
    return u.toString()
  } catch {
    return url
  }
}

function parseMaybeJson(text) {
  if (typeof text !== 'string') return text ?? null
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}

/**
 * @param {import('../trace.js').TraceRecorder} [trace]
 * @returns {typeof fetch}
 */
export function makeTracedFetch(trace) {
  const base = (...args) => globalThis.fetch(...args)
  if (!trace) return base
  return async (input, init = {}) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    trace.step('request', {
      label: 'HTTP リクエスト',
      varName: 'fetch(url, init)',
      file: 'providers/tracedFetch.js',
      value: {
        method: init.method ?? 'GET',
        url: maskUrl(url),
        headers: maskHeaders(headersToObject(init.headers)),
        body: parseMaybeJson(init.body),
      },
    })
    const res = await base(input, init)
    const text = await res.clone().text().catch(() => '')
    trace.step('response', {
      label: 'HTTP レスポンス',
      varName: 'res',
      file: 'providers/tracedFetch.js',
      value: {
        status: res.status,
        ok: res.ok,
        headers: headersToObject(res.headers),
        body: parseMaybeJson(text),
      },
    })
    return res
  }
}
