# 追加機能 仕様書

このフォルダは、既存アプリへの追加機能を実装するための仕様書を置く場所です。

プロダクト全体の仕様（ルートの `SPEC.md`、`docs/AI再現用_要件仕様書.md` など）とは別に、機能単位の実装仕様をここに置きます。実装時は対象の仕様書を正として進めます。

## 仕様書一覧

| 機能 | ファイル | ステータス |
|---|---|---|
| リマインダ | [reminder_specification.md](./reminder_specification.md) | 実装済み |
| データアクセス層（Repository） | [data_access_layer_specification.md](./data_access_layer_specification.md) | ステップ1 実装済み |
| 見積工数・実績工数 | [time_tracking_specification.md](./time_tracking_specification.md) | 実装済み |
| 作業の状態とかんばん | [workflow_board_specification.md](./workflow_board_specification.md) | 実装済み |
| ベースラインと遅れ | [baseline_specification.md](./baseline_specification.md) | 実装済み |
| クリティカルパス・マイルストーン・後続の調整 | [critical_path_specification.md](./critical_path_specification.md) | 実装済み |
| タスク番号とリンク | [task_key_links_specification.md](./task_key_links_specification.md) | 実装済み |
| 定期タスク（曜日・時間） | [recurring_tasks_specification.md](./recurring_tasks_specification.md) | 実装済み |
| ミニ窓の拡張（進み具合・予定・割り込み・タイムボックス） | [mini_window_specification.md](./mini_window_specification.md) | 実装済み |
| お休み（有給など。タスクではない日付の印） | [days_off_specification.md](./days_off_specification.md) | 実装済み |

## 新規仕様書の追加

1. このフォルダに `{機能名}_specification.md` を追加する。
2. 上表に行を追加する。
3. 少なくとも次を含める。
   - 目的
   - 対象範囲（初期リリースの対象 / 対象外）
   - ユーザー仕様
   - データ設計
   - 実装手順
   - 受け入れテスト
   - 未確定事項
