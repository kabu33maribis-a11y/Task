//! 常に最前面の「ミニ窓」。いま取り組んでいるタスク 1 件と経過時間だけを出す小窓。
//!
//! ミニ窓は DB に触れない（状態は main ウィンドウの React store が持ち、イベントで送る）。
//! ここではウィンドウの生成・表示切替だけを扱う。
//!
//! Windows ではウィンドウ生成を同期コマンドやイベントハンドラ内で行うとデッドロックするため、
//! コマンドは async にし、トレイメニューからは `spawn_toggle_mini` 経由で呼ぶ。

use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const MINI_LABEL: &str = "mini";
const MINI_WIDTH: f64 = 300.0;
const MINI_HEIGHT: f64 = 150.0;
/// 初回表示時の画面右下からの余白（論理ピクセル）。
const MINI_MARGIN: f64 = 16.0;

/// 初回の位置: プライマリモニタの作業領域（タスクバーを除く）の右下。
/// 2 回目以降は window-state プラグインが前回位置を復元する（生成時に同期で上書き）。
fn default_position(app: &AppHandle) -> Option<(f64, f64)> {
  let monitor = app.primary_monitor().ok().flatten()?;
  let scale = monitor.scale_factor();
  let area = monitor.work_area();
  let right = (area.position.x as f64 + area.size.width as f64) / scale;
  let bottom = (area.position.y as f64 + area.size.height as f64) / scale;
  Some((
    (right - MINI_WIDTH - MINI_MARGIN).max(0.0),
    (bottom - MINI_HEIGHT - MINI_MARGIN).max(0.0),
  ))
}

fn create_mini(app: &AppHandle) -> tauri::Result<WebviewWindow> {
  // `index.html#mini` は dev（http://localhost:5173/index.html#mini）でも
  // build（http://tauri.localhost/index.html#mini）でも同じ index.html を開き、
  // フロント（src/main.jsx）が location.hash でミニ窓ルートを判定する。
  let mut builder = WebviewWindowBuilder::new(app, MINI_LABEL, WebviewUrl::App("index.html#mini".into()))
    .title("ミニ窓")
    .inner_size(MINI_WIDTH, MINI_HEIGHT)
    .resizable(false)
    .maximizable(false)
    .minimizable(false)
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .transparent(false)
    // 本体で「ミニ窓で開始」したときにフォーカスを奪わない（初回 show が SW_SHOWNOACTIVATE になる）。
    .focused(false)
    // 生成直後に window-state が前回位置を復元するので、ちらつかないよう復元後に表示する。
    .visible(false);
  if let Some((x, y)) = default_position(app) {
    builder = builder.position(x, y);
  }
  let win = builder.build()?;
  win.show()?;
  Ok(win)
}

/// 開いていなければ開く。隠れていれば表示する。開いていれば何もしない。
pub fn ensure_mini(app: &AppHandle) -> tauri::Result<()> {
  if let Some(win) = app.get_webview_window(MINI_LABEL) {
    if !win.is_visible().unwrap_or(true) {
      win.show()?;
    }
    return Ok(());
  }
  create_mini(app).map(|_| ())
}

/// 表示中なら閉じ、なければ開く。
pub fn toggle_mini(app: &AppHandle) -> tauri::Result<()> {
  if let Some(win) = app.get_webview_window(MINI_LABEL) {
    if win.is_visible().unwrap_or(true) {
      return win.close();
    }
    win.show()?;
    return win.set_focus();
  }
  create_mini(app).map(|_| ())
}

/// イベントハンドラ（トレイメニュー等、メインスレッド）から安全に切り替える。
pub fn spawn_toggle_mini(app: &AppHandle) {
  let app = app.clone();
  tauri::async_runtime::spawn(async move {
    if let Err(e) = toggle_mini(&app) {
      log::warn!("toggle mini window failed: {e}");
    }
  });
}

#[tauri::command]
pub async fn toggle_mini_window(app: AppHandle) -> Result<(), String> {
  toggle_mini(&app).map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn open_mini_window(app: AppHandle) -> Result<(), String> {
  ensure_mini(&app).map_err(|e| e.to_string())
}
