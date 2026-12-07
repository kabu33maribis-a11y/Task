// タスク解析用のプロンプト。どのプロバイダでも同じものを使う。

export const PARSE_TASK_SYSTEM_PROMPT = `You parse natural-language task descriptions into structured task fields for a Japanese personal task manager.

Return a single JSON object only (no prose, no code fences) with this shape:
{
  "title": string,
  "scheduled_date": "YYYY-MM-DD" | null,
  "console_end_date": "YYYY-MM-DD" | null,
  "priority": "high" | "medium" | "low" | null,
  "subtasks": string[]
}

Rules:
- "title" is a concise task title in the same language as the input.
- Use the provided "today" date for relative expressions (明日, 来週月曜, etc.).
- scheduled_date is the start date; console_end_date is optional end date for multi-day tasks.
- subtasks holds child task titles when the input implies a breakdown; otherwise [].
- Do not invent categories or projects.`

/**
 * モデルに渡す user メッセージを作る。
 * @param {{ text: string, today: string }} input today は YYYY-MM-DD
 */
export function buildParseTaskUserMessage({ text, today }) {
  return JSON.stringify({ text, today })
}
