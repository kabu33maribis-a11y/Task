// Google Gemini プロバイダ（REST API を fetch で直接呼ぶ）。
// https://ai.google.dev/api/generate-content

const API_BASE = 'https://generativelanguage.googleapis.com/v1beta'

/** @type {import('./index.js').AiProvider} */
export const gemini = {
  id: 'gemini',
  label: 'Gemini',
  // 常に最新の Flash を指すエイリアス。固定したいときは設定画面でモデル名を入れる
  defaultModel: 'gemini-flash-latest',
  keyUrl: 'https://aistudio.google.com/apikey',

  async generateJson({ apiKey, model, system, user, signal }) {
    const res = await fetch(`${API_BASE}/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': apiKey,
      },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        generationConfig: {
          temperature: 0.2,
          responseMimeType: 'application/json',
        },
      }),
      signal,
    })

    const body = await res.json().catch(() => ({}))
    if (!res.ok) {
      const detail = body?.error?.message ?? `HTTP ${res.status}`
      throw new Error(`Gemini API エラー: ${detail}`)
    }

    const candidate = body?.candidates?.[0]
    const text = candidate?.content?.parts?.map((p) => p.text ?? '').join('') ?? ''
    if (!text) {
      const reason = candidate?.finishReason ?? body?.promptFeedback?.blockReason ?? '不明'
      throw new Error(`Gemini から応答がありませんでした（理由: ${reason}）`)
    }
    return text
  },
}
