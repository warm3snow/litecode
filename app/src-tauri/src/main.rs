#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use flate2::read::GzDecoder;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{self, File};
use std::io::{BufRead, BufReader, Read};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WindowEvent};

const UPDATE_ENDPOINT_DEFAULT: &str =
    "https://api.github.com/repos/warm3snow/litecode/releases/latest";
const UPDATE_LATEST_URL: &str = "https://github.com/warm3snow/litecode/releases/latest";
const UPDATE_TAG_URL_PREFIX: &str = "https://github.com/warm3snow/litecode/releases/tag/";
const UPDATE_EXPANDED_ASSETS_URL_PREFIX: &str =
    "https://github.com/warm3snow/litecode/releases/expanded_assets/";
const UPDATE_ASSET_PATH_PREFIX: &str = "/warm3snow/litecode/releases/download/";
const UPDATE_CACHE_TTL: Duration = Duration::from_secs(10 * 60);
const UPDATE_PROGRESS_EVENT: &str = "app-update-progress";

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct DaemonInfo {
    url: String,
    ws_url: String,
    port: u16,
    token: String,
    version: String,
    data_dir: String,
}

#[derive(Default)]
struct DaemonState {
    info: Mutex<Option<DaemonInfo>>,
    child: Mutex<Option<Child>>,
}

fn random_token() -> String {
    let mut bytes = [0u8; 24];
    rand::thread_rng().fill_bytes(&mut bytes);
    bytes.iter().map(|b| format!("{:02x}", b)).collect()
}

fn dev_daemon_command() -> Command {
    let repo = PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..");
    let mut cmd = Command::new("bun");
    cmd.arg("run").arg("daemon/src/main.ts").current_dir(repo);
    cmd
}

fn extract_daemon(app: &AppHandle, packed: &Path, daemon_name: &str) -> Result<PathBuf, String> {
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("无法定位缓存目录: {e}"))?;
    fs::create_dir_all(&cache_dir).map_err(|e| format!("无法创建缓存目录: {e}"))?;
    let target = cache_dir.join(format!("{}-{}", env!("CARGO_PKG_VERSION"), daemon_name));
    if target.exists() {
        let fresh = match (
            fs::metadata(packed).and_then(|meta| meta.modified()),
            fs::metadata(&target).and_then(|meta| meta.modified()),
        ) {
            (Ok(packed_time), Ok(target_time)) => packed_time <= target_time,
            _ => false,
        };
        if fresh {
            return Ok(target);
        }
        let _ = fs::remove_file(&target);
    }

    let temp = cache_dir.join(format!(
        "{}-{}-{}.tmp",
        env!("CARGO_PKG_VERSION"),
        daemon_name,
        std::process::id()
    ));
    let source = File::open(packed).map_err(|e| format!("无法读取 daemon 资源: {e}"))?;
    let mut decoder = GzDecoder::new(BufReader::new(source));
    let mut out = File::create(&temp).map_err(|e| format!("无法创建 daemon: {e}"))?;
    std::io::copy(&mut decoder, &mut out).map_err(|e| format!("无法解压 daemon: {e}"))?;
    drop(out);

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&temp, fs::Permissions::from_mode(0o755))
            .map_err(|e| format!("无法设置 daemon 权限: {e}"))?;
    }

    if let Err(err) = fs::rename(&temp, &target) {
        let _ = fs::remove_file(&temp);
        if !target.exists() {
            return Err(format!("无法安装 daemon: {err}"));
        }
    }
    Ok(target)
}

fn spawn_daemon(app: &AppHandle, token: &str) -> Result<Child, String> {
    let resource_dir = app.path().resource_dir().ok();
    let daemon_name = if cfg!(windows) {
        "litecode-daemon.exe"
    } else {
        "litecode-daemon"
    };
    let packed_name = format!("{daemon_name}.gz");
    let packed = resource_dir
        .as_ref()
        .map(|dir| dir.join("bin").join(&packed_name))
        .filter(|path| path.exists());
    let packaged = match packed {
        Some(path) => Some(extract_daemon(app, &path, daemon_name)?),
        None => None,
    };

    let override_bin = std::env::var("LITECODE_DAEMON_BIN")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .map(PathBuf::from);

    let mut cmd = if let Some(bin) = override_bin {
        Command::new(bin)
    } else if cfg!(debug_assertions) {
        // In development always run the TypeScript source so daemon changes apply immediately.
        dev_daemon_command()
    } else if let Some(bin) = packaged {
        Command::new(bin)
    } else {
        dev_daemon_command()
    };

    cmd.env("LITECODE_TOKEN", token)
        .env("LITECODE_PORT", "0")
        .env("LITECODE_PARENT_PID", std::process::id().to_string())
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit());

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("无法启动本地 daemon: {e}"))?;

    if let Some(stdout) = child.stdout.take() {
        let handle = app.clone();
        std::thread::spawn(move || {
            let reader = BufReader::new(stdout);
            for line in reader.lines().map_while(Result::ok) {
                if let Some(rest) = line.strip_prefix("LITECODE_READY=") {
                    match serde_json::from_str::<DaemonInfo>(rest.trim()) {
                        Ok(info) => {
                            if let Ok(mut guard) = handle.state::<DaemonState>().info.lock() {
                                *guard = Some(info.clone());
                            }
                            let _ = handle.emit("daemon-ready", info);
                        }
                        Err(err) => eprintln!("[litecode] invalid daemon ready line: {err}"),
                    }
                }
            }
            let _ = handle.emit("daemon-exit", ());
        });
    }

    Ok(child)
}

#[tauri::command]
fn daemon_info(state: State<'_, DaemonState>) -> Option<DaemonInfo> {
    state.info.lock().ok().and_then(|guard| guard.clone())
}

#[tauri::command]
fn open_url(url: String) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://")) {
        return Err(format!("Unsupported URL: {url}"));
    }
    let spawned = if cfg!(target_os = "macos") {
        Command::new("open").arg(&url).spawn()
    } else if cfg!(target_os = "windows") {
        Command::new("cmd").args(["/C", "start", "", &url]).spawn()
    } else {
        Command::new("xdg-open").arg(&url).spawn()
    };
    spawned
        .map(|_| ())
        .map_err(|e| format!("Unable to open URL: {e}"))
}

#[tauri::command]
fn run_in_terminal(command: String) -> Result<(), String> {
    let command = command.trim();
    if command.is_empty()
        || command.contains('\n')
        || command.contains('\r')
        || command.contains('\0')
    {
        return Err("Invalid login command".to_string());
    }
    if cfg!(target_os = "macos") {
        let escaped = command.replace('\\', "\\\\").replace('"', "\\\"");
        let script = format!("tell application \"Terminal\" to do script \"{}\"", escaped);
        let spawned = Command::new("osascript")
            .args([
                "-e",
                &script,
                "-e",
                "tell application \"Terminal\" to activate",
            ])
            .spawn();
        return spawned
            .map(|_| ())
            .map_err(|e| format!("Unable to open Terminal: {e}"));
    }
    if cfg!(target_os = "windows") {
        let spawned = Command::new("cmd")
            .args(["/C", "start", "", "cmd", "/K", command])
            .spawn();
        return spawned
            .map(|_| ())
            .map_err(|e| format!("Unable to open terminal: {e}"));
    }
    let shell_line = format!("{}; echo; echo 'Press Enter to close...'; read _", command);
    for terminal in ["x-terminal-emulator", "gnome-terminal", "konsole", "xterm"] {
        let args: Vec<&str> = if terminal == "gnome-terminal" {
            vec!["--", "sh", "-c", &shell_line]
        } else {
            vec!["-e", "sh", "-c", &shell_line]
        };
        if Command::new(terminal).args(args).spawn().is_ok() {
            return Ok(());
        }
    }
    Err("Unable to find a terminal emulator".to_string())
}

#[tauri::command]
fn open_path(path: String) -> Result<(), String> {
    let target = PathBuf::from(&path);
    if !target.exists() {
        return Err(format!("路径不存在: {path}"));
    }
    let spawned = if cfg!(target_os = "macos") {
        Command::new("open").arg(&target).spawn()
    } else if cfg!(target_os = "windows") {
        Command::new("explorer").arg(&target).spawn()
    } else {
        Command::new("xdg-open").arg(&target).spawn()
    };
    spawned
        .map(|_| ())
        .map_err(|e| format!("无法打开路径: {e}"))
}

fn show_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

fn toggle_main_window(app: &AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let visible = win.is_visible().unwrap_or(false);
        let minimized = win.is_minimized().unwrap_or(false);
        if visible && !minimized {
            let _ = win.hide();
        } else {
            show_main_window(app);
        }
    }
}

fn stop_daemon(app: &AppHandle) {
    if let Ok(mut guard) = app.state::<DaemonState>().child.lock() {
        if let Some(mut child) = guard.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
    }
}

/* ---------------- app updates ---------------- */

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateCheck {
    current_version: String,
    latest_version: String,
    has_update: bool,
    release_url: String,
    download_url: Option<String>,
    download_size: Option<u64>,
    download_sha256: Option<String>,
    asset_name: Option<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
struct UpdateProgress {
    stage: String,
    version: String,
    downloaded: u64,
    total: u64,
    percent: u8,
}

fn curl_program() -> &'static str {
    if cfg!(windows) {
        "curl.exe"
    } else {
        "curl"
    }
}

fn curl_get_text(url: &str, max_time_secs: u64) -> Result<String, String> {
    let output = Command::new(curl_program())
        .args([
            "-fsSL",
            "--max-time",
            &max_time_secs.to_string(),
            "-H",
            "User-Agent: Litecode",
        ])
        .arg(url)
        .output()
        .map_err(|e| format!("Unable to check for updates: {e}"))?;
    if !output.status.success() {
        let stderr = String::from_utf8_lossy(&output.stderr);
        let detail = stderr.trim();
        return Err(if detail.is_empty() {
            format!("Update check failed (curl exited with {})", output.status)
        } else {
            format!("Update check failed: {detail}")
        });
    }
    String::from_utf8(output.stdout).map_err(|e| format!("Invalid update response: {e}"))
}

struct CurlResponse {
    status: u16,
    headers: Vec<(String, String)>,
    body: String,
}

impl CurlResponse {
    fn header(&self, name: &str) -> Option<&str> {
        self.headers
            .iter()
            .find(|(key, _)| key.eq_ignore_ascii_case(name))
            .map(|(_, value)| value.as_str())
    }
}

fn parse_curl_headers(raw: &str, body: String) -> Result<CurlResponse, String> {
    let normalized = raw.replace("\r\n", "\n");
    let head = normalized
        .split("\n\n")
        .map(str::trim)
        .filter(|block| !block.is_empty())
        .last()
        .ok_or_else(|| "Invalid update response".to_string())?;
    let mut lines = head.lines();
    let status = lines
        .next()
        .and_then(|line| line.split_whitespace().nth(1))
        .and_then(|value| value.parse::<u16>().ok())
        .ok_or_else(|| "Invalid update response".to_string())?;
    let headers = lines
        .filter_map(|line| line.split_once(':'))
        .map(|(key, value)| (key.trim().to_string(), value.trim().to_string()))
        .collect();
    Ok(CurlResponse {
        status,
        headers,
        body,
    })
}

fn curl_get_response(url: &str, max_time_secs: u64) -> Result<CurlResponse, String> {
    let body_path = std::env::temp_dir().join(format!(
        "litecode-update-{}-{}.tmp",
        std::process::id(),
        random_token()
    ));
    let output = Command::new(curl_program())
        .args([
            "-sS",
            "--max-time",
            &max_time_secs.to_string(),
            "-H",
            "Accept: application/vnd.github+json",
            "-H",
            "User-Agent: Litecode",
            "-D",
            "-",
            "-o",
        ])
        .arg(&body_path)
        .arg(url)
        .output()
        .map_err(|e| format!("Unable to check for updates: {e}"))?;
    let result = (|| -> Result<CurlResponse, String> {
        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr);
            let detail = stderr.trim();
            return Err(if detail.is_empty() {
                format!("Update check failed (curl exited with {})", output.status)
            } else {
                format!("Update check failed: {detail}")
            });
        }
        let headers = String::from_utf8_lossy(&output.stdout);
        let body =
            fs::read_to_string(&body_path).map_err(|e| format!("Invalid update response: {e}"))?;
        parse_curl_headers(&headers, body)
    })();
    let _ = fs::remove_file(&body_path);
    result
}

fn now_unix_secs() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|duration| duration.as_secs())
        .unwrap_or(0)
}

fn version_parts(version: &str) -> Vec<u64> {
    version
        .trim()
        .trim_start_matches('v')
        .split('.')
        .map(|part| {
            let digits: String = part.chars().take_while(|ch| ch.is_ascii_digit()).collect();
            digits.parse::<u64>().unwrap_or(0)
        })
        .collect()
}

fn version_is_newer(latest: &str, current: &str) -> bool {
    let mut latest_parts = version_parts(latest);
    let mut current_parts = version_parts(current);
    let len = latest_parts.len().max(current_parts.len());
    latest_parts.resize(len, 0);
    current_parts.resize(len, 0);
    latest_parts > current_parts
}

fn platform_asset_suffixes() -> Vec<&'static str> {
    if cfg!(target_os = "macos") {
        if cfg!(target_arch = "aarch64") {
            vec!["-macos-arm64.app.zip", "-macos-arm64.dmg"]
        } else {
            vec!["-macos-x64.app.zip", "-macos-x64.dmg"]
        }
    } else if cfg!(target_os = "windows") {
        if cfg!(target_arch = "aarch64") {
            vec!["-windows-arm64-setup.exe"]
        } else {
            vec!["-windows-x64-setup.exe"]
        }
    } else if cfg!(target_arch = "aarch64") {
        vec!["-linux-arm64.AppImage", "-linux-arm64.deb"]
    } else {
        vec!["-linux-x64.AppImage", "-linux-x64.deb"]
    }
}

#[derive(Clone, Debug)]
struct ReleaseAsset {
    name: String,
    url: String,
    size: Option<u64>,
    sha256: Option<String>,
}

struct CachedUpdateCheck {
    key: String,
    fetched_at: Instant,
    check: UpdateCheck,
}

static UPDATE_CACHE: Mutex<Option<CachedUpdateCheck>> = Mutex::new(None);

fn cached_update_check(key: &str) -> Option<UpdateCheck> {
    let guard = UPDATE_CACHE.lock().ok()?;
    let cached = guard.as_ref()?;
    if cached.key == key && cached.fetched_at.elapsed() < UPDATE_CACHE_TTL {
        Some(cached.check.clone())
    } else {
        None
    }
}

fn cache_update_check(key: &str, check: &UpdateCheck) {
    if let Ok(mut guard) = UPDATE_CACHE.lock() {
        *guard = Some(CachedUpdateCheck {
            key: key.to_string(),
            fetched_at: Instant::now(),
            check: check.clone(),
        });
    }
}

fn normalize_version(tag: &str) -> String {
    tag.trim().trim_start_matches('v').to_string()
}

fn parse_tag_from_release_url(url: &str) -> Option<String> {
    let marker = "/releases/tag/";
    let start = url.find(marker)? + marker.len();
    let tag = url[start..].split(['?', '#', '/']).next()?.trim();
    if tag.is_empty() {
        None
    } else {
        Some(tag.to_string())
    }
}

fn fetch_latest_tag_via_redirect() -> Result<String, String> {
    let null_output = if cfg!(windows) { "NUL" } else { "/dev/null" };
    let output = Command::new(curl_program())
        .args([
            "-sS",
            "-I",
            "-L",
            "--max-time",
            "15",
            "-H",
            "User-Agent: Litecode",
            "-o",
            null_output,
            "-w",
            "%{url_effective}",
            UPDATE_LATEST_URL,
        ])
        .output()
        .map_err(|e| format!("Unable to check for updates: {e}"))?;
    if !output.status.success() {
        return Err(format!(
            "Update check failed (curl exited with {})",
            output.status
        ));
    }
    let effective = String::from_utf8_lossy(&output.stdout);
    parse_tag_from_release_url(effective.trim())
        .ok_or_else(|| "Unable to resolve the latest release tag".to_string())
}

fn extract_attr_value<'a>(html: &'a str, attr: &str) -> Option<&'a str> {
    let needle = format!("{attr}=\"");
    let start = html.find(&needle)? + needle.len();
    let rest = &html[start..];
    let end = rest.find('"')?;
    Some(&rest[..end])
}

fn parse_sha256(chunk: &str) -> Option<String> {
    let mut search = chunk;
    while let Some(index) = search.find("sha256:") {
        let rest = &search[index + "sha256:".len()..];
        let hex: String = rest
            .chars()
            .take_while(|ch| ch.is_ascii_hexdigit())
            .take(64)
            .collect();
        if hex.len() == 64 {
            return Some(hex.to_ascii_lowercase());
        }
        search = rest;
    }
    None
}

fn parse_asset_size(chunk: &str) -> Option<u64> {
    for (unit, multiplier) in [
        (" GB", 1024u64 * 1024 * 1024),
        (" MB", 1024 * 1024),
        (" KB", 1024),
        (" Bytes", 1),
    ] {
        let needle = format!("{unit}</span>");
        let Some(index) = chunk.find(&needle) else {
            continue;
        };
        let number: String = chunk[..index]
            .chars()
            .rev()
            .take_while(|ch| ch.is_ascii_digit() || *ch == '.')
            .collect::<String>()
            .chars()
            .rev()
            .collect();
        if let Ok(value) = number.parse::<f64>() {
            return Some((value * multiplier as f64).round() as u64);
        }
    }
    None
}

fn parse_release_page_assets(html: &str) -> Vec<ReleaseAsset> {
    let mut assets = Vec::new();
    for chunk in html.split("<li ").skip(1) {
        let Some(href) = extract_attr_value(chunk, "href") else {
            continue;
        };
        let path = href.split(['?', '#']).next().unwrap_or(href);
        let relative = path.strip_prefix(UPDATE_ASSET_PATH_PREFIX).or_else(|| {
            path.strip_prefix("https://github.com")
                .and_then(|rest| rest.strip_prefix(UPDATE_ASSET_PATH_PREFIX))
        });
        let Some(relative) = relative else {
            continue;
        };
        let Some(name) = relative.rsplit('/').next().filter(|name| !name.is_empty()) else {
            continue;
        };
        let url = if path.starts_with("https://") {
            path.to_string()
        } else {
            format!("https://github.com{path}")
        };
        assets.push(ReleaseAsset {
            name: name.to_string(),
            url,
            size: parse_asset_size(chunk),
            sha256: parse_sha256(chunk),
        });
    }
    assets
}

fn pick_platform_asset(
    assets: &[ReleaseAsset],
) -> (Option<String>, Option<u64>, Option<String>, Option<String>) {
    for suffix in platform_asset_suffixes() {
        for asset in assets {
            if asset.name.ends_with(suffix) && !asset.url.is_empty() {
                return (
                    Some(asset.url.clone()),
                    asset.size,
                    asset.sha256.clone(),
                    Some(asset.name.clone()),
                );
            }
        }
    }
    (None, None, None, None)
}

fn release_from_json(body: &str) -> Result<UpdateCheck, String> {
    let release: serde_json::Value =
        serde_json::from_str(body).map_err(|e| format!("Invalid update response: {e}"))?;
    let tag = release
        .get("tag_name")
        .and_then(|value| value.as_str())
        .ok_or_else(|| "Update response is missing a release tag".to_string())?;
    let latest_version = normalize_version(tag);
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let has_update = version_is_newer(&latest_version, &current_version);
    let release_url = release
        .get("html_url")
        .and_then(|value| value.as_str())
        .unwrap_or("https://github.com/warm3snow/litecode/releases/latest")
        .to_string();
    let assets: Vec<ReleaseAsset> = release
        .get("assets")
        .and_then(|value| value.as_array())
        .map(|items| {
            items
                .iter()
                .filter_map(|asset| {
                    let name = asset.get("name").and_then(|value| value.as_str())?;
                    let url = asset
                        .get("browser_download_url")
                        .and_then(|value| value.as_str())?;
                    if url.is_empty() {
                        return None;
                    }
                    let size = asset.get("size").and_then(|value| value.as_u64());
                    let sha256 = asset
                        .get("digest")
                        .and_then(|value| value.as_str())
                        .and_then(|value| value.strip_prefix("sha256:"))
                        .map(|value| value.trim().to_ascii_lowercase())
                        .filter(|value| !value.is_empty());
                    Some(ReleaseAsset {
                        name: name.to_string(),
                        url: url.to_string(),
                        size,
                        sha256,
                    })
                })
                .collect()
        })
        .unwrap_or_default();
    let (download_url, download_size, download_sha256, asset_name) = pick_platform_asset(&assets);

    Ok(UpdateCheck {
        current_version,
        latest_version,
        has_update,
        release_url,
        download_url,
        download_size,
        download_sha256,
        asset_name,
    })
}

fn api_rate_limit_retry_at(response: &CurlResponse) -> Option<u64> {
    if response.status != 403 && response.status != 429 {
        return None;
    }
    let body_lower = response.body.to_ascii_lowercase();
    let remaining = response.header("x-ratelimit-remaining").map(str::trim);
    let rate_limited = response.status == 429
        || remaining == Some("0")
        || body_lower.contains("rate limit")
        || response.header("retry-after").is_some();
    if !rate_limited {
        return None;
    }
    let now = now_unix_secs();
    if let Some(reset) = response
        .header("x-ratelimit-reset")
        .and_then(|value| value.trim().parse::<u64>().ok())
    {
        return Some(reset.max(now + 1));
    }
    if let Some(retry_after) = response
        .header("retry-after")
        .and_then(|value| value.trim().parse::<u64>().ok())
    {
        return Some(now + retry_after.max(1));
    }
    Some(now + 60)
}

fn fetch_release_from_api(endpoint: &str) -> Result<UpdateCheck, String> {
    if endpoint.starts_with("file://") {
        let body = curl_get_text(endpoint, 20)?;
        return release_from_json(&body);
    }
    let response = curl_get_response(endpoint, 20)?;
    if let Some(retry_at) = api_rate_limit_retry_at(&response) {
        return Err(format!("RATE_LIMIT:{retry_at}"));
    }
    if !(200..300).contains(&response.status) {
        let detail: String = response.body.trim().chars().take(200).collect();
        return Err(if detail.is_empty() {
            format!("Update check failed (HTTP {})", response.status)
        } else {
            format!("Update check failed (HTTP {}): {detail}", response.status)
        });
    }
    release_from_json(&response.body)
}

fn check_for_update_default() -> Result<UpdateCheck, String> {
    let current_version = env!("CARGO_PKG_VERSION").to_string();
    let tag = match fetch_latest_tag_via_redirect() {
        Ok(tag) => tag,
        Err(_) => return fetch_release_from_api(UPDATE_ENDPOINT_DEFAULT),
    };
    let latest_version = normalize_version(&tag);
    let has_update = version_is_newer(&latest_version, &current_version);
    let release_url = format!("{UPDATE_TAG_URL_PREFIX}{tag}");
    if !has_update {
        return Ok(UpdateCheck {
            current_version,
            latest_version,
            has_update,
            release_url,
            download_url: None,
            download_size: None,
            download_sha256: None,
            asset_name: None,
        });
    }
    let assets_url = format!("{UPDATE_EXPANDED_ASSETS_URL_PREFIX}{tag}");
    if let Ok(html) = curl_get_text(&assets_url, 20) {
        let assets = parse_release_page_assets(&html);
        if !assets.is_empty() {
            let (download_url, download_size, download_sha256, asset_name) =
                pick_platform_asset(&assets);
            if download_url.is_none() || download_sha256.is_some() {
                return Ok(UpdateCheck {
                    current_version,
                    latest_version,
                    has_update,
                    release_url,
                    download_url,
                    download_size,
                    download_sha256,
                    asset_name,
                });
            }
        }
    }
    fetch_release_from_api(UPDATE_ENDPOINT_DEFAULT)
}

fn check_for_update_blocking() -> Result<UpdateCheck, String> {
    let override_endpoint = if cfg!(debug_assertions) {
        std::env::var("LITECODE_UPDATE_ENDPOINT")
            .ok()
            .map(|value| value.trim().to_string())
            .filter(|value| !value.is_empty())
    } else {
        None
    };
    let cache_key = override_endpoint
        .clone()
        .unwrap_or_else(|| UPDATE_LATEST_URL.to_string());
    if let Some(check) = cached_update_check(&cache_key) {
        return Ok(check);
    }
    let check = match override_endpoint.as_deref() {
        Some(endpoint) => fetch_release_from_api(endpoint)?,
        None => check_for_update_default()?,
    };
    cache_update_check(&cache_key, &check);
    Ok(check)
}

#[tauri::command]
async fn check_app_update() -> Result<UpdateCheck, String> {
    match tauri::async_runtime::spawn_blocking(check_for_update_blocking).await {
        Ok(result) => result,
        Err(err) => Err(format!("Update check failed: {err}")),
    }
}

fn emit_update_progress(app: &AppHandle, stage: &str, version: &str, downloaded: u64, total: u64) {
    let percent = downloaded
        .min(total)
        .saturating_mul(100)
        .checked_div(total)
        .unwrap_or(0)
        .min(100) as u8;
    let _ = app.emit(
        UPDATE_PROGRESS_EVENT,
        UpdateProgress {
            stage: stage.to_string(),
            version: version.to_string(),
            downloaded,
            total,
            percent,
        },
    );
}

fn update_file_name(url: &str, version: &str) -> String {
    let raw = url
        .split(['?', '#'])
        .next()
        .unwrap_or(url)
        .rsplit('/')
        .next()
        .unwrap_or("");
    let sanitized: String = raw
        .chars()
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || matches!(ch, '.' | '-' | '_') {
                ch
            } else {
                '_'
            }
        })
        .collect();
    let base = if sanitized.is_empty() {
        "litecode-update".to_string()
    } else {
        sanitized
    };
    format!("{version}-{base}")
}

fn sha256_file(path: &Path) -> Result<String, String> {
    let mut file = File::open(path).map_err(|e| format!("Unable to read update package: {e}"))?;
    let mut hasher = Sha256::new();
    let mut buffer = [0u8; 64 * 1024];
    loop {
        let read = file
            .read(&mut buffer)
            .map_err(|e| format!("Unable to read update package: {e}"))?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    Ok(hasher
        .finalize()
        .iter()
        .map(|byte| format!("{byte:02x}"))
        .collect())
}

fn download_update(
    app: &AppHandle,
    url: &str,
    size: u64,
    version: &str,
) -> Result<PathBuf, String> {
    let cache_dir = app
        .path()
        .app_cache_dir()
        .map_err(|e| format!("Unable to locate cache directory: {e}"))?
        .join("updates");
    fs::create_dir_all(&cache_dir).map_err(|e| format!("Unable to create update cache: {e}"))?;
    let target = cache_dir.join(update_file_name(url, version));
    let _ = fs::remove_file(&target);

    emit_update_progress(app, "downloading", version, 0, size);

    let mut child = Command::new(curl_program())
        .args([
            "-fL",
            "--silent",
            "--show-error",
            "--retry",
            "3",
            "--connect-timeout",
            "30",
            "-o",
        ])
        .arg(&target)
        .arg(url)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Unable to start update download: {e}"))?;

    let mut last_percent = 0u8;
    let mut last_emitted = Instant::now();
    loop {
        match child.try_wait() {
            Ok(Some(status)) => {
                if !status.success() {
                    let mut detail = String::new();
                    if let Some(mut stderr) = child.stderr.take() {
                        let _ = stderr.read_to_string(&mut detail);
                    }
                    let _ = fs::remove_file(&target);
                    let message = detail.trim();
                    return Err(if message.is_empty() {
                        format!("Update download failed ({status})")
                    } else {
                        format!("Update download failed: {message}")
                    });
                }
                break;
            }
            Ok(None) => {
                let downloaded = fs::metadata(&target).map(|meta| meta.len()).unwrap_or(0);
                let total = if size > 0 { size.max(downloaded) } else { 0 };
                let percent = downloaded
                    .min(total)
                    .saturating_mul(100)
                    .checked_div(total)
                    .unwrap_or(0)
                    .min(100) as u8;
                if percent != last_percent || last_emitted.elapsed() >= Duration::from_millis(500) {
                    emit_update_progress(app, "downloading", version, downloaded, total);
                    last_percent = percent;
                    last_emitted = Instant::now();
                }
                std::thread::sleep(Duration::from_millis(120));
            }
            Err(err) => {
                let _ = child.kill();
                let _ = child.wait();
                let _ = fs::remove_file(&target);
                return Err(format!("Update download failed: {err}"));
            }
        }
    }

    let downloaded = fs::metadata(&target).map(|meta| meta.len()).unwrap_or(0);
    if downloaded == 0 {
        let _ = fs::remove_file(&target);
        return Err("The downloaded update package is empty".to_string());
    }
    let total = if size > 0 {
        size.max(downloaded)
    } else {
        downloaded
    };
    emit_update_progress(app, "downloading", version, downloaded, total);
    Ok(target)
}

#[cfg(target_os = "macos")]
fn find_app_bundle(dir: &Path) -> Result<PathBuf, String> {
    let entries =
        fs::read_dir(dir).map_err(|e| format!("Unable to inspect update package: {e}"))?;
    for entry in entries.flatten() {
        let path = entry.path();
        if path.is_dir() && path.extension().and_then(|ext| ext.to_str()) == Some("app") {
            return Ok(path);
        }
    }
    Err("The update package does not contain Litecode.app".to_string())
}

#[cfg(target_os = "macos")]
fn current_app_bundle() -> Result<PathBuf, String> {
    let exe = std::env::current_exe().map_err(|e| format!("Unable to locate Litecode.app: {e}"))?;
    exe.ancestors()
        .find(|path| path.extension().and_then(|ext| ext.to_str()) == Some("app"))
        .map(Path::to_path_buf)
        .ok_or_else(|| "Auto-update is only available in the packaged Litecode.app".to_string())
}

#[cfg(target_os = "macos")]
fn install_update_file(package: &Path) -> Result<(), String> {
    let ext = package
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ext != "dmg" && ext != "zip" {
        return Err(format!("Unsupported update package: {}", package.display()));
    }
    let app_path = current_app_bundle()?;
    let parent = app_path
        .parent()
        .ok_or_else(|| "Unable to resolve the app install directory".to_string())?;
    let app_name = app_path
        .file_name()
        .ok_or_else(|| "Unable to resolve the app bundle name".to_string())?
        .to_os_string();

    let temp_root = std::env::temp_dir().join(format!("litecode-update-{}", std::process::id()));
    let _ = fs::remove_dir_all(&temp_root);
    fs::create_dir_all(&temp_root)
        .map_err(|e| format!("Unable to prepare update workspace: {e}"))?;

    let mut mount_point: Option<PathBuf> = None;
    let install_result = (|| -> Result<(), String> {
        let source_dir = if ext == "zip" {
            let extracted = temp_root.join("extracted");
            fs::create_dir_all(&extracted)
                .map_err(|e| format!("Unable to prepare update workspace: {e}"))?;
            let output = Command::new("ditto")
                .args(["-x", "-k"])
                .arg(package)
                .arg(&extracted)
                .output()
                .map_err(|e| format!("Unable to unpack update package: {e}"))?;
            if !output.status.success() {
                return Err("Unable to unpack update package".to_string());
            }
            extracted
        } else {
            let mount = temp_root.join("mnt");
            fs::create_dir_all(&mount)
                .map_err(|e| format!("Unable to prepare update mount: {e}"))?;
            let output = Command::new("hdiutil")
                .args([
                    "attach",
                    "-nobrowse",
                    "-readonly",
                    "-noautoopen",
                    "-mountpoint",
                ])
                .arg(&mount)
                .arg(package)
                .output()
                .map_err(|e| format!("Unable to mount update package: {e}"))?;
            if !output.status.success() {
                let detail = String::from_utf8_lossy(&output.stderr);
                return Err(format!("Unable to mount update package: {}", detail.trim()));
            }
            mount_point = Some(mount.clone());
            mount
        };

        let new_app = find_app_bundle(&source_dir)?;
        let staging = parent.join(format!(".{}.update-new", app_name.to_string_lossy()));
        let backup = parent.join(format!(".{}.update-old", app_name.to_string_lossy()));
        let _ = fs::remove_dir_all(&staging);
        let _ = fs::remove_dir_all(&backup);
        let output = Command::new("ditto")
            .arg(&new_app)
            .arg(&staging)
            .output()
            .map_err(|e| format!("Unable to stage the new version: {e}"))?;
        if !output.status.success() {
            let _ = fs::remove_dir_all(&staging);
            return Err("Unable to copy the new version into the Applications folder".to_string());
        }
        fs::rename(&app_path, &backup).map_err(|e| {
            let _ = fs::remove_dir_all(&staging);
            format!("Unable to replace the current app (check permissions): {e}")
        })?;
        if let Err(err) = fs::rename(&staging, &app_path) {
            let _ = fs::rename(&backup, &app_path);
            let _ = fs::remove_dir_all(&staging);
            return Err(format!("Unable to activate the new version: {err}"));
        }
        let _ = fs::remove_dir_all(&backup);
        Ok(())
    })();

    if let Some(mount) = mount_point {
        let _ = Command::new("hdiutil")
            .args(["detach", "-quiet"])
            .arg(&mount)
            .output();
    }
    let _ = fs::remove_dir_all(&temp_root);
    install_result
}

#[cfg(target_os = "macos")]
fn schedule_relaunch() -> Result<(), String> {
    let app_path = current_app_bundle()?;
    let escaped = app_path.to_string_lossy().replace('\'', "'\\''");
    let script = format!("sleep 1; /usr/bin/open -n '{}'", escaped);
    Command::new("/bin/sh")
        .arg("-c")
        .arg(script)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Unable to restart Litecode: {e}"))?;
    Ok(())
}

#[cfg(target_os = "windows")]
fn install_update_file(package: &Path) -> Result<(), String> {
    if package.extension().and_then(|value| value.to_str()) != Some("exe") {
        return Err(format!("Unsupported update package: {}", package.display()));
    }
    let exe = std::env::current_exe().map_err(|e| format!("Unable to locate Litecode.exe: {e}"))?;
    let package_path = package.to_string_lossy().replace('%', "%%");
    let exe_path = exe.to_string_lossy().replace('%', "%%");
    let script = format!(
        "timeout /t 2 /nobreak >nul & \"{}\" /S & timeout /t 2 /nobreak >nul & start \"\" \"{}\"",
        package_path, exe_path
    );
    Command::new("cmd")
        .args(["/C", &script])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Unable to launch the update installer: {e}"))?;
    Ok(())
}

#[cfg(target_os = "windows")]
fn schedule_relaunch() -> Result<(), String> {
    Ok(())
}

#[cfg(target_os = "linux")]
fn install_update_file(package: &Path) -> Result<(), String> {
    let ext = package
        .extension()
        .and_then(|value| value.to_str())
        .unwrap_or("")
        .to_ascii_lowercase();
    if ext != "appimage" {
        return Err(format!(
            "Update downloaded to {}. Install it with your system package manager.",
            package.display()
        ));
    }
    let target = std::env::var("APPIMAGE")
        .ok()
        .map(PathBuf::from)
        .filter(|path| path.exists())
        .or_else(|| std::env::current_exe().ok())
        .ok_or_else(|| "Unable to locate the running AppImage".to_string())?;
    let parent = target
        .parent()
        .ok_or_else(|| "Unable to resolve the AppImage directory".to_string())?;
    let name = target
        .file_name()
        .map(|value| value.to_string_lossy().to_string())
        .unwrap_or_else(|| "litecode.AppImage".to_string());
    let staging = parent.join(format!(".{name}.update"));
    fs::copy(package, &staging).map_err(|e| format!("Unable to stage the new AppImage: {e}"))?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        fs::set_permissions(&staging, fs::Permissions::from_mode(0o755))
            .map_err(|e| format!("Unable to mark the new AppImage executable: {e}"))?;
    }
    fs::rename(&staging, &target).map_err(|e| {
        let _ = fs::remove_file(&staging);
        format!("Unable to replace the current AppImage: {e}")
    })?;
    Ok(())
}

#[cfg(target_os = "linux")]
fn schedule_relaunch() -> Result<(), String> {
    let target = std::env::var("APPIMAGE")
        .ok()
        .map(PathBuf::from)
        .filter(|path| path.exists())
        .or_else(|| std::env::current_exe().ok())
        .ok_or_else(|| "Unable to locate the running AppImage".to_string())?;
    let escaped = target.to_string_lossy().replace('\'', "'\\''");
    Command::new("/bin/sh")
        .arg("-c")
        .arg(format!("sleep 1; nohup '{}' >/dev/null 2>&1 &", escaped))
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|e| format!("Unable to restart Litecode: {e}"))?;
    Ok(())
}

fn download_and_install_blocking(
    app: AppHandle,
    url: String,
    size: u64,
    version: String,
    sha256: Option<String>,
) -> Result<(), String> {
    if !(url.starts_with("https://") || url.starts_with("http://") || url.starts_with("file://")) {
        return Err(format!("Unsupported update URL: {url}"));
    }
    let package = download_update(&app, &url, size, &version)?;
    let expected_hash = sha256
        .as_deref()
        .map(str::trim)
        .filter(|value| !value.is_empty());
    if expected_hash.is_none() && (url.starts_with("http://") || url.starts_with("https://")) {
        let _ = fs::remove_file(&package);
        return Err("Update package is missing a SHA-256 checksum".to_string());
    }
    if let Some(expected) = expected_hash {
        let actual = sha256_file(&package)?;
        if !actual.eq_ignore_ascii_case(expected) {
            let _ = fs::remove_file(&package);
            return Err("Update package checksum mismatch".to_string());
        }
    }
    let downloaded = fs::metadata(&package).map(|meta| meta.len()).unwrap_or(0);
    let total = if size > 0 {
        size.max(downloaded)
    } else {
        downloaded
    };
    emit_update_progress(&app, "installing", &version, downloaded, total);
    let install_result = install_update_file(&package);
    let _ = fs::remove_file(&package);
    install_result?;
    emit_update_progress(&app, "restarting", &version, downloaded, total);
    schedule_relaunch()?;
    stop_daemon(&app);
    std::thread::sleep(Duration::from_millis(350));
    app.exit(0);
    Ok(())
}

#[tauri::command]
async fn download_and_install_update(
    app: AppHandle,
    url: String,
    size: u64,
    version: String,
    sha256: Option<String>,
) -> Result<(), String> {
    match tauri::async_runtime::spawn_blocking(move || {
        download_and_install_blocking(app, url, size, version, sha256)
    })
    .await
    {
        Ok(result) => result,
        Err(err) => Err(format!("Update failed: {err}")),
    }
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            show_main_window(app);
        }))
        .plugin(tauri_plugin_dialog::init())
        .manage(DaemonState::default())
        .invoke_handler(tauri::generate_handler![
            daemon_info,
            open_path,
            open_url,
            run_in_terminal,
            check_app_update,
            download_and_install_update
        ])
        .setup(|app| {
            // 菜单栏托盘图标：点击显示/隐藏主窗口，右键菜单可单独退出
            let show_i = MenuItem::with_id(app, "show", "Show Litecode", true, None::<&str>)?;
            let quit_i = MenuItem::with_id(app, "quit", "Quit", true, None::<&str>)?;
            let menu = Menu::with_items(
                app,
                &[&show_i, &PredefinedMenuItem::separator(app)?, &quit_i],
            )?;
            let mut tray_builder = TrayIconBuilder::new()
                .tooltip("Litecode")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "show" => show_main_window(app),
                    "quit" => app.exit(0),
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        toggle_main_window(tray.app_handle());
                    }
                });
            if let Some(icon) = app.default_window_icon() {
                tray_builder = tray_builder.icon(icon.clone());
            }
            let _tray = tray_builder.build(app)?;

            let handle = app.handle().clone();
            let token = random_token();
            match spawn_daemon(&handle, &token) {
                Ok(child) => {
                    if let Ok(mut guard) = app.state::<DaemonState>().child.lock() {
                        *guard = Some(child);
                    }
                }
                Err(err) => {
                    eprintln!("[litecode] {err}");
                    let _ = handle.emit("daemon-error", err);
                }
            }
            Ok(())
        })
        .on_window_event(|window, event| {
            // Cmd+W / 关闭按钮只最小化窗口，避免后台任务被中断
            if let WindowEvent::CloseRequested { api, .. } = event {
                api.prevent_close();
                let _ = window.minimize();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building Litecode")
        .run(|app_handle, event| match event {
            // 点击 Dock 图标时恢复主窗口
            #[cfg(target_os = "macos")]
            RunEvent::Reopen {
                has_visible_windows,
                ..
            } if !has_visible_windows => {
                show_main_window(app_handle);
            }
            RunEvent::Exit => {
                stop_daemon(app_handle);
            }
            _ => {}
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_tag_from_latest_redirect() {
        assert_eq!(
            parse_tag_from_release_url("https://github.com/warm3snow/litecode/releases/tag/v1.2.3"),
            Some("v1.2.3".to_string())
        );
        assert_eq!(
            parse_tag_from_release_url("https://github.com/warm3snow/litecode/releases/latest"),
            None
        );
    }

    #[test]
    fn parses_assets_from_release_page_html() {
        let html = r#"<ul data-view-component="true">
<li data-view-component="true" class="Box-row">
  <a href="/warm3snow/litecode/releases/download/v1.0.0/litecode-1.0.0-macos-x64.dmg" rel="nofollow">litecode-1.0.0-macos-x64.dmg</a>
  <span>sha256:7a6436bfde8cd93fcaa2ed03d6d48da25eb9285c15ad5d4d31caed28e10d620a</span>
  <span>72.9 MB</span>
</li>
</ul>"#;
        let assets = parse_release_page_assets(html);
        assert_eq!(assets.len(), 1);
        assert_eq!(assets[0].name, "litecode-1.0.0-macos-x64.dmg");
        assert_eq!(
            assets[0].url,
            "https://github.com/warm3snow/litecode/releases/download/v1.0.0/litecode-1.0.0-macos-x64.dmg"
        );
        assert_eq!(
            assets[0].sha256.as_deref(),
            Some("7a6436bfde8cd93fcaa2ed03d6d48da25eb9285c15ad5d4d31caed28e10d620a")
        );
        assert_eq!(assets[0].size, Some(76_441_190));
    }

    #[test]
    fn picks_current_platform_asset() {
        let suffix = platform_asset_suffixes()[0];
        let assets = vec![ReleaseAsset {
            name: format!("litecode-1.0.0{suffix}"),
            url: "https://example.com/asset".to_string(),
            size: Some(42),
            sha256: Some("abc".to_string()),
        }];
        let (url, size, sha256, name) = pick_platform_asset(&assets);
        assert_eq!(url.as_deref(), Some("https://example.com/asset"));
        assert_eq!(size, Some(42));
        assert_eq!(sha256.as_deref(), Some("abc"));
        assert_eq!(
            name.as_deref(),
            Some(format!("litecode-1.0.0{suffix}").as_str())
        );
    }

    #[test]
    fn parses_final_curl_header_block() {
        let raw = "HTTP/1.1 200 Connection established\r\n\r\nHTTP/2 403 \r\nx-ratelimit-remaining: 0\r\nx-ratelimit-reset: 123\r\n\r\n";
        let response = parse_curl_headers(raw, "{}".to_string()).unwrap();
        assert_eq!(response.status, 403);
        assert_eq!(response.header("X-RateLimit-Reset"), Some("123"));
    }

    #[test]
    fn detects_api_rate_limit_retry_time() {
        let reset = now_unix_secs() + 300;
        let response = CurlResponse {
            status: 403,
            headers: vec![
                ("x-ratelimit-remaining".to_string(), "0".to_string()),
                ("x-ratelimit-reset".to_string(), reset.to_string()),
            ],
            body: r#"{"message":"API rate limit exceeded"}"#.to_string(),
        };
        assert_eq!(api_rate_limit_retry_at(&response), Some(reset));
        assert_eq!(
            api_rate_limit_retry_at(&CurlResponse {
                status: 404,
                headers: Vec::new(),
                body: "{}".to_string(),
            }),
            None
        );
    }
}
