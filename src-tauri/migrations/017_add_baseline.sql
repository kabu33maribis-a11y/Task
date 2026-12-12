-- ベースライン（保存した時点の計画期間）。プロジェクトには保存日時を持つ
ALTER TABLE tasks ADD COLUMN baseline_start TEXT;
ALTER TABLE tasks ADD COLUMN baseline_end TEXT;
ALTER TABLE projects ADD COLUMN baseline_at TEXT;
