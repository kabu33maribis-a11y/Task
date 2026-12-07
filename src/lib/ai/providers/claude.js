// Anthropic Claude プロバイダ（公式 SDK @anthropic-ai/sdk を使う）。
// https://platform.claude.com/docs/en/api/messages
//
// trace を渡すと、SDK が実際に送った HTTP と返った message を記録する（AI ラボ用）。
//
// アプリ（webview）から直接呼ぶため dangerouslyAllowBrowser を有効にしている。
// キーは利用者本人の端末内にだけあり、第三者に配る Web ページではないので許容する。

import { makeTracedFetch } from './tracedFetch.js'

/** @type {import('./index.js').AiProvider} */
export const claude = {
  id: 'claude',
  label: 'Claude',
  defaultModel: 'claude-opus-5-5',
  keyUrl: 'https://platform.claude.com/settings/keys',

  async generateJson({ apiKey, model, system, user, signal, trace }) {
    // 使うときだけ読み込む（Gemini 利用時は SDK をロードしない）
    const { default: Anthropic } = await import('@anthropic-ai/sdk')
    const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true, fetch: makeTracedFetch(trace) })

    let message
    try {
      message = await client.beta.messages.create(
        {
          model,
          max_tokens: 16000,
          // 項目の抜き出しだけなので思考は浅くてよい
          output_config: { effort: 'low' },
          // 安全判定で断られたとき、サーバー側で別モデルに引き継ぐ
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          system,
          messages: [{ role: 'user', content: user }],
        },
        { signal },
      )
    } catch (err) {
      throw new Error(`Claude API エラー: ${describeError(Anthropic, err)}`)
    }

    trace?.step('message', { label: 'SDK が返した message', varName: 'message', file: 'providers/claude.js', value: message })

    if (message.stop_reason === 'refusal') {
      throw new Error('Claude がこの入力の処理を断りました')
    }
    const text = message.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('')
    trace?.step('text', { label: 'text ブロックを連結', varName: 'text', file: 'providers/claude.js', value: text })
    if (!text) throw new Error('Claude から応答がありませんでした')
    return text
  },
}

function describeError(Anthropic, err) {
  if (err instanceof Anthropic.AuthenticationError) return 'API キーが正しくありません'
  if (err instanceof Anthropic.PermissionDeniedError) return 'このキーでは利用できません'
  if (err instanceof Anthropic.NotFoundError) return 'モデル名が見つかりません'
  if (err instanceof Anthropic.RateLimitError) return '利用上限に達しました。少し待ってから再試行してください'
  if (err instanceof Anthropic.APIConnectionError) return '接続できませんでした'
  if (err instanceof Anthropic.APIError) return `${err.status ?? ''} ${err.message}`.trim()
  return err instanceof Error ? err.message : String(err)
}
