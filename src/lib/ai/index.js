// AI 機能の入口。画面からはこのファイルの関数だけを使う。
// 流れ: 設定を読む → プロバイダにプロンプトを渡す → 応答を normalize で整える。
// 各段階の変数は trace.js に記録され、AI ラボ画面で見られる。
import { todayStr } from '../date.js'
import { runQueryTool } from '../taskQuery.js'
import { extractJsonObject, normalizeChatStep, normalizeDecomposition, normalizeExtractedTasks, normalizeParsedObject } from './normalize.js'
import {
  buildChatUserMessage,
  buildDecomposeUserMessage,
  buildExtractTasksUserMessage,
  buildParseTaskUserMessage,
  CHAT_SYSTEM_PROMPT,
  DECOMPOSE_SYSTEM_PROMPT,
  EXTRACT_TASKS_SYSTEM_PROMPT,
  PARSE_TASK_SYSTEM_PROMPT,
} from './prompts.js'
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

/** 1 回の AI 呼び出し（プロンプト → 応答テキスト → JSON）を trace に記録しながら行う */
async function callJson(trace, { system, user, signal, label = '' }) {
  const { provider, apiKey, model } = resolveActiveProvider()
  trace.set({ provider: provider.id, model })
  trace.step('prompt', { label: `プロンプト組み立て${label}`, varName: '{ system, user }', file: 'ai/prompts.js', value: { system, user } })
  const raw = await provider.generateJson({ apiKey, model, system, user, signal, trace })
  trace.step('raw', { label: `プロバイダが返したテキスト${label}`, varName: 'raw', file: 'ai/index.js', value: raw })
  const parsed = extractJsonObject(raw)
  trace.step('parsed', { label: `JSON として解析${label}`, varName: 'parsed', file: 'ai/normalize.js', value: parsed })
  return parsed
}

/**
 * タスクを子タスクに分解する案を作る。
 * @param {{ task: object, existingChildren?: string[], members?: string[], availableBusinessDays?: number|null, instruction?: string }} input
 * @param {{ signal?: AbortSignal, source?: string }} [opts]
 * @returns {Promise<import('./normalize.js').DecomposedChild[]>}
 */
export async function decomposeTask(input, { signal, source = 'タスク分解' } = {}) {
  const trace = createTrace({ source, input: input.task?.title ?? '' })
  try {
    const members = input.members ?? []
    const user = buildDecomposeUserMessage({
      task: input.task,
      existingChildren: input.existingChildren ?? [],
      members,
      availableBusinessDays: input.availableBusinessDays ?? null,
      instruction: input.instruction?.trim() ?? '',
      today: todayStr(),
    })
    const parsed = await callJson(trace, { system: DECOMPOSE_SYSTEM_PROMPT, user, signal })
    const result = normalizeDecomposition(parsed, members)
    if (!result.length) throw new Error('子タスクの案を作れませんでした')
    trace.step('result', { label: '正規化した結果（画面に渡る値）', varName: 'result', file: 'ai/normalize.js', value: result })
    trace.finish()
    return result
  } catch (err) {
    trace.fail(err)
    throw err
  }
}

/**
 * 議事録・メールなどの文章から、やることを（階層つきで）抜き出す。一括登録の「AI で整形」用。
 * @param {string} text
 * @param {{ categories?: string[], signal?: AbortSignal, source?: string }} [opts]
 * @returns {Promise<import('./normalize.js').ExtractedTask[]>}
 */
export async function extractTasksFromText(text, { categories = [], signal, source = '一括登録' } = {}) {
  const trimmed = text?.trim()
  if (!trimmed) throw new Error('整形する文章を入力してください')
  const trace = createTrace({ source, input: trimmed })
  try {
    trace.step('input', { label: '入力文', varName: 'trimmed', file: 'ai/index.js', value: trimmed })
    const user = buildExtractTasksUserMessage({ text: trimmed, today: todayStr(), categories })
    const parsed = await callJson(trace, { system: EXTRACT_TASKS_SYSTEM_PROMPT, user, signal })
    const result = normalizeExtractedTasks(parsed, categories)
    if (!result.length) throw new Error('文章からタスクを見つけられませんでした')
    trace.step('result', { label: '正規化した結果（画面に渡る値）', varName: 'result', file: 'ai/normalize.js', value: result })
    trace.finish()
    return result
  } catch (err) {
    trace.fail(err)
    throw err
  }
}

const CHAT_MAX_TOOL_CALLS = 5

/**
 * タスクについての質問に答える。AI が問い合わせツール（taskQuery.js）を何度か呼んでから回答する。
 * @param {string} question
 * @param {{ history?: Array<{ role: 'user'|'assistant', text: string }>, getSnapshot: () => object, signal?: AbortSignal, source?: string, onStep?: (s: { tool: string, args: object }) => void }} opts
 * @returns {Promise<{ text: string, toolCalls: Array<{ tool: string, args: object }> }>}
 */
export async function askAboutTasks(question, { history = [], getSnapshot, signal, source = 'タスクに質問', onStep } = {}) {
  const q = question?.trim()
  if (!q) throw new Error('質問を入力してください')
  const trace = createTrace({ source, input: q })
  try {
    const toolResults = []
    for (let i = 0; ; i++) {
      const mustAnswer = i >= CHAT_MAX_TOOL_CALLS
      const user = buildChatUserMessage({ today: todayStr(), question: q, history, toolResults, mustAnswer })
      const parsed = await callJson(trace, { system: CHAT_SYSTEM_PROMPT, user, signal, label: `（${i + 1} 回目）` })
      const step = normalizeChatStep(parsed)
      if (step.type === 'answer') {
        trace.step('result', { label: '回答', varName: 'step.text', file: 'ai/index.js', value: step.text })
        trace.finish()
        return { text: step.text, toolCalls: toolResults.map(({ tool, args }) => ({ tool, args })) }
      }
      if (mustAnswer) throw new Error('AI が回答をまとめられませんでした')
      onStep?.({ tool: step.tool, args: step.args })
      const result = runQueryTool(getSnapshot(), step.tool, step.args)
      toolResults.push({ tool: step.tool, args: step.args, result })
      trace.step('tool', { label: `ツール実行: ${step.tool}`, varName: 'result', file: 'lib/taskQuery.js', value: { args: step.args, result } })
    }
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
