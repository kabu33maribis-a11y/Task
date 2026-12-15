use std::process::Command;

/// http(s) の URL を既定のブラウザで開く。シェルは経由せず、URL は 1 つの引数として渡す。
#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
  let u = url.trim();
  let lower = u.to_ascii_lowercase();
  if !(lower.starts_with("https://") || lower.starts_with("http://")) {
    return Err("http(s) の URL だけ開けます".into());
  }
  if u.chars().any(|c| c.is_control() || c.is_whitespace() || c == '"') {
    return Err("URL に使えない文字が含まれています".into());
  }

  #[cfg(target_os = "windows")]
  let res = {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    Command::new("rundll32")
      .args(["url.dll,FileProtocolHandler", u])
      .creation_flags(CREATE_NO_WINDOW)
      .spawn()
  };
  #[cfg(target_os = "macos")]
  let res = Command::new("open").arg(u).spawn();
  #[cfg(all(unix, not(target_os = "macos")))]
  let res = Command::new("xdg-open").arg(u).spawn();

  res.map(|_| ()).map_err(|e| e.to_string())
}
