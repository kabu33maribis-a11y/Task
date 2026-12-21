-- 有給などのお休み（タスクではない日付の印。自分の休みだけを持つ）。1 日 1 件
-- part: 'full'（終日）| 'am'（午前休）| 'pm'（午後休）。name が空なら「有給」と表示する
CREATE TABLE IF NOT EXISTS days_off (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  part TEXT NOT NULL DEFAULT 'full',
  name TEXT,
  created_at TEXT,
  updated_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_days_off_date ON days_off(date);
