// 「タスクに質問」の会話を、画面を閉じても保つための小さな置き場（メモリのみ。再起動で消える）。
// パレットから質問を渡すときは queueChatQuestion → 画面側が takeQueuedQuestion で受け取る。

/** @typedef {{ role: 'user'|'assistant', text: string, tools?: string[], error?: boolean }} ChatMessage */

/** @type {ChatMessage[]} */
let messages = []
let queued = null

export const getChatMessages = () => messages
export function setChatMessages(next) {
  messages = next
}

export function queueChatQuestion(q) {
  queued = q?.trim() || null
}

export function takeQueuedQuestion() {
  const q = queued
  queued = null
  return q
}
