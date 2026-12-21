use serde_json::Value;
use sqlx::sqlite::{SqliteConnectOptions, SqlitePoolOptions};
use sqlx::{Column, Pool, Row, Sqlite, ValueRef};
use std::collections::HashMap;
use std::path::PathBuf;
use tauri::{AppHandle, Manager, State};
use tokio::sync::Mutex;

const MIGRATION_001: &str = include_str!("../migrations/001_init.sql");
const MIGRATION_002: &str = include_str!("../migrations/002_add_console_end_date.sql");
const MIGRATION_003: &str = include_str!("../migrations/003_add_category_color.sql");
const MIGRATION_004: &str = include_str!("../migrations/004_add_project_hidden.sql");
const MIGRATION_005: &str = include_str!("../migrations/005_add_checklist_items.sql");
const MIGRATION_006: &str = include_str!("../migrations/006_add_task_dependencies.sql");
const MIGRATION_007: &str = include_str!("../migrations/007_add_tags.sql");
const MIGRATION_008: &str = include_str!("../migrations/008_add_task_times.sql");
const MIGRATION_009: &str = include_str!("../migrations/009_add_members.sql");
const MIGRATION_010: &str = include_str!("../migrations/010_add_task_reminders.sql");
const MIGRATION_011: &str = include_str!("../migrations/011_add_app_notifications.sql");
const MIGRATION_012: &str = include_str!("../migrations/012_add_start_reminders.sql");
const MIGRATION_013: &str = include_str!("../migrations/013_add_task_templates.sql");
const MIGRATION_014: &str = include_str!("../migrations/014_add_waiting_and_today_pick.sql");
const MIGRATION_015: &str = include_str!("../migrations/015_add_time_tracking.sql");
const MIGRATION_016: &str = include_str!("../migrations/016_add_workflow_state.sql");
const MIGRATION_017: &str = include_str!("../migrations/017_add_baseline.sql");
const MIGRATION_018: &str = include_str!("../migrations/018_add_milestone.sql");
const MIGRATION_019: &str = include_str!("../migrations/019_add_task_keys_and_links.sql");
const MIGRATION_020: &str = include_str!("../migrations/020_add_recurring_rules.sql");
const MIGRATION_021: &str = include_str!("../migrations/021_add_recurring_rule_kind.sql");
const MIGRATION_022: &str = include_str!("../migrations/022_add_days_off.sql");

pub struct AppDb(Mutex<Option<Pool<Sqlite>>>);

impl AppDb {
    pub fn new() -> Self {
        Self(Mutex::new(None))
    }

    pub async fn pool(&self) -> Option<Pool<Sqlite>> {
        self.0.lock().await.clone()
    }
}

fn is_sqlite_file_path(path: &std::path::Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| matches!(e.to_ascii_lowercase().as_str(), "db" | "sqlite" | "sqlite3"))
        .unwrap_or(false)
}

/// カスタムパスを DB ファイルパスに正規化する。
/// 旧設定はフォルダを保存していたため、ディレクトリや拡張子なしは `tasks.db` を付与する。
fn normalize_custom_db_path(path: PathBuf) -> PathBuf {
    if path.is_dir() {
        return path.join("tasks.db");
    }
    if is_sqlite_file_path(&path) || path.is_file() {
        return path;
    }
    path.join("tasks.db")
}

fn default_db_path(app: &AppHandle) -> Result<PathBuf, String> {
    let config = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(config.join("tasks.db"))
}

fn resolve_db_path(app: &AppHandle, custom_path: Option<String>) -> Result<PathBuf, String> {
    let db_path = match custom_path {
        Some(path) if !path.trim().is_empty() => normalize_custom_db_path(PathBuf::from(path)),
        _ => default_db_path(app)?,
    };
    if let Some(parent) = db_path.parent() {
        std::fs::create_dir_all(parent)
            .map_err(|e| format!("failed to create db dir {}: {e}", parent.display()))?;
    }
    Ok(db_path)
}

async fn run_sql_script(pool: &Pool<Sqlite>, script: &str) -> Result<(), String> {
    for stmt in script.split(';') {
        let s = stmt.trim();
        if !s.is_empty() {
            sqlx::query(s)
                .execute(pool)
                .await
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

async fn column_exists(pool: &Pool<Sqlite>, table: &str, column: &str) -> Result<bool, String> {
    // pragma_table_info はテーブル名のバインドが使えないため、許可リストのみ受け付ける
    if table != "tasks"
        && table != "categories"
        && table != "projects"
        && table != "activities"
        && table != "checklist_items"
        && table != "tags"
        && table != "recurring_rules"
    {
        return Err(format!("invalid table: {table}"));
    }
    let sql = format!("SELECT count(*) FROM pragma_table_info('{table}') WHERE name = ?");
    let count: (i64,) = sqlx::query_as(&sql)
        .bind(column)
        .fetch_one(pool)
        .await
        .map_err(|e| e.to_string())?;
    Ok(count.0 > 0)
}

async fn table_exists(pool: &Pool<Sqlite>, table: &str) -> Result<bool, String> {
    let count: (i64,) = sqlx::query_as(
        "SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name = ?",
    )
    .bind(table)
    .fetch_one(pool)
    .await
    .map_err(|e| e.to_string())?;
    Ok(count.0 > 0)
}

async fn run_migrations(pool: &Pool<Sqlite>) -> Result<(), String> {
    run_sql_script(pool, MIGRATION_001).await?;

    if !column_exists(pool, "tasks", "console_end_date").await? {
        run_sql_script(pool, MIGRATION_002).await?;
    }

    if !column_exists(pool, "categories", "color").await? {
        run_sql_script(pool, MIGRATION_003).await?;
    }

    if !column_exists(pool, "projects", "hidden").await? {
        run_sql_script(pool, MIGRATION_004).await?;
    }

    if !table_exists(pool, "checklist_items").await? {
        run_sql_script(pool, MIGRATION_005).await?;
    }

    if !table_exists(pool, "task_dependencies").await? {
        run_sql_script(pool, MIGRATION_006).await?;
    }

    if !table_exists(pool, "tags").await? {
        run_sql_script(pool, MIGRATION_007).await?;
    }

    if !column_exists(pool, "tasks", "tag_id").await? {
        sqlx::query("ALTER TABLE tasks ADD COLUMN tag_id TEXT")
            .execute(pool)
            .await
            .map_err(|e| e.to_string())?;
    }

    if !column_exists(pool, "tasks", "start_time").await? {
        run_sql_script(pool, MIGRATION_008).await?;
    }

    if !table_exists(pool, "members").await? {
        run_sql_script(pool, MIGRATION_009).await?;
    }

    if !column_exists(pool, "tasks", "due_at").await? {
        run_sql_script(pool, MIGRATION_010).await?;
    }

    if !table_exists(pool, "app_notifications").await? {
        run_sql_script(pool, MIGRATION_011).await?;
    }

    if !column_exists(pool, "tasks", "start_reminder_sent_at").await? {
        run_sql_script(pool, MIGRATION_012).await?;
    }

    if !table_exists(pool, "task_templates").await? {
        run_sql_script(pool, MIGRATION_013).await?;
    }

    if !column_exists(pool, "tasks", "waiting_since").await? {
        run_sql_script(pool, MIGRATION_014).await?;
    }

    if !column_exists(pool, "tasks", "estimate_minutes").await? {
        run_sql_script(pool, MIGRATION_015).await?;
    }

    if !column_exists(pool, "tasks", "workflow_state").await? {
        run_sql_script(pool, MIGRATION_016).await?;
    }

    if !column_exists(pool, "tasks", "baseline_start").await? {
        run_sql_script(pool, MIGRATION_017).await?;
    }

    if !column_exists(pool, "tasks", "is_milestone").await? {
        run_sql_script(pool, MIGRATION_018).await?;
    }

    if !column_exists(pool, "tasks", "task_no").await? {
        run_sql_script(pool, MIGRATION_019).await?;
    }

    if !table_exists(pool, "recurring_rules").await? {
        run_sql_script(pool, MIGRATION_020).await?;
    }

    if !column_exists(pool, "recurring_rules", "kind").await? {
        run_sql_script(pool, MIGRATION_021).await?;
    }

    if !table_exists(pool, "days_off").await? {
        run_sql_script(pool, MIGRATION_022).await?;
    }

    Ok(())
}

fn read_custom_db_path(app: &AppHandle) -> Option<String> {
    use tauri_plugin_store::StoreExt;
    let store = app.store("config.json").ok()?;
    let val = store.get("dbPath")?;
    val.as_str()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DbSetupStatus {
    pub needed: bool,
    pub default_path: String,
}

/// First launch: no saved path and the default file has not been created yet.
#[tauri::command]
pub fn app_db_setup_status(app: AppHandle) -> Result<DbSetupStatus, String> {
    let default_path = default_db_path(&app)?;
    let needed = read_custom_db_path(&app).is_none() && !default_path.is_file();
    Ok(DbSetupStatus {
        needed,
        default_path: default_path.to_string_lossy().to_string(),
    })
}

/// Open the app DB if it is not already connected (used by reminder polling).
/// Does not create the default file before the first-run setup chooses a location.
pub async fn ensure_connected(app: &AppHandle) -> Result<String, String> {
    let db = app.state::<AppDb>();
    if db.pool().await.is_some() {
        return Ok(String::new());
    }
    let custom = read_custom_db_path(app);
    if custom.is_none() && !default_db_path(app)?.is_file() {
        return Ok(String::new());
    }
    open_pool(app, &db, custom).await
}

async fn open_pool(
    app: &AppHandle,
    db: &AppDb,
    custom_path: Option<String>,
) -> Result<String, String> {
    let db_path = resolve_db_path(app, custom_path)?;
    let options = SqliteConnectOptions::new()
        .filename(&db_path)
        .create_if_missing(true);

    let pool = SqlitePoolOptions::new()
        .max_connections(5)
        .connect_with(options)
        .await
        .map_err(|e| format!("failed to open {}: {e}", db_path.display()))?;

    run_migrations(&pool).await?;

    let path_str = db_path.to_string_lossy().to_string();
    *db.0.lock().await = Some(pool);
    Ok(path_str)
}

fn bind_value<'q>(
    query: sqlx::query::Query<'q, Sqlite, sqlx::sqlite::SqliteArguments<'q>>,
    value: Value,
) -> sqlx::query::Query<'q, Sqlite, sqlx::sqlite::SqliteArguments<'q>> {
    if value.is_null() {
        query.bind(None::<String>)
    } else if let Some(s) = value.as_str() {
        query.bind(s.to_owned())
    } else if let Some(n) = value.as_number() {
        if let Some(i) = n.as_i64() {
            query.bind(i)
        } else {
            query.bind(n.as_f64().unwrap_or_default())
        }
    } else {
        query.bind(value)
    }
}

#[tauri::command]
pub async fn app_db_connect(
    app: AppHandle,
    db: State<'_, AppDb>,
    custom_path: Option<String>,
    custom_dir: Option<String>,
) -> Result<String, String> {
    open_pool(&app, &*db, custom_path.or(custom_dir)).await
}

#[tauri::command]
pub async fn app_db_close(db: State<'_, AppDb>) -> Result<(), String> {
    if let Some(pool) = db.0.lock().await.take() {
        pool.close().await;
    }
    Ok(())
}

#[tauri::command]
pub async fn app_db_execute(
    db: State<'_, AppDb>,
    query: String,
    values: Vec<Value>,
) -> Result<(u64, i64), String> {
    let guard = db.0.lock().await;
    let pool = guard.as_ref().ok_or("Database not connected")?;

    let mut q = sqlx::query(&query);
    for value in values {
        q = bind_value(q, value);
    }
    let result = q.execute(pool).await.map_err(|e| e.to_string())?;
    Ok((result.rows_affected(), result.last_insert_rowid()))
}

#[tauri::command]
pub async fn app_db_select(
    db: State<'_, AppDb>,
    query: String,
    values: Vec<Value>,
) -> Result<Vec<HashMap<String, Value>>, String> {
    let guard = db.0.lock().await;
    let pool = guard.as_ref().ok_or("Database not connected")?;

    let mut q = sqlx::query(&query);
    for value in values {
        q = bind_value(q, value);
    }
    let rows = q.fetch_all(pool).await.map_err(|e| e.to_string())?;

    let mut results = Vec::new();
    for row in rows {
        let mut map = HashMap::new();
        for (i, column) in row.columns().iter().enumerate() {
            let value: Value = match row.try_get_raw(i) {
                Ok(raw) => {
                    if raw.is_null() {
                        Value::Null
                    } else if let Ok(v) = row.try_get::<String, _>(i) {
                        Value::String(v)
                    } else if let Ok(v) = row.try_get::<i64, _>(i) {
                        Value::Number(v.into())
                    } else if let Ok(v) = row.try_get::<f64, _>(i) {
                        serde_json::Number::from_f64(v)
                            .map(Value::Number)
                            .unwrap_or(Value::Null)
                    } else {
                        Value::Null
                    }
                }
                Err(_) => Value::Null,
            };
            map.insert(column.name().to_string(), value);
        }
        results.push(map);
    }

    Ok(results)
}
