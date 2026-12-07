// AI プロバイダの登録表。
// 新しいプロバイダを足すときは、このフォルダに AiProvider を満たすファイルを作り、下の PROVIDERS に追加するだけ。
// 設定画面の選択肢はここから自動で作られる。
//
// providers/ のファイルは React・localStorage に依存させない（Node のスモークテストからも呼ぶため）。

import { claude } from './claude.js'
import { gemini } from './gemini.js'

/**
 * @typedef {object} GenerateJsonArgs
 * @property {string} apiKey
 * @property {string} model
 * @property {string} system  システムプロンプト
 * @property {string} user    ユーザーメッセージ
 * @property {AbortSignal} [signal]
 * @property {import('../trace.js').TraceRecorder} [trace]  渡されたら HTTP の中身と途中の変数を記録する（AI ラボ用）
 */

/**
 * @typedef {object} AiProvider
 * @property {string} id            設定に保存する識別子
 * @property {string} label         画面に出す名前
 * @property {string} defaultModel  モデル未指定時に使うモデル
 * @property {string} keyUrl        API キーを発行するページ
 * @property {(args: GenerateJsonArgs) => Promise<string>} generateJson  モデルの応答テキスト（JSON）を返す。失敗時は日本語メッセージで throw
 */

/** @type {Record<string, AiProvider>} */
export const PROVIDERS = {
  gemini,
  claude,
}

export const DEFAULT_PROVIDER_ID = 'gemini'

/** @returns {AiProvider} */
export function getProvider(id) {
  const p = PROVIDERS[id]
  if (!p) throw new Error(`未対応の AI プロバイダです: ${id}`)
  return p
}
