# データアクセス層（Repository）仕様

## 目的

チーム共有ツール化（100人月規模のプロジェクト運用）に向けて、保存先（DB / サーバー）を後から選べるようにする。
画面・reducer から保存先の実装を切り離し、バックエンドを差し替えるときは Repository の実装を 1 つ追加するだけで済む状態にする。

## 対象範囲

### 初期リリース（ステップ1：本仕様）

- `src/lib/repo/` にデータアクセス層を新設
- `StoreContext` の読み込み（`loadState`）と保存（`doSyncToDb`）を Repository 経由に変更
- アクションごとの手書き保存処理（約 450 行）を、state 差分による汎用保存に置き換え
- 挙動は変えない（SQLite のまま、テーブル構造も変更なし）

### 対象外（後続ステップ）

- テーブル構造の共有対応（`version` / `created_by` / `updated_by` / `deleted_at`）→ ステップ2
- 項目単位の差分保存と衝突検知 → ステップ2
- 個人データ（コンソール日程・リマインダ・今日の3つ）の分離 → ステップ3
- サーバー実装、認証、他者の変更の受信 → DB 決定後

## 設計

### 構成

| ファイル | 役割 |
|---|---|
| `src/lib/repo/entities.js` | 永続化するエンティティの定義（state キー ↔ テーブル ↔ 列 ↔ 行変換 `toRow`）。バックエンド共通 |
| `src/lib/repo/changeset.js` | 変更前後の state から ChangeSet を作る純粋関数（`diffState` など） |
| `src/lib/repo/sqliteRepository.js` | Repository の SQLite 実装 |
| `src/lib/repo/index.js` | 入口。`getRepository()` と Repository インターフェース定義 |
| `src/lib/repo/repo.test.js` | テスト（`npm test`） |

### Repository インターフェース

```js
{
  kind: 'sqlite',
  loadAll(): Promise<Record<entityKey, row[]>>,   // 生の行。正規化は StoreContext 側
  applyChanges(cs: ChangeSet): Promise<void>,     // reset → deletes → upserts の順に適用
}
```

### ChangeSet

```js
{
  reset: boolean,                          // true: 全消去してから upserts（IMPORT / RESET）
  upserts: { [entityKey]: item[] },        // 追加・更新
  deletes: { [entityKey]: id[] },          // 削除
}
```

### 保存の流れ

1. `dispatchWithSync(action)` が reducer を 1 回実行し、`prevState` / `nextState` を得る
2. `diffState(prev, next)` がエンティティごとに比較する
   - 配列の参照が同じなら比較しない
   - 要素の参照が同じなら変更なし
   - 参照が違っても `toRow` の結果が同じなら書き込まない（無駄な書き込みと、将来の衝突を避ける）
   - `prev` にあって `next` にない id は削除
3. `getRepository().applyChanges(cs)` が保存先に反映する（従来どおり `syncChain` で直列化）

reducer は削除時に関連データ（メモ・チェックリスト・依存・担当）も state から除いているため、state の差分だけで従来の連鎖削除と同じ結果になる。

### 対象エンティティ

tasks / categories / projects / activities / checklistItems（checklist_items）/ dependencies（task_dependencies）/ tags / members / projectMembers（project_members）/ taskAssignees（task_assignees）/ taskTemplates（task_templates）

`app_notifications` は端末ローカルの通知履歴なので対象外（`notificationInbox.js` が直接読む）。

## 実装手順（ステップ1・完了）

1. `entities.js` に旧 `dbUpsert*` の列と型変換を移す
2. `changeset.js` / `sqliteRepository.js` / `index.js` を作る
3. `StoreContext` の `loadState` を `repo.loadAll()` + `upsertChangeSet` に変更
4. `doSyncToDb` を `diffState` / `replaceAllChangeSet` + `applyChanges` に置き換え、`dbUpsert*` を削除
5. テストを追加（`npm test`）

## 受け入れテスト

- `npm test` が通る
- `npm run build` が通る
- 実アプリで次の操作が再起動後も保持されている
  - タスクの追加・編集・完了・削除、削除の取り消し
  - WBS の並び替え・親変更・貼り付け
  - チェックリスト・メモ・依存・担当者・タグ・カテゴリ・プロジェクト・テンプレートの追加・変更・削除
  - バックアップの読み込み（IMPORT）と初期化（RESET）

## バックエンド差し替え時の注意（未確定事項）

- **トランザクション**: 現在の Rust 側 `app_db_execute` はコネクションプールに 1 文ずつ投げるため、ChangeSet をまとめてトランザクションにできていない。サーバー実装では ChangeSet を 1 リクエスト・1 トランザクションで送る
- **行全体の上書き**: `INSERT OR REPLACE` は行全体を上書きするため、複数人の同時編集で他人の変更を消す。ステップ2で `version` による楽観ロックと項目単位の更新にする
- **Rust 側の直接書き込み**: `src-tauri/src/reminder.rs` が `tasks.reminder_sent_at` / `start_reminder_sent_at` を直接更新している。ステップ3で個人データとして分離する
- **MCP サーバー**: `mcp/db.js` が SQLite を直接読んでいる。サーバー化したら API 経由に切り替える
- **物理削除**: 削除が他の端末に伝わらない。ステップ2で `deleted_at`（論理削除）にする
- **他者の変更の受信**: 現在は起動時の `loadAll()` のみ。Repository に `subscribeChanges` 相当を追加する（定期取得 or リアルタイム）
