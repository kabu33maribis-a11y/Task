-- マイルストーン（ガントでは終了日に◆で表示）
ALTER TABLE tasks ADD COLUMN is_milestone INTEGER NOT NULL DEFAULT 0;
