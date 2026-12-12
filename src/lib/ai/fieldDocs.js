// AI ラボで「この変数・フィールドには何が入るか」を説明する辞書。
// lookupFieldDoc(provider, stepId, path) で引く。path は JsonTree 上のキー列（配列の添字は [] にまとめる）。

/** @typedef {{ desc: string, values?: string, readAt?: string }} FieldDoc */

/** 段階ごとの共通の説明。キー '' は段階の値そのもの */
const COMMON = {
  input: {
    '': { desc: '入力欄の文字列から前後の空白を除いたもの。これがモデルに渡る「text」になる。', readAt: 'ai/index.js parseNaturalLanguageTask' },
  },
  settings: {
    provider: { desc: '使う AI の識別子。設定 > AI で選んだもの。', values: 'gemini / claude' },
    model: { desc: 'モデル名。設定で空欄なら各プロバイダの defaultModel が使われる。', readAt: 'ai/index.js resolveActiveProvider' },
    apiKey: { desc: 'API キー（ここでは伏せて表示）。localStorage にだけ保存され、DB やバックアップには入らない。' },
  },
  prompt: {
    system: { desc: 'システムプロンプト。モデルへの「役割と出力形式の指示」。全プロバイダ共通。', readAt: 'ai/prompts.js PARSE_TASK_SYSTEM_PROMPT' },
    user: { desc: 'ユーザーメッセージ。入力文と今日の日付を JSON 文字列にしたもの。今日の日付があるので「明日」などを解決できる。', readAt: 'ai/prompts.js buildParseTaskUserMessage' },
  },
  request: {
    method: { desc: 'HTTP メソッド。生成 API はどちらも POST。' },
    url: { desc: '呼び出し先のエンドポイント。' },
    headers: { desc: '送ったヘッダ。認証キーはここに入る（表示は伏せてある）。' },
    'headers.x-api-key': { desc: 'Anthropic の認証キー。' },
    'headers.x-goog-api-key': { desc: 'Gemini（Google）の認証キー。' },
    'headers.anthropic-version': { desc: 'Anthropic API のバージョン指定。SDK が自動で付ける。' },
    'headers.anthropic-beta': { desc: 'ベータ機能の有効化。コードの betas 配列が SDK によってこのヘッダに変換される。' },
    'headers.anthropic-dangerous-direct-browser-access': { desc: 'ブラウザから直接呼ぶことの宣言。dangerouslyAllowBrowser: true のとき SDK が付ける。' },
    'headers.content-type': { desc: '本文の形式。JSON を送るので application/json。' },
    body: { desc: '送った本文（JSON）。プロバイダごとに形が違う。' },
  },
  response: {
    status: { desc: 'HTTP ステータス。200 が成功。401=キー不正、404=モデル名違い、429=利用上限、5xx=サーバー側の問題。' },
    ok: { desc: 'status が 200〜299 なら true。' },
    headers: { desc: '返ってきたヘッダ。リクエスト ID やレート制限の残量などが入る。' },
    'headers.request-id': { desc: 'Anthropic がこのリクエストに振った ID。問い合わせ時に使う。' },
    body: { desc: '返ってきた本文（JSON）。' },
  },
  raw: {
    '': { desc: 'プロバイダの generateJson が返した文字列。モデルが書いた JSON テキストそのもので、まだ文字列。', readAt: 'ai/index.js const raw = await provider.generateJson(...)' },
  },
  parsed: {
    '': { desc: 'raw を JSON.parse したオブジェクト。```json 囲みや前後の文章があっても extractJsonObject が取り除く。値はまだモデルが書いたまま。', readAt: 'ai/normalize.js extractJsonObject' },
    title: { desc: 'モデルが付けたタイトル（未整形）。' },
    scheduled_date: { desc: 'モデルが解釈した開始日（未検証）。' },
    console_end_date: { desc: 'モデルが解釈した終了日（未検証）。' },
    priority: { desc: 'モデルが付けた優先度（未検証）。' },
    subtasks: { desc: 'モデルが分解したサブタスク（未整形）。' },
    children: { desc: '［タスク分解］モデルが出した子タスク案（未整形）。各要素は title / days / assignee / note。' },
    type: { desc: '［タスクに質問］この手の種類。tool ならツールを呼んで続行、answer なら回答して終了。', values: 'tool / answer' },
    tool: { desc: '［タスクに質問］モデルが呼びたいツール名。lib/taskQuery.js の関数に対応する。', values: 'get_overview / search_tasks / get_task / get_agenda / get_wbs / get_stats' },
    args: { desc: '［タスクに質問］ツールに渡す引数。MCP サーバーの同名ツールと同じ形。' },
  },
  tool: {
    '': { desc: '［タスクに質問］モデルが指定したツールをアプリ内で実行した結果。次の呼び出しで tool_results としてモデルに渡る。DB ではなく画面の state を読む。', readAt: 'lib/taskQuery.js runQueryTool' },
    args: { desc: 'ツールに渡した引数。' },
    result: { desc: 'ツールが返したテキスト。エラーも「エラー: …」の文字列で返し、モデルが引数を直して呼び直せるようにする。' },
  },
  result: {
    '': { desc: 'normalizeParsedObject で整えた最終結果。AddTaskBar はこの値で入力欄を埋める。', readAt: 'components/AddTaskBar.jsx parseWithAi' },
    title: { desc: 'タスク名。空ならユーザーの入力文をそのまま使う。' },
    scheduled_date: { desc: '開始日（YYYY-MM-DD）。形式が違えば null に落とす。', values: 'YYYY-MM-DD / null' },
    console_end_date: { desc: '複数日タスクの終了日。開始日がない・開始日より前なら null。', values: 'YYYY-MM-DD / null' },
    priority: { desc: '優先度。決められた 3 値以外は null。', values: 'high / medium / low / null' },
    subtasks: { desc: 'サブタスク名の配列。前後の空白を除き、空文字は捨てる。' },
    '[].title': { desc: '［タスク分解］子タスク名。［一括登録］抜き出したタスク名。' },
    '[].days': { desc: '［タスク分解］見積り営業日数。1〜60 に丸める。日付は decompose.js layoutChildDates が親の開始日から割り当てる。' },
    '[].assignee': { desc: '［タスク分解］担当者名。メンバーに存在しない名前は null に落とす。' },
    '[].note': { desc: '［タスク分解］補足の一言。' },
    '[].scheduled_date': { desc: '［一括登録］開始日（期日）。形式が違えば null。', values: 'YYYY-MM-DD / null' },
    '[].console_end_date': { desc: '［一括登録］複数日の終了日。開始日以前なら null。', values: 'YYYY-MM-DD / null' },
    '[].priority': { desc: '［一括登録］優先度。決められた 3 値以外は null。', values: 'high / medium / low / null' },
    '[].category': { desc: '［一括登録］カテゴリ名。既存のカテゴリにない名前は null に落とす。' },
    '[].children': { desc: '［一括登録］子タスク（同じ形）。3 階層まで・全体で 100 件まで。BulkAddDialog が bulkAdd.js tasksToBulkText で字下げテキストに戻す。' },
  },
  text: {
    '': { desc: '応答からテキスト部分だけを取り出して連結した文字列。generateJson の戻り値になる。' },
  },
  error: {
    '': { desc: '途中で投げられたエラーのメッセージ。画面にはこれが表示される。' },
  },
}

/** Claude（Messages API）の本文。https://platform.claude.com/docs/en/api/messages */
const CLAUDE = {
  requestBody: {
    model: { desc: '使うモデルの ID。' },
    max_tokens: { desc: '出力トークン数の上限。これに達すると stop_reason が max_tokens になり、途中で切れる。' },
    output_config: { desc: '出力に関する設定。' },
    'output_config.effort': { desc: 'どれだけ考えて答えるかの度合い。低いほど速く安い。項目抜き出しなので low。', values: 'low / medium / high など' },
    fallbacks: { desc: '安全判定で断られたとき、サーバー側で別モデルに引き継ぐ設定（ベータ）。' },
    system: { desc: 'システムプロンプト。prompt 段階の system がそのまま入る。' },
    messages: { desc: '会話の履歴。今回は user の 1 件だけ。' },
    'messages[].role': { desc: '発言者。', values: 'user / assistant' },
    'messages[].content': { desc: '発言の中身。prompt 段階の user 文字列。' },
  },
  responseBody: {
    '': { desc: 'SDK が JSON を解釈して返したオブジェクト。コードでは message という変数で受け取る。', readAt: 'providers/claude.js message = await client.beta.messages.create(...)' },
    id: { desc: 'このメッセージの ID（msg_…）。' },
    type: { desc: '応答の種類。成功なら message、失敗なら error。' },
    role: { desc: '発言者。応答なので常に assistant。' },
    model: { desc: '実際に応答したモデル。fallbacks で引き継がれた場合はリクエストと違うことがある。' },
    content: { desc: '応答のブロック配列。テキスト以外（思考など）のブロックも混ざり得るので、コードでは type が text のものだけ使う。', readAt: "providers/claude.js message.content.filter((b) => b.type === 'text')" },
    'content[].type': { desc: 'ブロックの種類。', values: 'text / thinking / tool_use など' },
    'content[].text': { desc: 'モデルが書いた本文。ここに JSON が入っている。' },
    stop_reason: { desc: '生成が止まった理由。refusal なら断られたのでエラーにしている。', values: 'end_turn（正常終了）/ max_tokens（上限で切れた）/ refusal（拒否）/ stop_sequence / tool_use', readAt: "providers/claude.js message.stop_reason === 'refusal'" },
    stop_sequence: { desc: '停止文字列で止まった場合、その文字列。通常は null。' },
    usage: { desc: '消費したトークン数。料金の計算元。' },
    'usage.input_tokens': { desc: '入力（system + messages）のトークン数。' },
    'usage.output_tokens': { desc: '出力（思考を含む）のトークン数。' },
    'usage.cache_creation_input_tokens': { desc: 'プロンプトキャッシュに書き込んだトークン数。' },
    'usage.cache_read_input_tokens': { desc: 'プロンプトキャッシュから読んだトークン数（安く済む）。' },
    'usage.service_tier': { desc: '処理された提供区分。' },
    error: { desc: '失敗時の詳細。' },
    'error.type': { desc: 'エラーの種類。', values: 'authentication_error / not_found_error / rate_limit_error / overloaded_error など' },
    'error.message': { desc: 'エラーの説明文。' },
  },
}

/** Gemini（generateContent）。https://ai.google.dev/api/generate-content */
const GEMINI = {
  requestBody: {
    systemInstruction: { desc: 'システムプロンプト。parts の配列で渡す。' },
    'systemInstruction.parts[].text': { desc: 'prompt 段階の system 文字列。' },
    contents: { desc: '会話の履歴。今回は user の 1 件だけ。' },
    'contents[].role': { desc: '発言者。', values: 'user / model' },
    'contents[].parts[].text': { desc: 'prompt 段階の user 文字列。' },
    generationConfig: { desc: '生成のパラメータ。' },
    'generationConfig.temperature': { desc: '出力のばらつき。0 に近いほど毎回同じ答えになる。抜き出し用途なので低め。' },
    'generationConfig.responseMimeType': { desc: 'application/json にすると JSON だけを返すよう強制できる。' },
  },
  responseBody: {
    candidates: { desc: '応答の候補。通常 1 件で、コードは先頭だけ使う。', readAt: 'providers/gemini.js body?.candidates?.[0]' },
    'candidates[]': { desc: '候補 1 件。コードでは candidate という変数で受け取る。' },
    'candidates[].content': { desc: '候補の本文。' },
    'candidates[].content.role': { desc: '発言者。応答なので model。' },
    'candidates[].content.parts': { desc: '本文のパーツ配列。text を連結して使う。', readAt: "providers/gemini.js candidate?.content?.parts?.map((p) => p.text ?? '').join('')" },
    'candidates[].content.parts[].text': { desc: 'モデルが書いた本文。ここに JSON が入っている。' },
    'candidates[].content.parts[].thought': { desc: 'true なら思考過程のパーツ。' },
    'candidates[].finishReason': { desc: '生成が止まった理由。応答が空のときエラーメッセージに出す。', values: 'STOP（正常）/ MAX_TOKENS / SAFETY（安全判定で停止）/ RECITATION / OTHER' },
    'candidates[].index': { desc: '候補の番号。' },
    'candidates[].safetyRatings': { desc: '安全性カテゴリごとの判定。' },
    usageMetadata: { desc: '消費したトークン数。料金の計算元。' },
    'usageMetadata.promptTokenCount': { desc: '入力のトークン数。' },
    'usageMetadata.candidatesTokenCount': { desc: '出力のトークン数。' },
    'usageMetadata.thoughtsTokenCount': { desc: '思考に使ったトークン数。' },
    'usageMetadata.totalTokenCount': { desc: '合計トークン数。' },
    modelVersion: { desc: '実際に応答したモデルの版。エイリアス（gemini-flash-latest など）が何を指したか分かる。' },
    responseId: { desc: 'この応答の ID。' },
    promptFeedback: { desc: '入力そのものが拒否されたときの情報。' },
    'promptFeedback.blockReason': { desc: '入力がブロックされた理由。' },
    error: { desc: '失敗時の詳細。' },
    'error.code': { desc: 'HTTP ステータスと同じ番号。' },
    'error.message': { desc: 'エラーの説明文。コードはこれをエラーメッセージに使う。', readAt: 'providers/gemini.js body?.error?.message' },
    'error.status': { desc: 'エラーの種類。', values: 'INVALID_ARGUMENT / PERMISSION_DENIED / NOT_FOUND / RESOURCE_EXHAUSTED など' },
  },
}

const BY_PROVIDER = { claude: CLAUDE, gemini: GEMINI }

/**
 * キー列をドキュメント用のパスにする。数値添字は直前のキーに [] として付ける。
 * @param {(string|number)[]} path
 */
export function docPath(path) {
  let out = ''
  for (const k of path) {
    if (typeof k === 'number') out += '[]'
    else out += out ? `.${k}` : k
  }
  return out
}

/**
 * @param {string|null} provider
 * @param {string} stepId
 * @param {(string|number)[]} path
 * @returns {FieldDoc|null}
 */
export function lookupFieldDoc(provider, stepId, path) {
  const p = docPath(path)
  const pv = BY_PROVIDER[provider]
  const strip = (s) => (s === 'body' ? '' : s.slice('body.'.length))
  if (pv && p.startsWith('body') && (p === 'body' || p.startsWith('body.'))) {
    if (stepId === 'request' && p !== 'body') return pv.requestBody[strip(p)] ?? null
    if (stepId === 'response' && p !== 'body') return pv.responseBody[strip(p)] ?? null
  }
  if (stepId === 'message' && pv) return pv.responseBody[p] ?? null
  if (stepId === 'candidate' && pv) return pv.responseBody[p ? `candidates[].${p}` : 'candidates[]'] ?? null
  return COMMON[stepId]?.[p] ?? null
}
