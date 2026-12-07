-- 待ち状態（status は TODO のまま。waiting_since が非 null なら待ち）
ALTER TABLE tasks ADD COLUMN waiting_since TEXT;
ALTER TABLE tasks ADD COLUMN waiting_for TEXT;
ALTER TABLE tasks ADD COLUMN follow_up_date TEXT;
-- 今日の3つ（選んだ日 + ①②③ の順）
ALTER TABLE tasks ADD COLUMN today_pick_date TEXT;
ALTER TABLE tasks ADD COLUMN today_pick_order INTEGER;
