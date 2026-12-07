// AI 機能の入口。画面からはこのファイルの関数だけを使う。
// 流れ: 設定を読む → プロバイダにプロンプトを渡す → 応答を normalize で整える。
// 各段階の変数は trace.js に記録され、AI ラボ画面で見られる。
import { todayStr } from '../date.js'
import { extractJsonObject, normalizeParsedObject } from './normalize.js'
import { buildParseTaskUserMessage, PARSE_TASK_SYSTEM_PROMPT } from './prompts.js'
import { getProvider } from './providers/index.js'
import { getAiSettings } from './settings.js'
import { createTrace, maskKey } from './trace.js'

/** 現在の設定から、呼び出しに使うプロバイダ・キー・モデルを決める */
function resolveActiveProvider() {
  const s = getAiSettings()
  const provider = getProvider(s.providerId)
  const apiKey = s.keys[provider.id]?.trim()
  if (!apiKey) {
    throw new Error(`設定 > AI で ${provider.label} の API キーを入力してください`)
  }
  const model = s.models[provider.id]?.trim() || provider.defaultModel
  return { provider, apiKey, model }
}

/**
 * 自然文をタスク項目に分解する。
 * @param {string} text
 * @param {{ signal?: AbortSignal, source?: string }} [opts] source は AI ラボの履歴に出す呼び出し元名
 * @returns {Promise<import('./normalize.js').ParsedTask>}
 */
export async function parseNaturalLanguageTask(text, { signal, source = '不明' } = {}) {
  const trimmed = text?.trim()
  if (!trimmed) throw new Error('解析する文を入力してください')
  const trace = createTrace({ source, input: trimmed })
  try {
    trace.step('input', { label: '入力文', varName: 'trimmed', file: 'ai/index.js', value: trimmed })

    const { provider, apiKey, model } = resolveActiveProvider()
    trace.set({ provider: provider.id, model })
    trace.step('settings', {
      label: '使うプロバイダ・モデル',
      varName: '{ provider, apiKey, model }',
      file: 'ai/index.js',
      value: { provider: provider.id, model, apiKey: maskKey(apiKey) },
    })

    const system = PARSE_TASK_SYSTEM_PROMPT
    const user = buildParseTaskUserMessage({ text: trimmed, today: todayStr() })
    trace.step('prompt', { label: 'プロンプト組み立て', varName: '{ system, user }', file: 'ai/prompts.js', value: { system, user } })

    const raw = await provider.generateJson({ apiKey, model, system, user, signal, trace })
    trace.step('raw', { label: 'プロバイダが返したテキスト', varName: 'raw', file: 'ai/index.js', value: raw })

    const parsed = extractJsonObject(raw)
    trace.step('parsed', { label: 'JSON として解析', varName: 'parsed', file: 'ai/normalize.js', value: parsed })

    const result = normalizeParsedObject(parsed, trimmed)
    trace.step('result', { label: '正規化した結果（画面に渡る値）', varName: 'result', file: 'ai/normalize.js', value: result })
    trace.finish()
    return result
  } catch (err) {
    trace.fail(err)
    throw err
  }
}

/** 設定画面の「接続テスト」用。成功すれば使ったプロバイダ名とモデルを返す */
export async function testAiConnection() {
  const { provider, model } = resolveActiveProvider()
  await parseNaturalLanguageTask('明日 接続テスト', { source: '接続テスト' })
  return { label: provider.label, model }
}
