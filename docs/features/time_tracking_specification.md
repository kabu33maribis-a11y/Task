# 見積工数・実績工数 仕様書

## 目的

タスクごとに「どれくらいかかる見込みか（見積）」と「実際にかかった時間（実績）」を残し、
見積の当たり外れ・プロジェクト別の時間の使い方を振り返れるようにする。
既存の「取り組み（ミニ窓のタイマー）」は経過時間を保存していなかったので、これを実績の入口にする。

## 対象範囲

### 初期リリースの対象

- タスクの見積工数（分）の入力
- 作業記録（time_entries）: タイマー停止時の自動記録、手入力、削除
- 子タスクを含めた見積・実績の集計（WBS の親タスク）
- コンソールのタスク行のバッジ、WBS 詳細の「工数」カード
- ログ画面: 月の作業時間（プロジェクト別・タスク別）、見積と実績（その月に完了したタスク）
- 月次レポート（.txt）と WBS の Excel 出力に見積・実績を追加
- AI の「タスクに質問」/ MCP の get_task に工数を表示

### 対象外

- 担当者ごとの工数（作業記録に member_id を持たない）
- 記録の編集 UI（削除して入れ直す）
- 日付をまたいだタイマーの日ごとの分割（開始日の記録になる）

## ユーザー仕様

- 見積・作業時間の入力は `90` `90m` `90分` `1.5h` `1h30m` `1時間30分` `1:30` `0.5d`（1 日 = 8 時間）を受け付ける。数字だけは分。
- 解釈できない入力は欄を赤くし、保存しない。見積を空にすると見積なし。
- タイマー（「計測」ボタン / コンソール行の ▶ / Ctrl+K / ミニ窓）は、停止・別タスクへの切り替え・完了・削除で終わり、その時点で作業記録になる。
  - 1 分未満は記録しない。12 時間を超える分は 12 時間で打ち切り、メモに元の時間を残す（つけっぱなし対策）。
  - 作業日はタイマー開始日。
- 親タスクの見積は「子に見積があれば子の合計、なければ自身の見積」。実績は「自身 + 子孫の記録の合計」。
- 実績が見積の 80% 以上で黄、100% 超で朱。
- タスクを削除すると作業記録も消える。取り消し（Undo）で戻る。

## データ設計

マイグレーション `015_add_time_tracking.sql`

- `tasks.estimate_minutes INTEGER`（null = 見積なし）
- `time_entries`

| 列 | 型 | 説明 |
|---|---|---|
| id | TEXT | `te_` 始まり |
| task_id | TEXT | 対象タスク |
| work_date | TEXT | 作業日 YYYY-MM-DD |
| minutes | INTEGER | 作業時間（分、1 以上） |
| started_at / ended_at | TEXT | タイマー記録のときの開始・終了（手入力は null） |
| note | TEXT | メモ |
| created_at / updated_at | TEXT | |

state のキーは `timeEntries`。保存は `src/lib/repo/entities.js` の定義経由（差分保存）。

## 実装

- 純関数: `src/lib/timeTracking.js`（`parseDuration` / `rollupEffort` / `timerEntryDraft` / `effortReport` など、テスト `timeTracking.test.js`）
- reducer: `ADD_TIME_ENTRY` / `UPDATE_TIME_ENTRY` / `DELETE_TIME_ENTRY`、`UPDATE_TASK` で `estimate_minutes` を正規化
- タイマー: `src/lib/focusSession.js` の `onFocusEnded` → `useMiniBridge` が `addTimeEntry`
- UI: `src/components/TimeTrackingPanel.jsx`（`TimeTrackingPanel` / `EffortBadge` / `useEffort`）、`src/styles/timeTracking.css`

## 受け入れテスト

1. WBS 詳細の「工数」で見積に `2h` と入れると `2h` と表示され、行のバッジに `0m/2h` が出る。
2. `abc` と入れると欄が赤くなり保存されない。
3. 「計測」→ 数分後に停止 → 作業記録に「タイマー」の行が増え、実績が増える。
4. 子タスク 2 件に見積 1h・2h を入れると、親の見積は 3h と表示される。
5. 作業記録のあるタスクを削除 → 取り消し で記録も戻る。
6. ログ画面で当月の作業時間がプロジェクト別に出る。Excel 出力に「見積h」「実績h」列がある。

## 未確定事項

- 担当者ごとの工数・稼働の集計（担当者別負荷ビューと合わせて検討）
- 記録の編集 UI
