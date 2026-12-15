# 定期タスク 仕様書

## 目的

「週次定例 月・木 10:00–11:00」のように、決まった曜日・時間に発生するタスクを毎回手で作らずに済むようにする。
既存のテンプレート（毎月の日付・手動展開）とは別に、曜日と時間のルールから自動でタスクを作る。

## 対象範囲

### 初期リリースの対象

- 設定 > 定期タスク でルールを追加・編集・一時停止・削除
- ルール: タスク名 / 曜日（複数可、「平日」「毎日」プリセット）/ 時間（終日 or 開始–終了）/ プロジェクト・カテゴリ・タグ・優先度 / 開始日・終了日（任意）
- 生成: 今日から 7 日分（今日〜6 日後）のうち曜日が合う日に単日タスク（`scheduled_date` + `start_time`/`end_time`）を作る
- 生成された行はタスク名の横に ↻ を表示（`TaskItem`）

### 対象外

- 祝日のスキップ、隔週・毎月第 n 曜日
- 担当者・チェックリスト・子タスクの引き継ぎ
- 既存テンプレートとの統合

## ユーザー仕様

- 生成のきっかけ: 起動（読み込み完了）時、日付が変わった時（60 秒ごとに確認）、ウィンドウにフォーカスが戻った時
- 過去日には遡って作らない（しばらく起動しなかった場合も今日以降のみ）
- 生成したタスクは通常のタスクと同じ。編集・完了・削除は自由
- 削除した回は作り直さない（`generated_until` を進めているため）
- ルールの編集・再開: 今日以降で「未着手」の回を取り下げてから、新しい内容で作り直す
  - 未着手 = 未完了・作業の状態なし・待ちなし・作業記録なし・作成後に編集していない・子タスクなし
  - 残した回（完了・着手済み・編集済み）と同じ日には作らない
- 一時停止: 今日以降の未着手の回を取り下げる。再開で今日から作り直す
- 削除: 今日以降の未着手の回を取り下げ、残った回は `recurrence` を外して通常のタスクにする
- 削除済みのプロジェクト・カテゴリ・タグを参照しているルールは、その項目なしで作る

## データ設計

### `recurring_rules`（migration `020_add_recurring_rules.sql`）

| 列 | 内容 |
|---|---|
| id | `rr_…` |
| title | タスク名 |
| weekdays | `"1,3,5"`（`Date#getDay()`: 0=日〜6=土）。state 上は数値配列 |
| start_time / end_time | `HH:MM`。null は終日。終了 ≤ 開始なら開始 + 60 分 |
| project_id / category_id / tag_id / priority | 生成タスクへ写す |
| start_date / end_date | 有効期間（YYYY-MM-DD、null 可） |
| active | 1/0 |
| generated_until | 生成済みの最終日 |
| sort_order / created_at / updated_at | |

### `tasks.recurrence`

初期スキーマからの予約列。生成元ルールの id を入れる。

## 実装

- 純関数: `src/lib/recurringRules.js`（`planOccurrences` / `occurrencesToCreate` / `withdrawableOccurrenceIds` / `normalizeRecurringRule` / `formatRuleLabel`）、テスト `recurringRules.test.js`
- reducer: `StoreContext` の `ADD_/UPDATE_/DELETE_RECURRING_RULE`、`GENERATE_RECURRING`（`generateRecurringTasks` / `withdrawRecurringTasks`）
- 生成のきっかけ: `StoreProvider` の useEffect（main ウィンドウのみ。ミニ窓は StoreProvider を持たない）
- UI: `src/components/RecurringRulesTab.jsx`（`SettingsModal` の「定期タスク」タブ）
- 保存: `src/lib/repo/entities.js` の `recurringRules`、バックアップ JSON にも含める

## 受け入れテスト

- 月・水・金のルールを月曜に作ると、今日・水・金の 3 件ができる。時間がタイムラインに出る
- 再起動しても重複しない。1 件削除して再起動しても戻らない
- 翌日になると 7 日先の分が 1 日ずつ増える
- 時間を変えると、未着手の今日以降分だけ新しい時間になる。完了済みの回はそのまま・同じ日に重複しない
- 一時停止で今日以降の未着手分が消え、再開で戻る
- 終了日を過ぎた日には作らない

## 未確定事項

- 複数 PC で同じ DB を共有した場合、両方で同時に生成すると重複しうる（`generated_until` が後勝ちのため）
