-- 定期タスクのルール（曜日 + 時間）。ここから当日〜1週間先のタスクを自動生成する
CREATE TABLE IF NOT EXISTS recurring_rules (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  weekdays TEXT NOT NULL,
  start_time TEXT,
  end_time TEXT,
  project_id TEXT,
  category_id TEXT,
  tag_id TEXT,
  priority TEXT,
  start_date TEXT,
  end_date TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  generated_until TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  updated_at TEXT
);
