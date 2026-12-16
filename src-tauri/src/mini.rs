//! 常に最前面の「ミニ窓」。いま取り組んでいるタスク 1 件と経過時間などを出す小窓。
//!
//! ミニ窓は DB に触れない（状態は main ウィンドウの React store が持ち、イベントで送る）。
//! ここではウィンドウの生成・表示切替と、内容に合わせた高さ調整（`fit_mini_window`）だけを扱う。
//!
//! Windows ではウィンドウ生成を同期コマンドやイベントハンドラ内で行うとデッドロックするため、
//! コマンドは async にし、トレイメニューからは `spawn_toggle_mini` 経由で呼ぶ。

use tauri::{AppHandle, Manager, PhysicalPosition, PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder};

pub const MINI_LABEL: &str = "mini";
const MINI_WIDTH: f64 = 300.0;
/// 生成時の高さ。表示後にフロントが内容に合わせて `fit_mini_window` で調整する。
const MINI_HEIGHT: f64 = 150.0;
/// `fit_mini_window` で受け付ける高さ（論理ピクセル）。
const MINI_MIN_HEIGHT: f64 = 80.0;
const MINI_MAX_HEIGHT: f64 = 600.0;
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

/// 高さを変えたあとの上端 y（物理ピクセル）。
/// 作業領域の下半分に置いているときは下端を固定して上へ伸縮し（初期位置の右下で下に消えないように）、
/// どちらの場合も作業領域 [top, bottom] からはみ出さないようにする。
pub fn fitted_top(y: i32, old_h: i32, new_h: i32, top: i32, bottom: i32) -> i32 {
  let mid = top + (bottom - top) / 2;
  let mut next = if y + old_h / 2 > mid { y + old_h - new_h } else { y };
  if next + new_h > bottom {
    next = bottom - new_h;
  }
  next.max(top)
}

fn fit_height(win: &WebviewWindow, logical_height: f64) -> tauri::Result<()> {
  let scale = win.scale_factor()?;
  let inner = win.inner_size()?;
  let outer = win.outer_size()?;
  let pos = win.outer_position()?;
  let new_inner_h = (logical_height * scale).round() as i32;
  let delta = new_inner_h - inner.height as i32;
  if delta.abs() <= 1 {
    return Ok(());
  }
  let old_outer_h = outer.height as i32;
  let new_outer_h = old_outer_h + delta;
  let y = match win.current_monitor()? {
    Some(m) => {
      let area = m.work_area();
      let top = area.position.y;
      fitted_top(pos.y, old_outer_h, new_outer_h, top, top + area.size.height as i32)
    }
    None => pos.y,
  };
  let size = PhysicalSize::new(inner.width, new_inner_h.max(1) as u32);
  // 伸ばすときは先に動かし、縮めるときは先に縮める（途中で作業領域の下へはみ出さないように）
  if delta > 0 {
    if y != pos.y {
      win.set_position(PhysicalPosition::new(pos.x, y))?;
    }
    win.set_size(size)
  } else {
    win.set_size(size)?;
    if y != pos.y {
      win.set_position(PhysicalPosition::new(pos.x, y))?;
    }
    Ok(())
  }
}

/// ミニ窓の高さを内容に合わせる（幅は固定）。height は論理ピクセル。
#[tauri::command]
pub async fn fit_mini_window(app: AppHandle, height: f64) -> Result<(), String> {
  if !height.is_finite() {
    return Err("invalid height".into());
  }
  let Some(win) = app.get_webview_window(MINI_LABEL) else {
    return Ok(());
  };
  fit_height(&win, height.ceil().clamp(MINI_MIN_HEIGHT, MINI_MAX_HEIGHT)).map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
  use super::fitted_top;

  #[test]
  fn grows_down_when_in_upper_half() {
    // 作業領域 0..1000、上の方（y=100）にある 150 → 300
    assert_eq!(fitted_top(100, 150, 300, 0, 1000), 100);
  }

  #[test]
  fn keeps_bottom_when_in_lower_half() {
    // 右下（下端 984）に置いた 150 → 300 は下端を保って上へ
    assert_eq!(fitted_top(834, 150, 300, 0, 1000), 684);
    // 縮めるときも下端を保つ
    assert_eq!(fitted_top(684, 300, 150, 0, 1000), 834);
  }

  #[test]
  fn clamps_into_work_area() {
    // 上半分なので下へ伸ばすが、下端を越える分は上へ寄せる
    assert_eq!(fitted_top(450, 100, 600, 0, 1000), 400);
    // 作業領域より高いときは上端に合わせる
    assert_eq!(fitted_top(10, 100, 2000, 0, 1000), 0);
    // 作業領域の上端がずれている（上にタスクバー）場合
    assert_eq!(fitted_top(40, 150, 300, 40, 1000), 40);
  }
}
