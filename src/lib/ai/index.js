// AI 機能の入口。画面からはこのファイルの関数だけを使う。
// 流れ: 設定を読む → プロバイダにプロンプトを渡す → 応答を normalize で整える。
import { todayStr } from '../date.js'
import { normalizeParsedTask } from './normalize.js'
import { buildParseTaskUserMessage, PARSE_TASK_SYSTEM_PROMPT } from './prompts.js'
import { getProvider } from './providers/index.js'
import { getAiSettings } from './settings.js'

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
 * @param {{ signal?: AbortSignal }} [opts]
 * @returns {Promise<import('./normalize.js').ParsedTask>}
 */
export async function parseNaturalLanguageTask(text, { signal } = {}) {
  const trimmed = text?.trim()
  if (!trimmed) throw new Error('解析する文を入力してください')
  const { provider, apiKey, model } = resolveActiveProvider()
  const raw = await provider.generateJson({
    apiKey,
    model,
    system: PARSE_TASK_SYSTEM_PROMPT,
    user: buildParseTaskUserMessage({ text: trimmed, today: todayStr() }),
    signal,
  })
  return normalizeParsedTask(raw, trimmed)
}

/** 設定画面の「接続テスト」用。成功すれば使ったプロバイダ名とモデルを返す */
export async function testAiConnection() {
  const { provider, model } = resolveActiveProvider()
  await parseNaturalLanguageTask('明日 接続テスト')
  return { label: provider.label, model }
}
