/**
 * AI のタスク解析を1回だけ試す（アプリを起動せずにキーとプロンプトを確認する用）。
 * 使い方: npm run ai:smoke "明日までにレポート提出"
 * .env に AI_PROVIDER（gemini / claude）と GEMINI_API_KEY / ANTHROPIC_API_KEY を置く。
 */
import { normalizeParsedTask } from '../src/lib/ai/normalize.js'
import { buildParseTaskUserMessage, PARSE_TASK_SYSTEM_PROMPT } from '../src/lib/ai/prompts.js'
import { getProvider } from '../src/lib/ai/providers/index.js'

const KEY_ENV = { gemini: 'GEMINI_API_KEY', claude: 'ANTHROPIC_API_KEY' }

const provider = getProvider(process.env.AI_PROVIDER ?? 'gemini')
const apiKey = process.env[KEY_ENV[provider.id]]
if (!apiKey) {
  console.error(`${KEY_ENV[provider.id]} を .env に設定してください`)
  process.exit(1)
}
const model = process.env.AI_MODEL || provider.defaultModel
const text = process.argv[2] ?? '明日までにレポート提出、優先度高'
const d = new Date()
const today = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

console.log(`[${provider.label} / ${model}] ${text}`)
try {
  const raw = await provider.generateJson({
    apiKey,
    model,
    system: PARSE_TASK_SYSTEM_PROMPT,
    user: buildParseTaskUserMessage({ text, today }),
  })
  console.log(JSON.stringify(normalizeParsedTask(raw, text), null, 2))
} catch (e) {
  console.error(e instanceof Error ? e.message : e)
  process.exitCode = 1
}
