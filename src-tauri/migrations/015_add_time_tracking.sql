-- 見積工数（分）と作業時間の記録（実績工数）
ALTER TABLE tasks ADD COLUMN estimate_minutes INTEGER;

CREATE TABLE IF NOT EXISTS time_entries (
  id TEXT PRIMARY KEY,
  task_id TEXT NOT NULL,
  work_date TEXT NOT NULL,
  minutes INTEGER NOT NULL,
  started_at TEXT,
  ended_at TEXT,
  note TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_time_entries_task ON time_entries(task_id);
CREATE INDEX IF NOT EXISTS idx_time_entries_date ON time_entries(work_date);
