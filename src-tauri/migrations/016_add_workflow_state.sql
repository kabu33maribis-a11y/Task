-- 作業の状態（進行中 / レビュー）。null = 未着手。完了は従来どおり status = 'DONE'
ALTER TABLE tasks ADD COLUMN workflow_state TEXT;
