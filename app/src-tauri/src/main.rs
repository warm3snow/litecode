#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use flate2::read::GzDecoder;
use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::fs::{self, File};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::Mutex;
use tauri::menu::{Menu, MenuItem, PredefinedMenuItem};
use tauri::tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent};
use tauri::{AppHandle, Emitter, Manager, RunEvent, State, WindowEvent};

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
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit());

    let mut child = cmd.spawn().map_err(|e| format!("无法启动本地 daemon: {e}"))?;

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
    spawned.map(|_| ()).map_err(|e| format!("Unable to open URL: {e}"))
}

#[tauri::command]
fn run_in_terminal(command: String) -> Result<(), String> {
    let command = command.trim();
    if command.is_empty() || command.contains('\n') || command.contains('\r') || command.contains('\0') {
        return Err("Invalid login command".to_string());
    }
    if cfg!(target_os = "macos") {
        let escaped = command.replace('\\', "\\\\").replace('"', "\\\"");
        let script = format!(
            "tell application \"Terminal\" to do script \"{}\"",
            escaped
        );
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
    spawned.map(|_| ()).map_err(|e| format!("无法打开路径: {e}"))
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

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(DaemonState::default())
        .invoke_handler(tauri::generate_handler![daemon_info, open_path, open_url, run_in_terminal])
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
        .on_window_event(|window, event| match event {
            // Cmd+W / 关闭按钮只最小化窗口，避免后台任务被中断
            WindowEvent::CloseRequested { api, .. } => {
                api.prevent_close();
                let _ = window.minimize();
            }
            _ => {}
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
                if let Ok(mut guard) = app_handle.state::<DaemonState>().child.lock() {
                    if let Some(mut child) = guard.take() {
                        let _ = child.kill();
                        let _ = child.wait();
                    }
                }
            }
            _ => {}
        });
}
