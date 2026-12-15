-- タスク番号（全体の通し番号）・プロジェクトキー・タスクのリンク
ALTER TABLE tasks ADD COLUMN task_no INTEGER;
ALTER TABLE projects ADD COLUMN key TEXT;

CREATE TABLE IF NOT EXISTS task_links (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_task_links_task ON task_links(task_id);
