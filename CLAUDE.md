# CLAUDE.md

このファイルは Claude Code（claude.ai/code）がこのリポジトリで作業する際のガイダンスを提供します。

## アーキテクチャ概要

これは**プロジェクト軸 × 日付軸を同時に見る**ための Tauri v2 デスクトップタスク管理アプリです。React フロントエンドと SQLite バックエンドで構成されています。

**技術スタック:**
- **フロントエンド**: React 18 + Vite + Tailwind CSS
- **デスクトップランタイム**: Tauri v2（Rust バックエンド）
- **データベース**: SQLite（`@tauri-apps/plugin-sql` + sqlx 経由）
- **状態管理**: React `useReducer` + Context（Redux なし）
- **AI 機能**: アプリから Gemini / Claude API を直接呼ぶ（`src/lib/ai/`、キーは設定画面で入力）
- **データマイグレーション**: `/src-tauri/migrations/` に格納

**主要な設計判断:**
- `StoreContext` で useReducer を使用して全状態管理（`/src/store/StoreContext.jsx` 約 1200 行）
- 2 つの UI レイアウト：デスクトップ（2 ペイン Dashboard + SlideOver）と モバイル（タブ切り替え）
- 3 つのメインビュー：**コンソール**（カレンダー軸）、**WBS**（ガント図 + タスク階層）、**かんばん**（作業の状態別）
- タスクは単日または複数日。プロジェクト + 日付で整理
- カスタムデザイン言語：和紙（背景）+ 墨（文字）+ 朱（完了の朱印）

## ディレクトリ構造

```
src/                          # React フロントエンド
├─ App.jsx                    # ルートコンポーネント、レスポンシブレイアウトロジック
├─ main.jsx                   # Vite エントリーポイント
├─ index.css                  # Tailwind + カスタムスタイル
├─ store/
│  └─ StoreContext.jsx        # useReducer による中央状態管理（最大ファイル、約 1200 行）
├─ screens/
│  ├─ Today.jsx               # 本日のタスク表示 + クイック追加
│  ├─ Calendar.jsx            # 月カレンダー（日ごとのタスク数表示）
│  ├─ Log.jsx                 # 月次統計 + 完了履歴
│  ├─ Inbox.jsx               # 日付未定タスク（scheduled_date なし）
│  ├─ Board.jsx               # かんばん（未着手 / 進行中 / レビュー / 完了）
│  └─ Wbs.jsx                 # ガント図 + 階層的タスクツリー（約 1900 行）
├─ components/                # 再利用可能な UI コンポーネント
│  ├─ TaskItem.jsx            # 単一タスク行（インライン編集、約 700 行）
│  ├─ AddTaskBar.jsx          # クイック追加 + AI 自然言語入力
│  ├─ SettingsModal.jsx       # 設定、バックアップ、カテゴリ/タグ管理（約 600 行）
│  ├─ ScheduleOverviewDialog.jsx  # WBS 時間軸オーバーレイ
│  ├─ TaskPicker.jsx          # 依存タスク選択用ツリーピッカー
│  └─ ui/                     # Radix UI ベースの低レベルコンポーネント
└─ lib/
   ├─ date.js                 # 複雑な日付ロジック（start_date/end_date 同期、約 400 行）
   ├─ db.js                   # Tauri SQL プラグインラッパー（接続管理のみ。読み書きは repo/ 経由）
   ├─ repo/                   # データアクセス層（Repository / ChangeSet / エンティティ定義）
   ├─ wbs.js                  # ガント図レンダリング + ツリートラバーサル（約 400 行）
   ├─ dependencies.js         # タスク依存グラフ チェック
   ├─ ganttDepPath.js         # 依存線の SVG パス描画
   ├─ ganttBarColor.js        # ガント図バーの色割り当て
   ├─ exportExcel.js          # ExcelJS 経由の Excel 出力
   ├─ holidays.js             # 日本の祝日データ
   ├─ ai/                     # AI 機能（index.js が入口、providers/ に Gemini・Claude）
   ├─ id.js                   # UID 生成（プレフィックス: "t_", "c_" など）
   ├─ tauri.js                # Tauri API ヘルパー
   └─ appConfig.js            # アプリレベルの定数

src-tauri/                    # Rust バックエンド
├─ src/
│  ├─ main.rs                 # Tauri セットアップ、プラグイン登録
│  └─ lib.rs                  # Tauri コマンドハンドラー
├─ migrations/                # SQL マイグレーション（001_init.sql → 015_add_time_tracking.sql）
├─ tauri.conf.json            # Tauri アプリ設定（version は package.json と同期）
└─ Cargo.toml                 # Rust 依存（version は tauri.conf.json と同期）

scripts/
└─ ai-smoke.js                # AI 解析のクイックテスト（.env のキーを使う）

docs/features/                # 追加機能の実装仕様書（機能単位）
├─ README.md                  # 仕様書一覧と追加ルール
├─ reminder_specification.md  # リマインダ機能
└─ time_tracking_specification.md  # 見積・実績工数

.cursor/
└─ rules/
   └─ release-bump.mdc        # Cursor ルール：patch バンプ + コミット + プッシュ + タグを自動化
```

## よく使う開発タスク

### 開発環境セットアップ

```bash
# 依存ライブラリのインストール
npm install

# Tauri アプリ開発（DB + デスクトップ機能のテスト推奨）
npm run tauri dev
# デスクトップアプリウィンドウが開きます。ホットリロード有効。Rust 変更時のみビルド。

# ブラウザのみ開発（localStorage バックエンド、Tauri API なし）
npm run dev
# http://localhost:5173 で起動。UI の素早い反復に最適。
```

### ビルド・リリース

```bash
# 本番ビルド
npm run build
npm run preview  # ビルド出力をローカルテスト

# リリース（Cursor ルールが自動処理）
# 「バンプ」または「リリース」と入力すれば Cursor が以下を実行：
# 1. package.json, Cargo.toml, tauri.conf.json で patch バージョンを上げる
# 2. コミット + プッシュ
# 3. git tag vX.Y.Z + プッシュ
# 4. GitHub Actions ワークフロー（release.yml）が Windows バイナリをビルド、
#    Release を公開、auto-updater 用 latest.json を更新

# 手動でやる場合：
#   npm run build
#   git add package.json Cargo.toml src-tauri/Cargo.toml src-tauri/tauri.conf.json src-tauri/Cargo.lock
#   git commit -m "feat: ... し vX.Y.Z にバンプ"
#   git tag vX.Y.Z
#   git push origin HEAD vX.Y.Z
```

### AI 機能のテスト

```bash
# ワンライナー（.env に AI_PROVIDER と GEMINI_API_KEY / ANTHROPIC_API_KEY が必要）
npm run ai:smoke "明日までにレポート提出"
```

## 状態管理とデータフロー

### 状態形（`StoreContext` 内）

```javascript
{
  tasks: [
    {
      id, title, status: 'TODO' | 'DONE',
      scheduled_date,          // 単日タスク用
      start_date, end_date,    // 複数日タスク用（WBS）
      completed_at,            // 完了時のタイムスタンプ
      category_id, tag_id,     // カテゴリ/タグへの参照
      today_pick_date, today_pick_order,  // 「今日の3つ」（選んだ日 + ①②③）。翌日は自動で外れる
      waiting_since, waiting_for, follow_up_date,  // 待ち状態（status は TODO のまま。waiting_since 非 null = 待ち）
      parent_id,               // WBS 階層（null = トップレベル）
      sort_order,              // 同一親内の表示順
      start_time, end_time,    // WBS 時間軸（HH:MM:SS）
      estimate_minutes,        // 見積工数（分）。null = 見積なし
      workflow_state,          // 'doing' | 'review' | null(=未着手)。完了は status で表す
      baseline_start, baseline_end,  // ベースライン（保存時点の計画期間）
      is_milestone,            // マイルストーン（ガントで ◆）
      task_no,                 // 通し番号（#12 / プロジェクトキー付きで WEB-12）。reducer 後に自動採番
      created_at, updated_at
    }
  ],
  categories: [{ id, name, sort_order, color, created_at, updated_at }],
  tags: [{ id, name, color, sort_order, created_at, updated_at }],
  projects: [],  // 予約済み、このバージョンではまだ未使用
  activities: [],  // アクティビティログエントリ
  checklistItems: [],  // チェックリスト子タスク
  dependencies: [],  // タスク依存グラフ
  timeEntries: [],  // 作業記録（実績工数）{ id, task_id, work_date, minutes, started_at, ended_at, note }
  taskLinks: [],  // タスクのリンク { id, task_id, url, title, sort_order }
  daysOff: []  // お休み（有給など。タスクではない）{ id, date, part: 'full'|'am'|'pm', name }
}
```

### Reducer アクション（`StoreContext` 内）

主なアクションタイプ: `ADD_TASK`, `UPDATE_TASK`, `DELETE_TASK`, `COMPLETE_TASK`, `ADD_CATEGORY`, `BULK_UPDATE` など。詳細は `StoreContext.jsx` を参照。

**注意:** 大型 reducer であり、変更時は状態更新と DB アップサート の両方をトリガーすることが多い。

### データベース・同期

- **Tauri ビルド**: SQLite データベースファイルは `tauri::api::path::AppLocalDataDir`（通常 `%APPDATA%/task-manager/`）に保存
- **ブラウザビルド**: localStorage にフォールバック（キー: `taskmanager.v1`）
- **同期**: `StoreContext` が変更前後の state の差分を ChangeSet にし、`src/lib/repo/`（Repository）が保存先に反映（現在は SQLite 実装のみ）
- **マイグレーション**: アプリ起動時に Tauri SQL プラグインで自動適用

## 重要なパターンと特異性

### 日付処理（src/lib/date.js）

複雑です。タスクは以下のいずれかを持つことができます：
- `scheduled_date`（コンソールビューの単日）
- `start_date` + `end_date`（WBS ビューの複数日）
- 両方を持つタスクもあり、同期ロジックが一貫性を保つ

重要な関数:
- `normalizeConsoleDateRange()` — コンソール開始/終了を WBS 日付と調整
- `syncedDateFields()` — パッチオブジェクトで両方の日付スキーム を同期
- `unifyTaskDates()` — フォーマット間を変換
- `syncDatePatch()` — 日付変更を依存タスクに適用

### WBS 階層・レンダリング（src/lib/wbs.js）

- タスクは `parent_id` 参照でツリーを形成
- レンダリングは深さ優先トラバーサルと兄弟順序追跡を使用
- `seedSortOrderFromStartDate()` — 子を start_date で自動順序付け
- ガント図バーは `start_date` から `end_date` にまたがる；依存線は SVG パスで描画
- 時間軸（start_time / end_time）はガント図上にオーバーレイ；「営業時間」フォーカスモード可能

### レスポンシブレイアウト（src/App.jsx）

- `useMediaQuery('(min-width: 1024px)')` で `<Dashboard />`（並列）と `<Tabbed />`（タブ）を切り替え
- デスクトップ: Today ペイン + Calendar ペイン + Inbox/Log/Settings を SlideOver として表示
- モバイル: タブベースナビゲーション（Today, Calendar, Log, Inbox）
- ビュー切り替え: コンソール（カレンダー）対 WBS（ガント）

### タスク完了・アンドゥ

- 完了マーク → `completed_at` タイムスタンプを設定、status → 'DONE'、UI はフェード
- 削除 → アンドゥキューに移動、トースト表示、約 5 秒後に自動戻す
- `UndoToast` コンポーネントが管理

### 日々の流れ（待ち・今日の3つ・段取り・Ctrl+K・ミニ窓）

- 判定ロジックは `src/lib/dailyFlow.js`（純関数・テストあり）。待ちは status を増やさず列で表すので、既存の `status ===` 判定は触らない
- アプリ全体の操作は `src/lib/appCommands.js` の `runAppCommand(name, payload)` で呼ぶ（`palette:open` / `morning:open` / `task:open` / `nav` / `focus:start` / `focus:stop` / `mini:toggle`）。受け手は `App.jsx` の Shell と `useMiniBridge`
- 朝の段取り画面: `MorningPlanDialog` + `src/lib/morningPlan.js`（その日初回起動で自動表示、設定で OFF 可）
- ミニ窓: Tauri の別ウィンドウ（label `mini`）。**状態の持ち主は main だけ**。mini は DB に触らず、イベント（`mini:*`）で main に操作を依頼する
  - payload・戻り先（割り込み）・今日の予定は `src/lib/miniState.js`（純関数・テストあり）。取り組みのメモ・戻り先・タイムボックスは `focusSession.js` が localStorage に持つ
  - 高さは内容に合わせて `fit_mini_window`（Rust）で伸縮する。`.mini` に `height: 100vh` を付けると縮まなくなる
  - 仕様: `docs/features/mini_window_specification.md`

### 見積・実績工数

- 純関数は `src/lib/timeTracking.js`（入力の解釈 `parseDuration`、親子集計 `rollupEffort`、月次 `effortReport`）。仕様: `docs/features/time_tracking_specification.md`
- 実績は `timeEntries`。取り組み（`focusSession.js`）が終わると `onFocusEnded` → `useMiniBridge` が作業記録を追加する
- UI は `TimeTrackingPanel.jsx`（WBS 詳細の「工数」、コンソール行の ≡ で開く欄）。行のバッジは `EffortBadge` + `useEffort`
- 昼休憩（12:00〜13:00・固定）は `src/lib/workHours.js` だけで定義する。取り組みの実績からの除外（`timerEntryDraft`）、作業計画書の予定時間、一日表示・WBS 時間軸の休憩帯がここを参照する。休憩帯は表示だけで、タスクの配置は妨げない

### 作業の状態・かんばん

- 状態は `workflowStateOf(task)`（`src/lib/workflow.js`）で読む。完了は従来どおり `status === 'DONE'`、`workflow_state` は未完了の細分なので既存の status 判定は変えない
- 変更は `actions.setWorkflowState(id, 'todo'|'doing'|'review'|'done')`。完了・戻しの付随項目（completed_at・待ち解除）は `workflowPatch` が作る
- かんばんは葉タスクのみ（`boardColumns`）。仕様: `docs/features/workflow_board_specification.md`

### ベースライン

- WBS「表示」メニューから保存・消去。保存は表示中の期間（親は子の集計）を `baseline_start/end` に写す（`collectBaselineEntries`）
- ずれは暦日（`baselineSlip`）。プロジェクトの保存日時は `projects.baseline_at`。仕様: `docs/features/baseline_specification.md`

### クリティカルパス・依存の重なり

- `src/lib/schedule.js`（営業日ベース）。`criticalPath` は余裕 0 以下をクリティカルとする。`planSuccessorShift` は重なった後続を期間を保って後ろへずらす案を作り、`actions.applyScheduleShift(plan)` で適用（Undo 付き）
- 単日タスクは `end_date` が null になる（`unifyTaskDates`）ので、日付の有無は `start_date || scheduled_date` で見る
- 仕様: `docs/features/critical_path_specification.md`

### タスク番号・リンク

- 番号は `ensureTaskNumbers`（`src/lib/taskKeys.js`）が `dispatchWithSync` の結果と起動時に振る。reducer 側で採番しない
- 表示は `taskKey(task, project)`。プロジェクトの `key` はマスタで設定
- 外部 URL は `openExternal(url)`（`src/lib/tauri.js`）→ Tauri コマンド `open_external_url`。`<a target=_blank>` は使わない
- 仕様: `docs/features/task_key_links_specification.md`

### 定期タスク

- ルールは `recurringRules`（`recurring_rules`）。生成したタスクは `tasks.recurrence` にルール id を持つ
- 純関数は `src/lib/recurringRules.js`。`GENERATE_RECURRING` が今日〜6 日後の曜日一致日を作り、`generated_until` を進める（消した回は作り直さない）
- 生成のきっかけは `StoreProvider` の useEffect（読み込み完了・日付変更・focus）。ルール変更時は未着手の今日以降分を取り下げて作り直す
- 種類 `kind`: 'task'（既定・タスクを作る）/ 'event'（予定。タスクを作らず `recurringEventsOn` で表示時に計算し、日表示とミニ窓にだけ出す）。予定をタスク行にしないので、既存の status 判定・件数・かんばんには手を入れない
- UI は設定 > 定期タスク（`RecurringRulesTab.jsx`）。仕様: `docs/features/recurring_tasks_specification.md`

### お休み（有給など）

- タスクではなく日付の印。`daysOff`（`days_off`）に 1 日 1 件、`part` は 'full' | 'am' | 'pm'、`name` が空なら「有給」。自分の休みだけ
- 純関数は `src/lib/daysOff.js`。登録は `actions.setDaysOff(dates, { part, name })`、外すのは `actions.removeDaysOff(dates)`。期間から土日祝を除くのは `dayOffDatesInRange`
- **表示専用**。営業日の計算（`schedule.js`・`decompose.js`・`dailyFlow.js`・`monthBusinessDayStats`）には入れていない
- UI はカレンダーの日付見出しの「休み」（`DayOffPopover.jsx`）、ガントの斜線は `GanttDayOffCols.jsx`（WBS 本体・俯瞰ダイアログで共用）。仕様: `docs/features/days_off_specification.md`

## 開発上の注意点

### 状態修正時

reducer で state を不変更新するだけでよい。保存は `dispatchWithSync` → `diffState(prev, next)` が差分（ChangeSet）を作り、`getRepository().applyChanges()` が自動で反映する。アクションごとの保存処理は書かない。

- 共有データの読み書きは必ず `src/lib/repo/`（Repository）経由。`getDb()` や SQL を画面・reducer から直接呼ばない（バックエンド差し替えのため）
- 新しい列・テーブルを追加するときは「マイグレーション」+「`src/lib/repo/entities.js`」+「`StoreContext` の normalize*（読み込み時の正規化）」を揃える
- テスト: `npm test`（`node --test`、`src/**/*.test.js`）
- 設計: `docs/features/data_access_layer_specification.md`

### カスタムスタイリング

- `@tailwindcss/vite` プラグイン経由の Tailwind（ゼロコンフィグ）
- `src/index.css` のカスタムテーマ（和紙/墨/朱パレット）
- 外部アイコンライブラリなし；`lucide-react` を使用（ツリーシェイク可）

### パフォーマンスの考慮

- `Wbs.jsx` 約 1900 行；大型ガント図をレンダリング；`useMemo` でツリートラバーサルをメモ化
- `StoreContext` は単一の大型 reducer；さらに成長する場合は分割を検討
- 月表示は同月内のタスク更新時に再レンダリングしない（メモ化）

### AI 機能

- AddTaskBar の **AI ボタン**でトリガー
- `src/lib/ai/index.js` の `parseNaturalLanguageTask()` → 設定中のプロバイダ（`providers/`）→ `normalize.js` で整形
- 自由形式テキストを構造化タスクフィールド（title、日付、priority、subtasks）に解析
- API キー・モデルは 設定 > AI で入力し localStorage に保存（`src/lib/ai/settings.js`）。DB・バックアップには入らない
- プロバイダ追加: `src/lib/ai/providers/` に `AiProvider`（`providers/index.js` の JSDoc 参照）を満たすファイルを作り、`PROVIDERS` に登録するだけ。設定画面の選択肢は自動で増える
- `providers/*.js` は React・localStorage に依存させない（`scripts/ai-smoke.js` から Node で呼ぶため）
- AI ラボ（`src/screens/AiLab.jsx`、Ctrl+K / 設定 > AI から開く）: 呼び出しごとの段階と変数を表示する学習用画面。記録は `src/lib/ai/trace.js`（メモリのみ・直近 20 件・キーは maskKey で伏せる）、HTTP は `providers/tracedFetch.js` で捕捉、項目の解説は `fieldDocs.js`。新しい段階を足したら `fieldDocs.js` にも説明を足す
- タスク分解（WBS 詳細 > 子タスク > 「AI で分解」）: `decomposeTask()` → `DecomposeDialog.jsx` で案を編集 → `addDecomposedChildren`。日付は `src/lib/decompose.js` の `layoutChildDates`（土日祝を除いて順に配置）
- タスクに質問（Ctrl+K「タスクに質問」/ パレットで「…を AI に質問」）: `askAboutTasks()` が JSON で「ツール呼び出し or 回答」を返させるループ（最大 5 回）。ツールは `src/lib/taskQuery.js`（MCP サーバー `mcp/tools.js` と共用。snapshot を引数に取り DB・React に依存しない）。アプリでは `snapshotFromState(state)` を渡す
- AI を使わない補助: 追加時の重複警告（`src/lib/similarTasks.js`、AddTaskBar）、毎月くり返しの完了タスクからテンプレート候補（`src/lib/recurringTasks.js`、TemplateManager）

### リリース・バージョンバンプ（「バンプ」の一言で完了）

「バンプ」「push バンプして」「リリース」など、リリース意図の短い指示が来たら、**確認せず**次を全部やる（このリポジトリでの標準リリース手順として、ユーザーから事前に許可されている）。

1. patch バージョンを 1 上げる（例: `0.1.31` → `0.1.32`）
2. 同期するファイル: `package.json`, `package-lock.json`（ルート version のみ）, `src-tauri/Cargo.toml`（`name = "app"` の version）, `src-tauri/Cargo.lock`（同上）, `src-tauri/tauri.conf.json`
3. 未コミットの機能変更も同じコミットに含める（`logs/` は含めない）
4. コミットメッセージは既存スタイルに合わせる: `feat|fix|chore: …し vX.Y.Z にバンプ`
5. `git push origin HEAD`
6. `git tag vX.Y.Z` → `git push origin vX.Y.Z`（これがデプロイ。`.github/workflows/release.yml` が Windows ビルド・GitHub Release・updater 用 `latest.json` を作成）
7. `gh run watch` でワークフロー完了を待つ必要はない

タグ push まで完了して初めてデプロイ完了。push だけ・タグなし、は未完了。

**文字化け防止（必須）:** Windows PowerShell の `Get-Content` / `Set-Content` で `tauri.conf.json` 等を書き換えると UTF-8 日本語が壊れ、`Couldn't locate or parse tauri config.` になる。version 更新は Node.js（`utf8`）かエディタの StrReplace/Write のみ。書き込み後は `JSON.parse` で検証し、`"title": "タスク管理"` が残っていることを確認してから commit / tag する。

検証コマンド例:

```bash
node -e "const j=require('./src-tauri/tauri.conf.json'); if(!j.version||!j.app?.windows?.[0]?.title) throw new Error('invalid'); console.log('ok', j.version, j.app.windows[0].title)"
```

（同じルールが `.cursor/rules/release-bump.mdc` にも Cursor 用として定義されている。両ツールで挙動を揃えるため、変更する場合は両方更新すること。）

## よくある編集ファイル

| タスク | 主なファイル |
|------|-----------|
| 新しいタスクフィールドを追加 | `StoreContext`（ADD_TASK アクション + 読み込み時の正規化）+ マイグレーション（`.sql`）+ `src/lib/repo/entities.js`（保存列）+ `TaskItem.jsx`（編集 UI）|
| 日付ロジックを変更 | `src/lib/date.js` + 関連 reducer |
| ガント図レンダリングを修正 | `Wbs.jsx` + `src/lib/wbs.js` |
| 新しいカテゴリ/タグを追加 | `SettingsModal.jsx`（UI）+ `StoreContext`（reducer） |
| レスポンシブブレークポイント変更 | `App.jsx` メディアクエリ + 影響を受ける画面レイアウト |
| 色をカスタマイズ | `src/index.css`（CSS 変数）+ `ganttBarColor.js`（タスク固有の場合） |

## 参考リンク・リファレンス

- **Tauri ドキュメント**: https://tauri.app/v2/
- **React Hooks**: useReducer + Context（外部状態管理ライブラリなし）
- **SQLite マイグレーション**: Tauri SQL プラグイン経由で起動時に自動適用
- **日本語タスク管理の哲学**: `SPEC.md`（仕様書）を参照、デザイン意図を確認
- **Cursor リリースルール**: `.cursor/rules/release-bump.mdc` 参照
