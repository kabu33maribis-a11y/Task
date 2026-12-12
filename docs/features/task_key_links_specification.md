# タスク番号とリンク 仕様書

## 目的

タスクの id（`t_xxx`）は人が口頭・コミット・PR で指し示しにくい。読みやすい番号（`#42` / `WEB-42`）を付け、
タスクから PR・Issue・仕様書へのリンクをたどれるようにする。

## 対象範囲

### 初期リリースの対象

- タスク番号: 全タスク通しの連番。プロジェクトにキー（マスタで設定、例 `WEB`）があれば `WEB-42`、なければ `#42`
- 表示: WBS 詳細の見出し（クリックで「番号 タイトル」をコピー）、かんばんのカード
- 検索: Ctrl+K で `#42` / `WEB-42` / `web42` と打つとそのタスクだけを出す。番号の一部でも部分一致で引っかかる
- リンク: WBS 詳細の「リンク」、コンソール行の ≡ で開く欄。URL を貼って Enter（「タイトル URL」の形ならタイトル付き）
  - GitHub の PR / Issue / コミットは「repo PR #12」のように表示
  - クリックで既定のブラウザを開く（Tauri コマンド `open_external_url`。http(s) のみ・シェル非経由）
- AI の「タスクに質問」/ MCP の get_task に番号とリンクを表示

### 対象外

- GitHub API での PR 状態の取り込み・マージで自動完了（認証・ネットワーク設定が要るため次段階）
- プロジェクトごとの連番（移動で番号が変わるのを避け、通し番号にした）

## ユーザー仕様

- 番号は作成時に「いまの最大 + 1」。一度付いた番号は変わらない（プロジェクトを移ってもキーだけ変わる）。
- 既存データは初回起動時に作成日時の古い順に番号を振って保存する。
- プロジェクトキーは英字で始まる英大文字・数字 8 文字まで。空にすると `#番号` に戻る。
- 共有 DB（OneDrive など）を 2 台で同時に使うと、同じ番号ができる可能性がある（その場合も動作に支障はない）。
- タスクを削除するとリンクも消える。取り消し（Undo）で戻る。

## データ設計

マイグレーション `019_add_task_keys_and_links.sql`

- `tasks.task_no INTEGER`、`projects.key TEXT`
- `task_links(id, task_id, url, title, sort_order, created_at)` — state のキーは `taskLinks`

## 実装

- 純関数: `src/lib/taskKeys.js`（`taskKey` / `ensureTaskNumbers` / `parseTaskKey` / `normalizeUrl` / `describeLink`、テスト `taskKeys.test.js`）
- 番号付け: `StoreContext` の `withTaskNumbers`（`dispatchWithSync` の reducer 結果に適用）と `loadState`
- reducer: `ADD_TASK_LINK` / `DELETE_TASK_LINK`、`UPDATE_PROJECT` で `key` を正規化
- 画面: `TaskKeyChip.jsx`、`TaskLinksPanel.jsx`、`src/styles/taskKeys.css`、マスタのキー入力（`MasterModal.jsx`）
- Rust: `src-tauri/src/external.rs`（`open_external_url`）、権限 `src-tauri/permissions/allow-external.toml`

## 受け入れテスト

1. 既存の DB で起動すると、全タスクに番号が付く。新しく追加したタスクは最大 + 1。
2. マスタでプロジェクトに `WEB` と入れると、WBS 詳細の見出しが `WEB-12` になる。クリックで「WEB-12 タイトル」がコピーされる。
3. Ctrl+K で `web-12` と打つとそのタスクだけが出る。
4. WBS 詳細のリンクに `https://github.com/o/r/pull/3` を貼ると「r PR #3」と出て、クリックでブラウザが開く。`abc` は赤枠でエラー。

## 未確定事項

- GitHub 連携（PR 状態の表示・マージで完了）
- コミットメッセージの `WEB-12` からタスクへの自動リンク
