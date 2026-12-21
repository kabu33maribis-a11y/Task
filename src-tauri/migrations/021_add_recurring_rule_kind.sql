-- 定期ルールの種類: 'task' = 完了をチェックするタスクを作る / 'event' = タスクを作らず予定として表示だけする
ALTER TABLE recurring_rules ADD COLUMN kind TEXT NOT NULL DEFAULT 'task';
