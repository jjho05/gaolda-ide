use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Read, Seek, SeekFrom, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{mpsc, Mutex, OnceLock};
use std::time::{Duration, Instant};
use tauri_plugin_dialog::DialogExt;

const DAEMON_DISCOVERY_FILE: &str = "daemon.json";
const DAEMON_STDERR_LOG_FILE: &str = "daemon.stderr.log";
const DAEMON_STDERR_LOG_ROTATED_FILE: &str = "daemon.stderr.log.1";
const MAX_DAEMON_STDERR_LOG_BYTES: u64 = 2 * 1024 * 1024;
const DAEMON_POLL_TIMEOUT_MS: u64 = 30_000;
const DAEMON_POLL_INTERVAL_MS: u64 = 50;
const DAEMON_TCP_PROBE_TIMEOUT_MS: u64 = 200;
const RPC_CONNECT_TIMEOUT_SECS: u64 = 3;
const DAEMON_SHUTDOWN_RPC_TIMEOUT_MS: u64 = 2_500;
const DAEMON_SHUTDOWN_GRACEFUL_WAIT_MS: u64 = 3_000;
const DAEMON_SHUTDOWN_TERM_WAIT_MS: u64 = 1_000;
const DAEMON_SHUTDOWN_KILL_WAIT_MS: u64 = 500;
const DAEMON_SHUTDOWN_POLL_INTERVAL_MS: u64 = 40;

pub const ADAPTIVE_MIN_WIDTH: f64 = 720.0;
pub const ADAPTIVE_MIN_HEIGHT: f64 = 520.0;
pub const FALLBACK_WINDOW_WIDTH: f64 = 1024.0;
pub const FALLBACK_WINDOW_HEIGHT: f64 = 680.0;
const ADAPTIVE_WIDTH_RATIO: f64 = 0.88;
const ADAPTIVE_HEIGHT_RATIO: f64 = 0.86;

#[derive(Debug, Clone, Copy, PartialEq)]
pub struct AdaptiveWindowGeometry {
    pub logical_width: f64,
    pub logical_height: f64,
    pub physical_x: i32,
    pub physical_y: i32,
}

/// Computes an adaptive initial window size (~88% width × ~86% height of the monitor work area),
/// clamped cleanly so it never exceeds the monitor work area on small displays and respects
/// `min(min_w, work_w)` / `min(min_h, work_h)`.
pub fn compute_adaptive_window_size(
    work_w: f64,
    work_h: f64,
    min_w: f64,
    min_h: f64,
) -> (f64, f64) {
    if !work_w.is_finite() || !work_h.is_finite() || work_w <= 0.0 || work_h <= 0.0 {
        return (FALLBACK_WINDOW_WIDTH, FALLBACK_WINDOW_HEIGHT);
    }

    let safe_min_w = if min_w.is_finite() && min_w > 0.0 {
        min_w.min(work_w)
    } else {
        work_w
    };
    let safe_min_h = if min_h.is_finite() && min_h > 0.0 {
        min_h.min(work_h)
    } else {
        work_h
    };

    let target_w = (work_w * ADAPTIVE_WIDTH_RATIO).round();
    let target_h = (work_h * ADAPTIVE_HEIGHT_RATIO).round();

    (
        target_w.clamp(safe_min_w, work_w),
        target_h.clamp(safe_min_h, work_h),
    )
}

/// Computes logical window size and centered physical origin within a monitor's `work_area`.
pub fn compute_adaptive_window_geometry(
    work_x: i32,
    work_y: i32,
    work_phys_w: u32,
    work_phys_h: u32,
    scale_factor: f64,
    min_w: f64,
    min_h: f64,
) -> AdaptiveWindowGeometry {
    let safe_scale = if scale_factor.is_finite() && scale_factor > 0.0 {
        scale_factor
    } else {
        1.0
    };

    let logical_work_w = (work_phys_w as f64) / safe_scale;
    let logical_work_h = (work_phys_h as f64) / safe_scale;
    let (logical_width, logical_height) =
        compute_adaptive_window_size(logical_work_w, logical_work_h, min_w, min_h);

    let win_phys_w = (logical_width * safe_scale).round() as i64;
    let win_phys_h = (logical_height * safe_scale).round() as i64;
    let slack_x = ((work_phys_w as i64) - win_phys_w).max(0) / 2;
    let slack_y = ((work_phys_h as i64) - win_phys_h).max(0) / 2;

    AdaptiveWindowGeometry {
        logical_width,
        logical_height,
        physical_x: work_x.saturating_add(slack_x.min(i32::MAX as i64) as i32),
        physical_y: work_y.saturating_add(slack_y.min(i32::MAX as i64) as i32),
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileFilterSpec {
    pub name: String,
    pub extensions: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct DaemonConnection {
    pub pid: u32,
    pub host: String,
    pub port: u16,
    pub token: String,
    #[serde(alias = "startedAt")]
    pub started_at: String,
    #[serde(alias = "protocolVersion")]
    pub protocol_version: String,
}

pub fn validate_loopback_host(host: &str) -> Result<(), String> {
    let normalized = host.trim().to_ascii_lowercase();
    if matches!(normalized.as_str(), "127.0.0.1" | "localhost" | "::1") {
        Ok(())
    } else {
        Err(format!("Refusing non-loopback daemon host: {host}"))
    }
}

fn non_empty_trimmed(val: Option<&str>) -> Option<&str> {
    val.map(str::trim).filter(|s| !s.is_empty())
}

pub fn resolve_home_dir_from_env(
    is_windows: bool,
    userprofile: Option<&str>,
    homedrive: Option<&str>,
    homepath: Option<&str>,
    home: Option<&str>,
) -> Option<PathBuf> {
    if is_windows {
        if let Some(up) = non_empty_trimmed(userprofile) {
            return Some(PathBuf::from(up));
        }
        if let (Some(drive), Some(path_part)) =
            (non_empty_trimmed(homedrive), non_empty_trimmed(homepath))
        {
            return Some(PathBuf::from(format!("{drive}{path_part}")));
        }
        if let Some(h) = non_empty_trimmed(home) {
            return Some(PathBuf::from(h));
        }
        None
    } else {
        if let Some(h) = non_empty_trimmed(home) {
            return Some(PathBuf::from(h));
        }
        if let Some(up) = non_empty_trimmed(userprofile) {
            return Some(PathBuf::from(up));
        }
        None
    }
}

pub fn resolve_run_dir() -> Result<PathBuf, String> {
    if let Ok(override_dir) = std::env::var("GAOLDA_RUN_DIR") {
        let trimmed = override_dir.trim();
        if !trimmed.is_empty() {
            return Ok(PathBuf::from(trimmed));
        }
    }

    let userprofile = std::env::var("USERPROFILE").ok();
    let homedrive = std::env::var("HOMEDRIVE").ok();
    let homepath = std::env::var("HOMEPATH").ok();
    let home = std::env::var("HOME").ok();

    let home_dir = resolve_home_dir_from_env(
        cfg!(windows),
        userprofile.as_deref(),
        homedrive.as_deref(),
        homepath.as_deref(),
        home.as_deref(),
    )
    .ok_or_else(|| "Could not determine user home directory for ~/.gaolda/run".to_string())?;

    Ok(home_dir.join(".gaolda").join("run"))
}

pub fn parse_discovery_json(raw: &str) -> Result<DaemonConnection, String> {
    let conn: DaemonConnection =
        serde_json::from_str(raw).map_err(|err| format!("Malformed daemon.json: {err}"))?;
    if conn.pid == 0 {
        return Err("Invalid daemon.json: pid must be positive".to_string());
    }
    if conn.port == 0 {
        return Err("Invalid daemon.json: port must be between 1 and 65535".to_string());
    }
    validate_loopback_host(&conn.host)?;
    if conn.token.trim().len() < 64 {
        return Err("Invalid daemon.json: bearer token must be >= 64 characters".to_string());
    }
    if conn.started_at.trim().is_empty() || conn.protocol_version.trim().is_empty() {
        return Err("Invalid daemon.json: missing started_at or protocol_version".to_string());
    }
    Ok(conn)
}

#[cfg(unix)]
pub fn is_pid_alive(pid: u32) -> bool {
    if pid == 0 {
        return false;
    }
    match Command::new("kill")
        .args(["-0", &pid.to_string()])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
    {
        Ok(out) => {
            if out.status.success() {
                return true;
            }
            let stderr = String::from_utf8_lossy(&out.stderr).to_ascii_lowercase();
            stderr.contains("operation not permitted") || stderr.contains("eperm")
        }
        Err(_) => false,
    }
}

#[cfg(windows)]
pub fn is_pid_alive(pid: u32) -> bool {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    if pid == 0 {
        return false;
    }
    let filter = format!("PID eq {pid}");
    match Command::new("tasklist")
        .args(["/FI", &filter, "/FO", "CSV", "/NH"])
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
    {
        Ok(out) if out.status.success() => {
            let stdout = String::from_utf8_lossy(&out.stdout);
            stdout.contains(&format!("\"{pid}\""))
        }
        _ => false,
    }
}

pub fn is_tcp_endpoint_reachable(host: &str, port: u16, timeout: Duration) -> bool {
    if port == 0 || validate_loopback_host(host).is_err() {
        return false;
    }
    let Ok(addrs) = (host.trim(), port).to_socket_addrs() else {
        return false;
    };
    let deadline = Instant::now() + timeout;
    for addr in addrs {
        let remaining = deadline.saturating_duration_since(Instant::now());
        if remaining.is_zero() {
            break;
        }
        if TcpStream::connect_timeout(&addr, remaining).is_ok() {
            return true;
        }
    }
    false
}

pub fn read_valid_discovery_with<F>(run_dir: &Path, tcp_probe: F) -> Option<DaemonConnection>
where
    F: Fn(&str, u16) -> bool,
{
    let discovery_path = run_dir.join(DAEMON_DISCOVERY_FILE);
    let raw = fs::read_to_string(discovery_path).ok()?;
    let conn = parse_discovery_json(&raw).ok()?;
    if is_pid_alive(conn.pid) && tcp_probe(&conn.host, conn.port) {
        Some(conn)
    } else {
        None
    }
}

pub fn read_valid_discovery_in(run_dir: &Path) -> Option<DaemonConnection> {
    read_valid_discovery_with(run_dir, |host, port| {
        is_tcp_endpoint_reachable(host, port, Duration::from_millis(DAEMON_TCP_PROBE_TIMEOUT_MS))
    })
}

fn parse_nvm_version_key(version_dir_name: &str) -> (u64, u64, u64, String) {
    let stripped = version_dir_name.trim().trim_start_matches(['v', 'V']);
    let mut parts = stripped.split('.');
    let parse_part = |part: Option<&str>| -> u64 {
        part.map(|s| {
            let digits: String = s.chars().take_while(|c| c.is_ascii_digit()).collect();
            digits.parse::<u64>().unwrap_or(0)
        })
        .unwrap_or(0)
    };
    let major = parse_part(parts.next());
    let minor = parse_part(parts.next());
    let patch = parse_part(parts.next());
    (major, minor, patch, version_dir_name.to_string())
}

fn collect_nvm_node_candidates<L>(home_dir: &Path, list_dir_names: &L) -> Vec<PathBuf>
where
    L: Fn(&Path) -> Vec<String>,
{
    let versions_root = home_dir.join(".nvm").join("versions").join("node");
    let mut version_names = list_dir_names(&versions_root);
    version_names.sort_by(|a, b| parse_nvm_version_key(b).cmp(&parse_nvm_version_key(a)));
    version_names
        .into_iter()
        .map(|ver| versions_root.join(ver).join("bin").join("node"))
        .collect()
}

pub fn resolve_node_executable_with_home<F, L>(
    env_override: Option<&str>,
    path_env: Option<&str>,
    exe_dir: Option<&Path>,
    home_dir: Option<&Path>,
    is_windows: bool,
    file_exists: F,
    list_dir_names: L,
) -> String
where
    F: Fn(&Path) -> bool,
    L: Fn(&Path) -> Vec<String>,
{
    if let Some(explicit) = non_empty_trimmed(env_override) {
        return explicit.to_string();
    }

    let node_bin_name = if is_windows { "node.exe" } else { "node" };
    let sidecar_bin_name = if is_windows {
        "gaolda-node.exe"
    } else {
        "gaolda-node"
    };

    if let Some(dir) = exe_dir {
        let mut bundled_candidates = vec![dir.join(sidecar_bin_name), dir.join(node_bin_name)];
        if !is_windows {
            if let Some(contents_dir) = dir.parent() {
                bundled_candidates.push(
                    contents_dir
                        .join("Resources")
                        .join("node")
                        .join("bin")
                        .join("node"),
                );
            }
            bundled_candidates.push(dir.join("resources").join("node").join("bin").join("node"));
        } else {
            bundled_candidates.push(dir.join("resources").join("node").join("node.exe"));
        }

        for candidate in bundled_candidates {
            if file_exists(&candidate) {
                return candidate.to_string_lossy().to_string();
            }
        }
    }

    if let Some(path_str) = non_empty_trimmed(path_env) {
        let sep = if is_windows { ';' } else { ':' };
        for entry in path_str.split(sep).map(str::trim).filter(|s| !s.is_empty()) {
            let candidate = Path::new(entry).join(node_bin_name);
            if file_exists(&candidate) {
                return candidate.to_string_lossy().to_string();
            }
        }
    }

    let fallback_locations: &[&str] = if is_windows {
        &[
            "C:\\Program Files\\nodejs\\node.exe",
            "C:\\Program Files (x86)\\nodejs\\node.exe",
        ]
    } else {
        &["/opt/homebrew/bin/node", "/usr/local/bin/node", "/usr/bin/node"]
    };

    for candidate in fallback_locations {
        if file_exists(Path::new(candidate)) {
            return (*candidate).to_string();
        }
    }

    if !is_windows {
        if let Some(home) = home_dir {
            let mut user_manager_candidates = vec![
                home.join(".volta").join("bin").join("node"),
                home.join(".local")
                    .join("share")
                    .join("mise")
                    .join("shims")
                    .join("node"),
                home.join(".asdf").join("shims").join("node"),
            ];
            user_manager_candidates.extend(collect_nvm_node_candidates(home, &list_dir_names));
            user_manager_candidates.push(
                home.join(".fnm")
                    .join("aliases")
                    .join("default")
                    .join("bin")
                    .join("node"),
            );

            for candidate in user_manager_candidates {
                if file_exists(&candidate) {
                    return candidate.to_string_lossy().to_string();
                }
            }
        }
    }

    "node".to_string()
}

pub fn resolve_node_executable_with<F>(
    env_override: Option<&str>,
    path_env: Option<&str>,
    exe_dir: Option<&Path>,
    is_windows: bool,
    file_exists: F,
) -> String
where
    F: Fn(&Path) -> bool,
{
    resolve_node_executable_with_home(
        env_override,
        path_env,
        exe_dir,
        None,
        is_windows,
        file_exists,
        |_| Vec::new(),
    )
}

fn resolve_node_executable() -> String {
    let env_override = std::env::var("GAOLDA_NODE_BIN").ok();
    let path_env = std::env::var("PATH").ok();
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf));
    let userprofile = std::env::var("USERPROFILE").ok();
    let homedrive = std::env::var("HOMEDRIVE").ok();
    let homepath = std::env::var("HOMEPATH").ok();
    let home = std::env::var("HOME").ok();
    let home_dir = resolve_home_dir_from_env(
        cfg!(windows),
        userprofile.as_deref(),
        homedrive.as_deref(),
        homepath.as_deref(),
        home.as_deref(),
    );

    resolve_node_executable_with_home(
        env_override.as_deref(),
        path_env.as_deref(),
        exe_dir.as_deref(),
        home_dir.as_deref(),
        cfg!(windows),
        |path| path.is_file(),
        |dir| {
            fs::read_dir(dir)
                .ok()
                .map(|entries| {
                    entries
                        .flatten()
                        .filter_map(|entry| entry.file_name().into_string().ok())
                        .collect()
                })
                .unwrap_or_default()
        },
    )
}

static BUNDLED_RESOURCE_DIR: OnceLock<PathBuf> = OnceLock::new();

/// Strips Windows `\\?\` / `\\?\UNC\` verbatim prefixes (as returned by `app.path().resource_dir()`
/// or `std::fs::canonicalize`) so Node.js `import.meta.url` comparisons and child tools stay clean.
pub fn strip_windows_verbatim_prefix(path: &Path) -> PathBuf {
    let raw = path.to_string_lossy();
    if let Some(unc_tail) = raw.strip_prefix(r"\\?\UNC\") {
        return PathBuf::from(format!(r"\\{unc_tail}"));
    }
    if let Some(drive_tail) = raw.strip_prefix(r"\\?\") {
        return PathBuf::from(drive_tail);
    }
    path.to_path_buf()
}

pub fn set_bundled_resource_dir(path: PathBuf) {
    let _ = BUNDLED_RESOURCE_DIR.set(strip_windows_verbatim_prefix(&path));
}

pub fn find_daemon_entrypoint_with_resources(
    bundled_resource_dir: Option<&Path>,
    exe_dir: Option<&Path>,
    workspace_search_roots: &[PathBuf],
) -> Option<PathBuf> {
    let mut resource_roots: Vec<PathBuf> = Vec::new();
    if let Some(res_dir) = bundled_resource_dir {
        resource_roots.push(strip_windows_verbatim_prefix(res_dir));
    }
    if let Some(dir) = exe_dir {
        resource_roots.push(dir.to_path_buf());
        resource_roots.push(dir.join("resources"));
        if let Some(parent) = dir.parent() {
            resource_roots.push(parent.join("Resources"));
            resource_roots.push(parent.join("lib").join("Gaolda IDE"));
            resource_roots.push(parent.join("lib").join("gaolda-ide"));
        }
    }

    for root in resource_roots {
        let candidates = [
            root.join("packages")
                .join("daemon")
                .join("dist")
                .join("index.js"),
            root.join("daemon").join("dist").join("index.js"),
            // `tauri.conf.json` keeps the `resources/` prefix when copying the daemon
            // bundle, so the entrypoint lands at `$RESOURCE/resources/daemon/dist`.
            root.join("resources")
                .join("daemon")
                .join("dist")
                .join("index.js"),
        ];
        for candidate in candidates {
            if candidate.is_file() {
                return Some(candidate);
            }
        }
    }

    for base in workspace_search_roots {
        for ancestor in base.ancestors() {
            let dist_entry = ancestor
                .join("packages")
                .join("daemon")
                .join("dist")
                .join("index.js");
            if dist_entry.is_file() {
                return Some(dist_entry);
            }
        }
    }
    None
}

pub fn find_daemon_entrypoint_with(
    exe_dir: Option<&Path>,
    workspace_search_roots: &[PathBuf],
) -> Option<PathBuf> {
    find_daemon_entrypoint_with_resources(None, exe_dir, workspace_search_roots)
}

fn find_workspace_daemon_entrypoint() -> Option<PathBuf> {
    let exe_dir = std::env::current_exe()
        .ok()
        .and_then(|exe| exe.parent().map(Path::to_path_buf));

    let mut candidates = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd);
    }
    if let Some(ref dir) = exe_dir {
        candidates.push(dir.clone());
    }
    #[cfg(debug_assertions)]
    if let Some(manifest_dir) = option_env!("CARGO_MANIFEST_DIR") {
        candidates.push(PathBuf::from(manifest_dir));
    }

    let bundled_res = BUNDLED_RESOURCE_DIR.get().map(PathBuf::as_path);
    find_daemon_entrypoint_with_resources(bundled_res, exe_dir.as_deref(), &candidates)
}

fn resolve_daemon_command(run_dir: &Path) -> (String, Vec<String>) {
    let run_dir_str = run_dir.to_string_lossy().to_string();

    if let Ok(explicit_bin) = std::env::var("GAOLDA_DAEMON_BIN") {
        let trimmed = explicit_bin.trim();
        if !trimmed.is_empty() {
            return (
                trimmed.to_string(),
                vec!["--run-dir".to_string(), run_dir_str],
            );
        }
    }

    if let Some(entrypoint) = find_workspace_daemon_entrypoint() {
        return (
            resolve_node_executable(),
            vec![
                entrypoint.to_string_lossy().to_string(),
                "--run-dir".to_string(),
                run_dir_str,
            ],
        );
    }

    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            let sidecar_name = if cfg!(windows) {
                "gaolda-daemon.exe"
            } else {
                "gaolda-daemon"
            };
            let sidecar_path = exe_dir.join(sidecar_name);
            if sidecar_path.is_file() {
                return (
                    sidecar_path.to_string_lossy().to_string(),
                    vec!["--run-dir".to_string(), run_dir_str],
                );
            }
        }
    }

    (
        "gaolda-daemon".to_string(),
        vec!["--run-dir".to_string(), run_dir_str],
    )
}

fn reap_child_in_background(maybe_child: Option<std::process::Child>) {
    if let Some(mut child) = maybe_child {
        let _ = std::thread::Builder::new()
            .name("gaolda-daemon-reaper".to_string())
            .spawn(move || {
                let _ = child.wait();
            });
    }
}

fn terminate_and_reap_child(maybe_child: Option<std::process::Child>) {
    if let Some(mut child) = maybe_child {
        let _ = child.kill();
        let _ = child.wait();
    }
}

pub fn prepare_secure_run_dir(run_dir: &Path) -> Result<(), String> {
    #[cfg(unix)]
    {
        use std::os::unix::fs::{DirBuilderExt, PermissionsExt};
        let mut builder = fs::DirBuilder::new();
        builder.recursive(true).mode(0o700);
        builder
            .create(run_dir)
            .map_err(|err| format!("Failed to prepare run dir {}: {err}", run_dir.display()))?;
        fs::set_permissions(run_dir, fs::Permissions::from_mode(0o700)).map_err(|err| {
            format!(
                "Failed to set 0700 permissions on run dir {}: {err}",
                run_dir.display()
            )
        })?;
    }
    #[cfg(not(unix))]
    {
        fs::create_dir_all(run_dir)
            .map_err(|err| format!("Failed to prepare run dir {}: {err}", run_dir.display()))?;
    }
    Ok(())
}

pub fn open_daemon_stderr_log_with_limit(
    run_dir: &Path,
    max_bytes: u64,
) -> Result<fs::File, std::io::Error> {
    let log_path = run_dir.join(DAEMON_STDERR_LOG_FILE);
    let mut truncate_in_place = false;

    if let Ok(meta) = fs::metadata(&log_path) {
        if meta.len() > max_bytes {
            let rotated_path = run_dir.join(DAEMON_STDERR_LOG_ROTATED_FILE);
            let _ = fs::remove_file(&rotated_path);
            if fs::rename(&log_path, &rotated_path).is_ok() {
                #[cfg(unix)]
                {
                    use std::os::unix::fs::PermissionsExt;
                    let _ = fs::set_permissions(&rotated_path, fs::Permissions::from_mode(0o600));
                }
            } else {
                truncate_in_place = true;
            }
        }
    }

    let mut opts = fs::OpenOptions::new();
    opts.create(true);
    if truncate_in_place {
        opts.write(true).truncate(true);
    } else {
        opts.append(true);
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        opts.mode(0o600);
    }

    let file = opts.open(&log_path)?;
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let _ = fs::set_permissions(&log_path, fs::Permissions::from_mode(0o600));
    }
    Ok(file)
}

pub fn open_daemon_stderr_log(run_dir: &Path) -> Result<fs::File, std::io::Error> {
    open_daemon_stderr_log_with_limit(run_dir, MAX_DAEMON_STDERR_LOG_BYTES)
}

fn read_daemon_stderr_tail(run_dir: &Path) -> Option<String> {
    const READ_WINDOW_BYTES: u64 = 4096;
    let mut file = fs::File::open(run_dir.join(DAEMON_STDERR_LOG_FILE)).ok()?;
    let len = file.metadata().ok()?.len();
    if len == 0 {
        return None;
    }
    if len > READ_WINDOW_BYTES {
        file.seek(SeekFrom::Start(len - READ_WINDOW_BYTES)).ok()?;
    }
    let mut buf = Vec::new();
    file.read_to_end(&mut buf).ok()?;
    let mut slice = buf.as_slice();
    while let Some(&first) = slice.first() {
        if (first & 0b1100_0000) == 0b1000_0000 {
            slice = &slice[1..];
        } else {
            break;
        }
    }
    let raw = String::from_utf8_lossy(slice);
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let mut tail = trimmed.to_string();
    if tail.len() > 400 {
        let mut start = tail.len() - 400;
        while !tail.is_char_boundary(start) {
            start += 1;
        }
        tail = tail[start..].to_string();
    }
    Some(tail)
}

fn daemon_ensure_lock() -> &'static Mutex<()> {
    static LOCK: OnceLock<Mutex<()>> = OnceLock::new();
    LOCK.get_or_init(|| Mutex::new(()))
}

pub fn ensure_daemon_connection_with<F>(
    run_dir: &Path,
    spawn_fn: F,
) -> Result<DaemonConnection, String>
where
    F: FnOnce(&Path) -> Result<Option<std::process::Child>, String>,
{
    ensure_daemon_connection_with_timeout(
        run_dir,
        Duration::from_millis(DAEMON_POLL_TIMEOUT_MS),
        spawn_fn,
    )
}

pub fn ensure_daemon_connection_with_timeout<F>(
    run_dir: &Path,
    timeout: Duration,
    spawn_fn: F,
) -> Result<DaemonConnection, String>
where
    F: FnOnce(&Path) -> Result<Option<std::process::Child>, String>,
{
    let _guard = daemon_ensure_lock()
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());

    if let Some(existing) = read_valid_discovery_in(run_dir) {
        return Ok(existing);
    }

    prepare_secure_run_dir(run_dir)?;

    let mut maybe_child = spawn_fn(run_dir)?;

    let deadline = Instant::now() + timeout;
    loop {
        if let Some(conn) = read_valid_discovery_in(run_dir) {
            reap_child_in_background(maybe_child.take());
            return Ok(conn);
        }

        if let Some(ref mut child) = maybe_child {
            match child.try_wait() {
                Ok(Some(status)) => {
                    if let Some(conn) = read_valid_discovery_in(run_dir) {
                        return Ok(conn);
                    }
                    let stderr_note = read_daemon_stderr_tail(run_dir)
                        .map(|s| format!(" — stderr: {s}"))
                        .unwrap_or_default();
                    return Err(format!(
                        "gaolda-daemon exited before publishing daemon.json (status: {status}){stderr_note}"
                    ));
                }
                Ok(None) => {}
                Err(err) => {
                    terminate_and_reap_child(maybe_child.take());
                    return Err(format!("Failed polling gaolda-daemon process: {err}"));
                }
            }
        }

        if Instant::now() >= deadline {
            if let Some(conn) = read_valid_discovery_in(run_dir) {
                reap_child_in_background(maybe_child.take());
                return Ok(conn);
            }
            // Terminate stalled/slow startup child before releasing the lock so subsequent retries never accumulate duplicate daemons.
            terminate_and_reap_child(maybe_child.take());
            let stderr_note = read_daemon_stderr_tail(run_dir)
                .map(|s| format!(" (stderr: {s})"))
                .unwrap_or_default();
            return Err(format!(
                "Timed out waiting for gaolda-daemon discovery in {} after {}ms{stderr_note}",
                run_dir.display(),
                timeout.as_millis()
            ));
        }

        std::thread::sleep(Duration::from_millis(DAEMON_POLL_INTERVAL_MS));
    }
}

pub fn ensure_daemon_connection_in(run_dir: &Path) -> Result<DaemonConnection, String> {
    ensure_daemon_connection_with(run_dir, |dir| {
        let (program, args) = resolve_daemon_command(dir);
        let stderr_stdio = open_daemon_stderr_log(dir)
            .map(Stdio::from)
            .unwrap_or_else(|_| Stdio::null());
        let mut cmd = Command::new(&program);
        cmd.args(&args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(stderr_stdio);

        #[cfg(unix)]
        {
            use std::os::unix::process::CommandExt;
            cmd.process_group(0);
        }

        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            const CREATE_NEW_PROCESS_GROUP: u32 = 0x0000_0200;
            const DETACHED_PROCESS: u32 = 0x0000_0008;
            cmd.creation_flags(CREATE_NEW_PROCESS_GROUP | DETACHED_PROCESS);
        }

        cmd.spawn()
            .map(Some)
            .map_err(|err| format!("Failed to spawn gaolda-daemon ({program}): {err}"))
    })
}

pub fn build_http_rpc_request(
    host: &str,
    port: u16,
    token: &str,
    id: &str,
    method: &str,
    params: &serde_json::Value,
) -> Result<String, String> {
    validate_loopback_host(host)?;
    if port == 0 {
        return Err("Daemon port must be greater than 0".to_string());
    }
    if token.trim().is_empty() {
        return Err("Daemon bearer token must not be empty".to_string());
    }
    if method.trim().is_empty() {
        return Err("JSON-RPC method must not be empty".to_string());
    }

    let payload = serde_json::json!({
        "jsonrpc": "2.0",
        "id": id,
        "method": method,
        "params": params,
    });
    let body = serde_json::to_string(&payload)
        .map_err(|err| format!("Failed to serialize JSON-RPC request: {err}"))?;

    let host_header = if host.trim() == "::1" {
        "[::1]"
    } else {
        host.trim()
    };

    Ok(format!(
        "POST /rpc HTTP/1.1\r\n\
         Host: {host_header}:{port}\r\n\
         Authorization: Bearer {token}\r\n\
         Content-Type: application/json\r\n\
         Content-Length: {}\r\n\
         Connection: close\r\n\
         \r\n\
         {body}",
        body.len()
    ))
}

fn find_bytes(haystack: &[u8], needle: &[u8]) -> Option<usize> {
    if needle.is_empty() || haystack.len() < needle.len() {
        return None;
    }
    haystack.windows(needle.len()).position(|w| w == needle)
}

fn decode_chunked_bytes(raw: &[u8]) -> Result<Vec<u8>, String> {
    let mut cursor = raw;
    let mut out = Vec::new();

    loop {
        let Some(line_end) = find_bytes(cursor, b"\r\n") else {
            return Err("Malformed chunked HTTP response: missing chunk size line".to_string());
        };
        let size_line = std::str::from_utf8(&cursor[..line_end])
            .map_err(|err| format!("Invalid UTF-8 in HTTP chunk size line: {err}"))?;
        let hex_part = size_line.split(';').next().unwrap_or("").trim();
        let chunk_len = usize::from_str_radix(hex_part, 16)
            .map_err(|err| format!("Invalid HTTP chunk size \"{hex_part}\": {err}"))?;
        let rest = &cursor[line_end + 2..];
        if chunk_len == 0 {
            return Ok(out);
        }
        let needed = chunk_len
            .checked_add(2)
            .ok_or_else(|| "Malformed chunked HTTP response: chunk size overflow".to_string())?;
        if rest.len() < needed {
            return Err("Truncated chunked HTTP response body".to_string());
        }
        out.extend_from_slice(&rest[..chunk_len]);
        if &rest[chunk_len..chunk_len + 2] != b"\r\n" {
            return Err("Malformed chunked HTTP response: missing CRLF terminator".to_string());
        }
        cursor = &rest[chunk_len + 2..];
    }
}

pub fn parse_http_json_rpc_response_bytes(raw_response: &[u8]) -> Result<serde_json::Value, String> {
    let (head_bytes, raw_body_bytes) = if let Some(idx) = find_bytes(raw_response, b"\r\n\r\n") {
        (&raw_response[..idx], &raw_response[idx + 4..])
    } else if let Some(idx) = find_bytes(raw_response, b"\n\n") {
        (&raw_response[..idx], &raw_response[idx + 2..])
    } else {
        return Err("Malformed HTTP response from gaolda-daemon: missing header separator".to_string());
    };

    let head = String::from_utf8_lossy(head_bytes);
    let mut lines = head.lines();
    let status_line = lines
        .next()
        .ok_or_else(|| "Malformed HTTP response: missing status line".to_string())?;
    let status_code = status_line
        .split_whitespace()
        .nth(1)
        .and_then(|s| s.parse::<u16>().ok())
        .ok_or_else(|| format!("Malformed HTTP status line: {status_line}"))?;

    let is_chunked = lines.any(|line| {
        if let Some((name, val)) = line.split_once(':') {
            name.trim().eq_ignore_ascii_case("transfer-encoding")
                && val.to_ascii_lowercase().contains("chunked")
        } else {
            false
        }
    });

    let body_bytes = if is_chunked {
        decode_chunked_bytes(raw_body_bytes)?
    } else {
        raw_body_bytes.to_vec()
    };
    let body = String::from_utf8(body_bytes)
        .map_err(|err| format!("Daemon returned invalid UTF-8 response body: {err}"))?;

    if status_code != 200 {
        return Err(format!(
            "Daemon HTTP error {status_code}: {}",
            body.trim()
        ));
    }

    let parsed: serde_json::Value = serde_json::from_str(body.trim())
        .map_err(|err| format!("Invalid JSON-RPC response body: {err}"))?;

    if let Some(error_obj) = parsed.get("error") {
        let msg = error_obj
            .get("message")
            .and_then(|v| v.as_str())
            .unwrap_or("Unknown JSON-RPC error");
        return Err(format!("Daemon JSON-RPC error: {msg}"));
    }

    parsed
        .get("result")
        .cloned()
        .ok_or_else(|| "Malformed JSON-RPC 2.0 response: missing result".to_string())
}

pub fn parse_http_json_rpc_response(raw_response: &str) -> Result<serde_json::Value, String> {
    parse_http_json_rpc_response_bytes(raw_response.as_bytes())
}

pub fn call_daemon_rpc_with_timeout(
    conn: &DaemonConnection,
    method: &str,
    params: serde_json::Value,
    io_timeout: Duration,
) -> Result<serde_json::Value, String> {
    let request = build_http_rpc_request(&conn.host, conn.port, &conn.token, "tauri-ipc", method, &params)?;
    let addr = (conn.host.trim(), conn.port)
        .to_socket_addrs()
        .map_err(|err| format!("Failed to resolve daemon loopback socket: {err}"))?
        .next()
        .ok_or_else(|| "No loopback socket address resolved for daemon".to_string())?;

    let mut stream = TcpStream::connect_timeout(&addr, Duration::from_secs(RPC_CONNECT_TIMEOUT_SECS))
        .map_err(|err| format!("Failed to connect to gaolda-daemon at {}: {err}", addr))?;
    stream
        .set_read_timeout(Some(io_timeout))
        .map_err(|err| format!("Failed to set read timeout: {err}"))?;
    stream
        .set_write_timeout(Some(io_timeout))
        .map_err(|err| format!("Failed to set write timeout: {err}"))?;

    stream
        .write_all(request.as_bytes())
        .map_err(|err| format!("Failed sending RPC request to gaolda-daemon: {err}"))?;
    stream
        .flush()
        .map_err(|err| format!("Failed flushing RPC request: {err}"))?;

    let mut raw_bytes = Vec::new();
    stream
        .read_to_end(&mut raw_bytes)
        .map_err(|err| format!("Failed reading RPC response from gaolda-daemon: {err}"))?;

    parse_http_json_rpc_response_bytes(&raw_bytes)
}

#[tauri::command]
pub async fn get_daemon_connection() -> Result<DaemonConnection, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let run_dir = resolve_run_dir()?;
        ensure_daemon_connection_in(&run_dir)
    })
    .await
    .map_err(|err| format!("Daemon connection task panicked: {err}"))?
}

fn wait_for_pid_exit(pid: u32, max_wait: Duration) -> bool {
    let deadline = Instant::now() + max_wait;
    while Instant::now() < deadline {
        if !is_pid_alive(pid) {
            return true;
        }
        std::thread::sleep(Duration::from_millis(DAEMON_SHUTDOWN_POLL_INTERVAL_MS));
    }
    !is_pid_alive(pid)
}

#[cfg(unix)]
fn process_group_id(pid: u32) -> Option<u32> {
    let out = Command::new("ps")
        .args(["-o", "pgid=", "-p", &pid.to_string()])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .output()
        .ok()?;
    if !out.status.success() {
        return None;
    }
    String::from_utf8_lossy(&out.stdout)
        .trim()
        .parse::<u32>()
        .ok()
}

#[cfg(unix)]
fn send_unix_signal_to_daemon(pid: u32, signal: &str) {
    if pid == 0 || pid == std::process::id() {
        return;
    }
    let own_pgid = process_group_id(std::process::id());
    let target_pgid = process_group_id(pid);
    if target_pgid == Some(pid) && own_pgid != Some(pid) {
        let group_target = format!("-{pid}");
        let group_ok = Command::new("kill")
            .args(["-s", signal, "--", &group_target])
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .status()
            .map(|s| s.success())
            .unwrap_or(false);
        if group_ok {
            return;
        }
    }
    let _ = Command::new("kill")
        .args(["-s", signal, "--", &pid.to_string()])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

#[cfg(unix)]
fn terminate_process_gracefully(pid: u32) {
    send_unix_signal_to_daemon(pid, "TERM");
}

#[cfg(unix)]
fn force_kill_process(pid: u32) {
    send_unix_signal_to_daemon(pid, "KILL");
}

#[cfg(windows)]
fn terminate_process_gracefully(pid: u32) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    if pid == 0 || pid == std::process::id() {
        return;
    }
    let _ = Command::new("taskkill")
        .args(["/PID", &pid.to_string(), "/T"])
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

#[cfg(windows)]
fn force_kill_process(pid: u32) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x0800_0000;
    if pid == 0 || pid == std::process::id() {
        return;
    }
    let _ = Command::new("taskkill")
        .args(["/PID", &pid.to_string(), "/T", "/F"])
        .creation_flags(CREATE_NO_WINDOW)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

fn remove_discovery_file_if_matches(run_dir: &Path, expected_token: &str) {
    let discovery_path = run_dir.join(DAEMON_DISCOVERY_FILE);
    let Ok(raw) = fs::read_to_string(&discovery_path) else {
        return;
    };
    match parse_discovery_json(&raw) {
        Ok(current) if current.token != expected_token => {}
        _ => {
            let _ = fs::remove_file(&discovery_path);
        }
    }
}

pub fn shutdown_daemon_in_with_timeouts(
    run_dir: &Path,
    rpc_timeout: Duration,
    graceful_wait: Duration,
    term_wait: Duration,
) {
    let Some(conn) = read_valid_discovery_in(run_dir) else {
        let discovery_path = run_dir.join(DAEMON_DISCOVERY_FILE);
        if discovery_path.is_file() {
            let _ = fs::remove_file(&discovery_path);
        }
        return;
    };

    let rpc_ok = call_daemon_rpc_with_timeout(
        &conn,
        "daemon.shutdown",
        serde_json::json!({}),
        rpc_timeout,
    )
    .is_ok();

    if rpc_ok {
        wait_for_pid_exit(conn.pid, graceful_wait);
    }

    if is_pid_alive(conn.pid) {
        terminate_process_gracefully(conn.pid);
        wait_for_pid_exit(conn.pid, term_wait);
    }

    if is_pid_alive(conn.pid) {
        force_kill_process(conn.pid);
        wait_for_pid_exit(conn.pid, Duration::from_millis(DAEMON_SHUTDOWN_KILL_WAIT_MS));
    }

    remove_discovery_file_if_matches(run_dir, &conn.token);
}

/// Sends an authenticated `daemon.shutdown` RPC when `gaolda-daemon` is alive so
/// quitting the desktop app (`Cmd+Q` / Dock Quit / last window close on Windows/Linux)
/// cleanly tears down the daemon, IDE host, Agent host, Browser Preview, and local models.
/// Falls back to SIGTERM -> SIGKILL (or taskkill /T /F on Windows) and cleans stale `daemon.json`.
pub fn shutdown_daemon_if_running() {
    let Ok(run_dir) = resolve_run_dir() else {
        return;
    };
    shutdown_daemon_in_with_timeouts(
        &run_dir,
        Duration::from_millis(DAEMON_SHUTDOWN_RPC_TIMEOUT_MS),
        Duration::from_millis(DAEMON_SHUTDOWN_GRACEFUL_WAIT_MS),
        Duration::from_millis(DAEMON_SHUTDOWN_TERM_WAIT_MS),
    );
}

#[tauri::command]
pub async fn pick_folder_dialog(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let (tx, rx) = mpsc::sync_channel::<Option<String>>(1);
    app.dialog()
        .file()
        .set_title("Select Repository Folder")
        .pick_folder(move |folder| {
            let path_str = folder.map(|file_path| file_path.to_string());
            let _ = tx.send(path_str);
        });

    tauri::async_runtime::spawn_blocking(move || {
        rx.recv()
            .map_err(|err| format!("Folder dialog cancelled unexpectedly: {err}"))
    })
    .await
    .map_err(|err| format!("Folder dialog task panicked: {err}"))?
}

#[tauri::command]
pub async fn pick_file_dialog(
    app: tauri::AppHandle,
    title: Option<String>,
    filters: Option<Vec<FileFilterSpec>>,
) -> Result<Option<String>, String> {
    let (tx, rx) = mpsc::sync_channel::<Option<String>>(1);
    let resolved_title = title
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("Select File");

    let mut builder = app.dialog().file().set_title(resolved_title);
    if let Some(filter_list) = filters {
        for spec in filter_list {
            let name = spec.name.trim();
            let clean_exts: Vec<String> = spec
                .extensions
                .into_iter()
                .map(|ext| ext.trim().trim_start_matches('.').to_string())
                .filter(|ext| !ext.is_empty())
                .collect();
            if !name.is_empty() && !clean_exts.is_empty() {
                let ext_refs: Vec<&str> = clean_exts.iter().map(String::as_str).collect();
                builder = builder.add_filter(name, &ext_refs);
            }
        }
    }

    builder.pick_file(move |file| {
        let path_str = file.map(|file_path| file_path.to_string());
        let _ = tx.send(path_str);
    });

    tauri::async_runtime::spawn_blocking(move || {
        rx.recv()
            .map_err(|err| format!("File dialog cancelled unexpectedly: {err}"))
    })
    .await
    .map_err(|err| format!("File dialog task panicked: {err}"))?
}

const MAX_EXTERNAL_URL_LEN: usize = 8192;

pub fn validate_external_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("External URL must not be empty".to_string());
    }
    if trimmed.len() > MAX_EXTERNAL_URL_LEN {
        return Err("External URL exceeds maximum allowed length".to_string());
    }
    if trimmed.chars().any(|ch| ch.is_control()) {
        return Err("External URL must not contain control characters".to_string());
    }
    let lower = trimmed.to_ascii_lowercase();
    if !(lower.starts_with("https://")
        || lower.starts_with("http://")
        || lower.starts_with("mailto:"))
    {
        return Err("Only http://, https://, and mailto: URLs may be opened externally".to_string());
    }
    Ok(trimmed.to_string())
}

/// Opens a validated `http://`, `https://`, or `mailto:` URL in the user's default OS browser
/// (used for extension OAuth flows like Google Antigravity and external documentation links).
#[tauri::command]
pub fn open_external_url(url: String) -> Result<(), String> {
    let validated = validate_external_url(&url)?;

    #[cfg(target_os = "macos")]
    {
        Command::new("open")
            .arg(&validated)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|err| format!("Failed to open URL in macOS browser: {err}"))?;
        return Ok(());
    }

    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        Command::new("powershell.exe")
            .args([
                "-NoProfile",
                "-NonInteractive",
                "-WindowStyle",
                "Hidden",
                "-Command",
                "Start-Process -FilePath $env:GAOLDA_EXTERNAL_URL",
            ])
            .env("GAOLDA_EXTERNAL_URL", &validated)
            .creation_flags(CREATE_NO_WINDOW)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|err| format!("Failed to open URL in Windows browser: {err}"))?;
        return Ok(());
    }

    #[cfg(all(unix, not(target_os = "macos")))]
    {
        Command::new("xdg-open")
            .arg(&validated)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|err| format!("Failed to open URL via xdg-open: {err}"))?;
        return Ok(());
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
    use std::sync::Arc;
    use std::thread;

    #[test]
    fn validates_loopback_hosts_strictly() {
        assert!(validate_loopback_host("127.0.0.1").is_ok());
        assert!(validate_loopback_host("localhost").is_ok());
        assert!(validate_loopback_host("::1").is_ok());

        assert!(validate_loopback_host("0.0.0.0").is_err());
        assert!(validate_loopback_host("example.com").is_err());
        assert!(validate_loopback_host("127.0.0.1.evil.com").is_err());
        assert!(validate_loopback_host("127.0.0.1@evil.com").is_err());
        assert!(validate_loopback_host("").is_err());
    }

    #[test]
    fn validates_external_urls_strictly() {
        assert_eq!(
            validate_external_url(" https://accounts.google.com/o/oauth2/v2/auth?a=1&b=2 ").unwrap(),
            "https://accounts.google.com/o/oauth2/v2/auth?a=1&b=2"
        );
        assert!(validate_external_url("http://127.0.0.1:4321/callback").is_ok());
        assert!(validate_external_url("mailto:dev@example.com").is_ok());

        assert!(validate_external_url("").is_err());
        assert!(validate_external_url("file:///etc/passwd").is_err());
        assert!(validate_external_url("javascript:alert(1)").is_err());
        assert!(validate_external_url("-a Calculator").is_err());
        assert!(validate_external_url("https://example.com/\nfoo").is_err());
    }

    #[test]
    fn parses_camel_and_snake_case_discovery_json_and_rejects_invalid_tokens_or_hosts() {
        let token = "a".repeat(64);
        let camel = format!(
            r#"{{
                "pid": 1234,
                "host": "127.0.0.1",
                "port": 49152,
                "token": "{token}",
                "startedAt": "2026-11-27T00:00:00.000Z",
                "protocolVersion": "1.0"
            }}"#
        );
        let parsed = parse_discovery_json(&camel).expect("camelCase discovery should parse");
        assert_eq!(parsed.pid, 1234);
        assert_eq!(parsed.host, "127.0.0.1");
        assert_eq!(parsed.port, 49152);
        assert_eq!(parsed.token, token);
        assert_eq!(parsed.started_at, "2026-11-27T00:00:00.000Z");
        assert_eq!(parsed.protocol_version, "1.0");

        let snake = format!(
            r#"{{
                "pid": 4321,
                "host": "localhost",
                "port": 49153,
                "token": "{token}",
                "started_at": "2026-11-27T01:00:00.000Z",
                "protocol_version": "1.0"
            }}"#
        );
        let parsed_snake = parse_discovery_json(&snake).expect("snake_case discovery should parse");
        assert_eq!(parsed_snake.pid, 4321);
        assert_eq!(parsed_snake.host, "localhost");

        let short_token = format!(
            r#"{{
                "pid": 1234,
                "host": "127.0.0.1",
                "port": 49152,
                "token": "too-short",
                "startedAt": "2026-11-27T00:00:00.000Z",
                "protocolVersion": "1.0"
            }}"#
        );
        assert!(parse_discovery_json(&short_token).is_err());

        let remote_host = format!(
            r#"{{
                "pid": 1234,
                "host": "192.168.1.50",
                "port": 49152,
                "token": "{token}",
                "startedAt": "2026-11-27T00:00:00.000Z",
                "protocolVersion": "1.0"
            }}"#
        );
        assert!(parse_discovery_json(&remote_host).is_err());
    }

    #[test]
    fn builds_and_parses_http_json_rpc_requests_and_chunked_responses() {
        let token = "b".repeat(64);
        let req = build_http_rpc_request(
            "127.0.0.1",
            49200,
            &token,
            "req-1",
            "ide.ensure",
            &serde_json::json!({ "projectId": "abc1234567890def" }),
        )
        .expect("valid loopback RPC request should build");

        assert!(req.starts_with("POST /rpc HTTP/1.1\r\n"));
        assert!(req.contains(&format!("Authorization: Bearer {token}\r\n")));
        assert!(req.contains("Host: 127.0.0.1:49200\r\n"));
        assert!(req.contains("Content-Type: application/json\r\n"));
        assert!(req.contains("\"method\":\"ide.ensure\""));

        let err_non_loopback = build_http_rpc_request(
            "evil.example",
            49200,
            &token,
            "req-2",
            "ide.status",
            &serde_json::json!({}),
        );
        assert!(err_non_loopback.is_err());

        let ok_http = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"jsonrpc\":\"2.0\",\"id\":\"req-1\",\"result\":{\"state\":\"ready\",\"url\":\"http://127.0.0.1:49200\"}}";
        let res = parse_http_json_rpc_response(ok_http).expect("200 RPC response should parse");
        assert_eq!(res["state"], "ready");
        assert_eq!(res["url"], "http://127.0.0.1:49200");

        let chunk_payload = "{\"jsonrpc\":\"2.0\",\"id\":\"1\",\"result\":{\"state\":\"hibernated\"}}";
        let chunked_http = format!(
            "HTTP/1.1 200 OK\r\nTransfer-Encoding: chunked\r\n\r\n{:x}\r\n{chunk_payload}\r\n0\r\n\r\n",
            chunk_payload.len()
        );
        let chunked_res =
            parse_http_json_rpc_response(&chunked_http).expect("chunked RPC response should parse");
        assert_eq!(chunked_res["state"], "hibernated");

        let rpc_err_http = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\n\r\n{\"jsonrpc\":\"2.0\",\"id\":\"1\",\"error\":{\"code\":-32602,\"message\":\"Invalid params\"}}";
        assert!(parse_http_json_rpc_response(rpc_err_http).is_err());

        let unauthorized_http = "HTTP/1.1 401 Unauthorized\r\n\r\n{\"error\":\"Unauthorized\"}";
        assert!(parse_http_json_rpc_response(unauthorized_http).is_err());
    }

    #[test]
    fn executes_authenticated_loopback_rpc_call_over_tcp_stream() {
        let token = "c".repeat(64);
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind ephemeral loopback port");
        let port = listener.local_addr().expect("read bound port").port();
        let expected_auth = format!("authorization: bearer {token}");

        let server_thread = thread::spawn(move || {
            let (mut socket, _) = listener.accept().expect("accept client");
            let mut buf = [0u8; 4096];
            let n = socket.read(&mut buf).expect("read request bytes");
            let req_text = String::from_utf8_lossy(&buf[..n]).to_string();
            assert!(req_text.to_ascii_lowercase().contains(&expected_auth));
            assert!(req_text.contains("\"method\":\"ide.hibernate\""));

            let reply = "HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nConnection: close\r\n\r\n{\"jsonrpc\":\"2.0\",\"id\":\"tauri-ipc\",\"result\":{\"state\":\"hibernated\",\"url\":null}}";
            socket.write_all(reply.as_bytes()).expect("write HTTP reply");
            socket.flush().expect("flush reply");
        });

        let conn = DaemonConnection {
            pid: std::process::id(),
            host: "127.0.0.1".to_string(),
            port,
            token,
            started_at: "2026-11-27T00:00:00.000Z".to_string(),
            protocol_version: "1.0".to_string(),
        };

        let result = call_daemon_rpc_with_timeout(
            &conn,
            "ide.hibernate",
            serde_json::json!({}),
            Duration::from_secs(3),
        )
        .expect("loopback RPC call should succeed");

        assert_eq!(result["state"], "hibernated");
        server_thread.join().expect("server thread finishes cleanly");
    }

    #[test]
    fn reads_valid_discovery_from_run_dir_only_when_pid_is_alive_tcp_reachable_and_schema_valid() {
        let dir = std::env::temp_dir().join(format!("gaolda-tauri-disc-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp run dir");

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind ephemeral loopback listener");
        let port = listener.local_addr().expect("local addr").port();

        let token = "d".repeat(64);
        let live_json = format!(
            r#"{{
                "pid": {},
                "host": "127.0.0.1",
                "port": {port},
                "token": "{token}",
                "startedAt": "2026-11-27T00:00:00.000Z",
                "protocolVersion": "1.0"
            }}"#,
            std::process::id()
        );
        fs::write(dir.join("daemon.json"), live_json).expect("write live daemon.json");
        let live = read_valid_discovery_in(&dir).expect("current PID + bound TCP discovery should load");
        assert_eq!(live.port, port);

        // PID reuse protection (Chaos C09): alive PID pointing to closed port MUST be rejected
        drop(listener);
        assert!(
            read_valid_discovery_in(&dir).is_none(),
            "alive PID with unreachable TCP port must be treated as stale discovery"
        );

        let invalid_token_json = format!(
            r#"{{
                "pid": {},
                "host": "127.0.0.1",
                "port": {port},
                "token": "short",
                "startedAt": "2026-11-27T00:00:00.000Z",
                "protocolVersion": "1.0"
            }}"#,
            std::process::id()
        );
        fs::write(dir.join("daemon.json"), invalid_token_json).expect("write bad token json");
        assert!(read_valid_discovery_in(&dir).is_none());

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn concurrent_ensure_daemon_connection_spawns_at_most_once() {
        use std::sync::atomic::{AtomicUsize, Ordering};
        use std::sync::{Arc, Barrier};

        let dir = std::env::temp_dir().join(format!("gaolda-tauri-race-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp race dir");

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind ephemeral race listener");
        let port = listener.local_addr().expect("local addr").port();

        let spawn_count = Arc::new(AtomicUsize::new(0));
        let barrier = Arc::new(Barrier::new(2));

        let run_one = |dir: PathBuf, count: Arc<AtomicUsize>, bar: Arc<Barrier>| {
            thread::spawn(move || {
                bar.wait();
                ensure_daemon_connection_with(&dir, |d| {
                    count.fetch_add(1, Ordering::SeqCst);
                    let target = d.to_path_buf();
                    thread::spawn(move || {
                        thread::sleep(Duration::from_millis(120));
                        let token = "e".repeat(64);
                        let payload = format!(
                            r#"{{
                                "pid": {},
                                "host": "127.0.0.1",
                                "port": {port},
                                "token": "{token}",
                                "startedAt": "2026-11-27T00:00:00.000Z",
                                "protocolVersion": "1.0"
                            }}"#,
                            std::process::id()
                        );
                        let _ = fs::write(target.join("daemon.json"), payload);
                    });
                    Ok(None)
                })
            })
        };

        let t1 = run_one(dir.clone(), Arc::clone(&spawn_count), Arc::clone(&barrier));
        let t2 = run_one(dir.clone(), Arc::clone(&spawn_count), Arc::clone(&barrier));

        let r1 = t1.join().expect("thread 1 joins").expect("thread 1 succeeds");
        let r2 = t2.join().expect("thread 2 joins").expect("thread 2 succeeds");

        assert_eq!(r1, r2);
        assert_eq!(spawn_count.load(Ordering::SeqCst), 1);

        drop(listener);
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn decodes_chunked_utf8_character_split_across_chunks_without_failing_or_panicking() {
        let token = "f".repeat(64);
        let listener = TcpListener::bind("127.0.0.1:0").expect("bind ephemeral loopback port");
        let port = listener.local_addr().expect("read bound port").port();

        let json_body = "{\"jsonrpc\":\"2.0\",\"id\":\"tauri-ipc\",\"result\":{\"state\":\"ready\",\"workspacePath\":\"C:/Users/José/Mi Proyecto\"}}";
        let bytes = json_body.as_bytes();
        let e_acute_start = bytes
            .windows(2)
            .position(|w| w == [0xC3, 0xA9])
            .expect("UTF-8 é should be present in test payload");
        let split_at = e_acute_start + 1;
        let chunk1 = &bytes[..split_at];
        let chunk2 = &bytes[split_at..];

        let server_thread = thread::spawn(move || {
            let (mut socket, _) = listener.accept().expect("accept client");
            let mut req_buf = [0u8; 4096];
            let _ = socket.read(&mut req_buf).expect("read request");

            let headers = b"HTTP/1.1 200 OK\r\nContent-Type: application/json; charset=utf-8\r\nTransfer-Encoding: chunked\r\nConnection: close\r\n\r\n";
            socket.write_all(headers).expect("write headers");
            socket
                .write_all(format!("{:x}\r\n", chunk1.len()).as_bytes())
                .expect("write chunk1 len");
            socket.write_all(chunk1).expect("write chunk1 bytes");
            socket.write_all(b"\r\n").expect("write chunk1 crlf");
            socket
                .write_all(format!("{:x}\r\n", chunk2.len()).as_bytes())
                .expect("write chunk2 len");
            socket.write_all(chunk2).expect("write chunk2 bytes");
            socket.write_all(b"\r\n0\r\n\r\n").expect("write final chunk");
            socket.flush().expect("flush reply");
        });

        let conn = DaemonConnection {
            pid: std::process::id(),
            host: "127.0.0.1".to_string(),
            port,
            token,
            started_at: "2026-11-27T00:00:00.000Z".to_string(),
            protocol_version: "1.0".to_string(),
        };

        let result = call_daemon_rpc_with_timeout(
            &conn,
            "ide.status",
            serde_json::json!({}),
            Duration::from_secs(3),
        )
        .expect("split UTF-8 chunked RPC call should decode cleanly");

        assert_eq!(result["workspacePath"], "C:/Users/José/Mi Proyecto");
        server_thread.join().expect("server thread joins cleanly");
    }

    #[test]
    fn resolves_home_dir_with_platform_precedence() {
        // Windows: USERPROFILE -> HOMEDRIVE+HOMEPATH -> HOME
        assert_eq!(
            resolve_home_dir_from_env(
                true,
                Some("C:\\Users\\WinProfile"),
                Some("D:"),
                Some("\\Users\\DrivePath"),
                Some("/home/unix"),
            ),
            Some(PathBuf::from("C:\\Users\\WinProfile"))
        );
        assert_eq!(
            resolve_home_dir_from_env(
                true,
                Some("   "),
                Some("D:"),
                Some("\\Users\\DrivePath"),
                Some("/home/unix"),
            ),
            Some(PathBuf::from("D:\\Users\\DrivePath"))
        );
        assert_eq!(
            resolve_home_dir_from_env(true, None, None, Some("\\Users\\Only"), Some("C:\\Fallback")),
            Some(PathBuf::from("C:\\Fallback"))
        );

        // Unix: HOME -> USERPROFILE
        assert_eq!(
            resolve_home_dir_from_env(
                false,
                Some("/Users/winprofile"),
                Some("C:"),
                Some("/ignored"),
                Some("/Users/jesus"),
            ),
            Some(PathBuf::from("/Users/jesus"))
        );
        assert_eq!(
            resolve_home_dir_from_env(false, Some("/Users/fallback"), None, None, None),
            Some(PathBuf::from("/Users/fallback"))
        );
        assert_eq!(
            resolve_home_dir_from_env(false, Some(""), Some("C:"), Some("/x"), Some("   ")),
            None
        );
    }

    #[test]
    fn resolves_node_executable_with_env_override_path_and_macos_linux_fallbacks() {
        use std::collections::HashSet;

        let make_exists = |paths: &[&str]| {
            let set: HashSet<PathBuf> = paths.iter().map(PathBuf::from).collect();
            move |p: &Path| set.contains(p)
        };

        // 1. Explicit GAOLDA_NODE_BIN override always wins
        let resolved_override = resolve_node_executable_with(
            Some("  /custom/bin/node24  "),
            Some("/usr/bin"),
            Some(Path::new("/Applications/Gaolda IDE.app/Contents/MacOS")),
            false,
            make_exists(&["/opt/homebrew/bin/node"]),
        );
        assert_eq!(resolved_override, "/custom/bin/node24");

        // 2. Bundled sidecar next to exe wins over PATH/system when present (M4 readiness)
        let resolved_bundled = resolve_node_executable_with(
            None,
            Some("/usr/local/bin"),
            Some(Path::new("/Applications/Gaolda IDE.app/Contents/MacOS")),
            false,
            make_exists(&[
                "/Applications/Gaolda IDE.app/Contents/MacOS/node",
                "/usr/local/bin/node",
            ]),
        );
        assert_eq!(
            PathBuf::from(&resolved_bundled),
            PathBuf::from("/Applications/Gaolda IDE.app/Contents/MacOS/node")
        );

        // 3. Active node on $PATH wins over standard fallbacks when present
        let resolved_path = resolve_node_executable_with(
            None,
            Some("/Users/dev/.nvm/versions/node/v24.0.0/bin:/usr/bin"),
            None,
            false,
            make_exists(&[
                "/Users/dev/.nvm/versions/node/v24.0.0/bin/node",
                "/opt/homebrew/bin/node",
            ]),
        );
        assert_eq!(
            PathBuf::from(&resolved_path),
            PathBuf::from("/Users/dev/.nvm/versions/node/v24.0.0/bin/node")
        );

        // 4. GUI macOS/Linux launch with minimal $PATH (/usr/bin:/bin) falls back to /opt/homebrew/bin/node then /usr/local/bin/node
        let resolved_homebrew = resolve_node_executable_with(
            None,
            Some("/usr/bin:/bin:/usr/sbin:/sbin"),
            None,
            false,
            make_exists(&["/opt/homebrew/bin/node", "/usr/local/bin/node"]),
        );
        assert_eq!(resolved_homebrew, "/opt/homebrew/bin/node");

        let resolved_usr_local = resolve_node_executable_with(
            None,
            Some("/usr/bin:/bin"),
            None,
            false,
            make_exists(&["/usr/local/bin/node"]),
        );
        assert_eq!(resolved_usr_local, "/usr/local/bin/node");

        // 5. Final fallback when nothing exists
        let resolved_fallback = resolve_node_executable_with(
            None,
            Some("/usr/bin"),
            None,
            false,
            make_exists(&[]),
        );
        assert_eq!(resolved_fallback, "node");
    }

    #[test]
    fn finds_daemon_entrypoint_in_bundled_resources_and_workspace_ancestors() {
        let base = std::env::temp_dir().join(format!("gaolda-tauri-res-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);

        // Bundled macOS Contents/Resources layout
        let mac_exe_dir = base.join("app/Contents/MacOS");
        let mac_res_entry = base.join("app/Contents/Resources/packages/daemon/dist/index.js");
        fs::create_dir_all(&mac_exe_dir).expect("create mac exe dir");
        fs::create_dir_all(mac_res_entry.parent().unwrap()).expect("create mac res dir");
        fs::write(&mac_res_entry, "// bundled daemon").expect("write bundled daemon");

        // Also create a workspace ancestor elsewhere so bundled resources are verified to take priority
        let ws_root = base.join("ws");
        let ws_entry = ws_root.join("packages/daemon/dist/index.js");
        fs::create_dir_all(ws_entry.parent().unwrap()).expect("create ws daemon dir");
        fs::write(&ws_entry, "// workspace daemon").expect("write ws daemon");

        let found_bundled =
            find_daemon_entrypoint_with(Some(&mac_exe_dir), &[ws_root.clone()]);
        assert_eq!(found_bundled, Some(mac_res_entry));

        // When no bundled resource exists near exe_dir, falls back to workspace ancestors
        let dev_exe_dir = base.join("ws/apps/desktop/src-tauri/target/debug");
        fs::create_dir_all(&dev_exe_dir).expect("create dev exe dir");
        let found_ws = find_daemon_entrypoint_with(Some(&dev_exe_dir), &[dev_exe_dir.clone()]);
        assert_eq!(found_ws, Some(ws_entry));

        let _ = fs::remove_dir_all(&base);
    }

    #[cfg(unix)]
    #[test]
    fn reaps_spawned_daemon_child_process_without_leaving_zombie() {
        let dir = std::env::temp_dir().join(format!("gaolda-tauri-reap-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp reap dir");

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind ephemeral reap listener");
        let port = listener.local_addr().expect("local addr").port();

        let stop_marker = dir.join("exit.flag");
        let marker_arg = stop_marker.to_string_lossy().to_string();

        let conn = ensure_daemon_connection_with(&dir, |d| {
            let child = Command::new("/bin/sh")
                .args([
                    "-c",
                    "while [ ! -f \"$1\" ]; do sleep 0.02; done",
                    "sh",
                    &marker_arg,
                ])
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|err| format!("Failed to spawn test child: {err}"))?;

            let token = "z".repeat(64);
            let payload = format!(
                r#"{{
                    "pid": {},
                    "host": "127.0.0.1",
                    "port": {port},
                    "token": "{token}",
                    "startedAt": "2026-11-27T00:00:00.000Z",
                    "protocolVersion": "1.0"
                }}"#,
                child.id()
            );
            fs::write(d.join("daemon.json"), payload).expect("write daemon.json");
            Ok(Some(child))
        })
        .expect("ensure_daemon_connection_with should succeed");

        assert!(is_pid_alive(conn.pid));

        // Allow child to exit cleanly, then assert reaper thread reaps it so it does not stay a zombie
        fs::write(&stop_marker, "bye").expect("create stop marker");

        let wait_deadline = Instant::now() + Duration::from_secs(2);
        while Instant::now() < wait_deadline && is_pid_alive(conn.pid) {
            thread::sleep(Duration::from_millis(25));
        }

        let alive_after_exit = is_pid_alive(conn.pid);
        let discovery_after_exit = read_valid_discovery_in(&dir);
        drop(listener);
        let _ = fs::remove_dir_all(&dir);

        assert!(
            !alive_after_exit,
            "Spawned daemon child PID {} stayed alive/zombie after exit",
            conn.pid
        );
        assert!(discovery_after_exit.is_none());
    }

    #[cfg(unix)]
    #[test]
    fn kills_spawned_child_on_timeout_without_leaking_orphan() {
        let dir = std::env::temp_dir().join(format!("gaolda-tauri-timeout-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp timeout dir");

        let spawned_pid = Arc::new(std::sync::atomic::AtomicU32::new(0));
        let pid_capture = Arc::clone(&spawned_pid);

        let err = ensure_daemon_connection_with_timeout(&dir, Duration::from_millis(200), |_| {
            let child = Command::new("/bin/sleep")
                .arg("30")
                .stdin(Stdio::null())
                .stdout(Stdio::null())
                .stderr(Stdio::null())
                .spawn()
                .map_err(|e| format!("Failed to spawn sleep helper: {e}"))?;
            pid_capture.store(child.id(), std::sync::atomic::Ordering::SeqCst);
            Ok(Some(child))
        })
        .expect_err("hanging daemon child must time out");

        assert!(err.contains("Timed out waiting for gaolda-daemon discovery"));
        let pid = spawned_pid.load(std::sync::atomic::Ordering::SeqCst);
        assert!(pid > 0);
        assert!(
            !is_pid_alive(pid),
            "Timed-out child PID {pid} must be terminated and reaped, not leaked"
        );
        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn computes_adaptive_window_size_across_all_monitor_resolutions() {
        // 800x600 small display: clamps cleanly to min bounds without exceeding work area
        let (w800, h600) = compute_adaptive_window_size(800.0, 600.0, 720.0, 520.0);
        assert!((w800 - 720.0).abs() <= 1.0 && w800 <= 800.0);
        assert!((h600 - 520.0).abs() <= 1.0 && h600 <= 600.0);

        // 1280x720 (13" laptop / 720p): ~88% x ~86%
        let (w1280, h720) = compute_adaptive_window_size(1280.0, 720.0, 720.0, 520.0);
        assert_eq!(w1280, 1126.0);
        assert_eq!(h720, 619.0);
        assert!(w1280 <= 1280.0 && h720 <= 720.0);

        // 1440x900 (MacBook Air logical work area)
        let (w1440, h900) = compute_adaptive_window_size(1440.0, 900.0, 720.0, 520.0);
        assert_eq!(w1440, 1267.0);
        assert_eq!(h900, 774.0);

        // 1920x1080 (Full HD)
        let (w1920, h1080) = compute_adaptive_window_size(1920.0, 1080.0, 720.0, 520.0);
        assert_eq!(w1920, 1690.0);
        assert_eq!(h1080, 929.0);

        // 3840x2160 (4K UHD @1.0x)
        let (w3840, h2160) = compute_adaptive_window_size(3840.0, 2160.0, 720.0, 520.0);
        assert_eq!(w3840, 3379.0);
        assert_eq!(h2160, 1858.0);

        // Tiny sub-minimum display (640x480): never exceeds monitor work area
        let (w640, h480) = compute_adaptive_window_size(640.0, 480.0, 720.0, 520.0);
        assert_eq!(w640, 640.0);
        assert_eq!(h480, 480.0);
    }

    #[test]
    fn computes_centered_adaptive_window_geometry_for_hidpi_monitors() {
        // Retina MacBook Air: 2880x1800 physical at 2.0 scale with 50px physical menu bar offset
        let geom = compute_adaptive_window_geometry(0, 50, 2880, 1750, 2.0, 720.0, 520.0);
        assert_eq!(geom.logical_width, 1267.0);
        assert_eq!(geom.logical_height, 753.0);
        assert!(geom.physical_x >= 0);
        assert!(geom.physical_y >= 50);
        assert!(geom.physical_x + (geom.logical_width * 2.0) as i32 <= 2880);
        assert!(geom.physical_y + (geom.logical_height * 2.0) as i32 <= 50 + 1750);

        // 4K 3840x2160 @2.0 -> 1920x1080 logical
        let geom_4k_2x = compute_adaptive_window_geometry(0, 0, 3840, 2160, 2.0, 720.0, 520.0);
        assert_eq!(geom_4k_2x.logical_width, 1690.0);
        assert_eq!(geom_4k_2x.logical_height, 929.0);

        // Invalid scale_factor falls back cleanly to 1.0
        let geom_bad_scale = compute_adaptive_window_geometry(0, 0, 1280, 720, 0.0, 720.0, 520.0);
        assert_eq!(geom_bad_scale.logical_width, 1126.0);
        assert_eq!(geom_bad_scale.logical_height, 619.0);
    }

    #[test]
    fn prefers_tauri_resource_dir_over_exe_and_workspace_paths() {
        let base =
            std::env::temp_dir().join(format!("gaolda-tauri-resdir-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);

        // Simulate AppImage / Linux deb where Tauri resource_dir differs from standard exe_dir parent
        let custom_res_dir = base.join("appimage_mount/usr/share/gaolda-ide");
        let bundled_entry = custom_res_dir.join("daemon/dist/index.js");
        fs::create_dir_all(bundled_entry.parent().unwrap()).expect("create res dir");
        fs::write(&bundled_entry, "// bundled").expect("write bundled");

        let fake_exe_dir = base.join("appimage_mount/usr/bin");
        fs::create_dir_all(&fake_exe_dir).expect("create exe dir");

        let ws_root = base.join("repo");
        let ws_entry = ws_root.join("packages/daemon/dist/index.js");
        fs::create_dir_all(ws_entry.parent().unwrap()).expect("create ws dir");
        fs::write(&ws_entry, "// ws").expect("write ws");

        let resolved = find_daemon_entrypoint_with_resources(
            Some(&custom_res_dir),
            Some(&fake_exe_dir),
            &[ws_root],
        );
        assert_eq!(resolved, Some(bundled_entry));

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn finds_daemon_under_tauri_resources_prefix() {
        let base =
            std::env::temp_dir().join(format!("gaolda-tauri-resprefix-{}", std::process::id()));
        let _ = fs::remove_dir_all(&base);

        // Tauri preserves the configured `resources/` prefix when bundling,
        // so `resources/daemon/dist/index.js` lands at `$RESOURCE/resources/daemon/...`.
        let res_dir = base.join("Contents/Resources");
        let bundled_entry = res_dir.join("resources/daemon/dist/index.js");
        fs::create_dir_all(bundled_entry.parent().unwrap()).expect("create res dir");
        fs::write(&bundled_entry, "// bundled").expect("write bundled");

        let exe_dir = base.join("Contents/MacOS");
        fs::create_dir_all(&exe_dir).expect("create exe dir");

        let resolved =
            find_daemon_entrypoint_with_resources(Some(&res_dir), Some(&exe_dir), &[]);
        assert_eq!(resolved, Some(bundled_entry));

        let _ = fs::remove_dir_all(&base);
    }

    #[test]
    fn strips_windows_verbatim_unc_prefix_from_resource_dir() {
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new(r"\\?\C:\Users\Hp\AppData\Local\Gaolda IDE")),
            PathBuf::from(r"C:\Users\Hp\AppData\Local\Gaolda IDE")
        );
        assert_eq!(
            strip_windows_verbatim_prefix(Path::new(r"\\?\UNC\server\share\Gaolda IDE")),
            PathBuf::from(r"\\server\share\Gaolda IDE")
        );
    }

    #[test]
    fn resolves_nvm_volta_mise_asdf_and_fnm_node_managers_on_unix() {
        use std::collections::HashSet;

        let home = Path::new("/Users/dev");
        let exists_set = |paths: &[&str]| {
            let set: HashSet<PathBuf> = paths.iter().map(PathBuf::from).collect();
            move |p: &Path| set.contains(p)
        };

        // Prefers highest nvm semver version when Volta/mise/asdf absent
        let resolved_nvm = resolve_node_executable_with_home(
            None,
            Some("/usr/bin:/bin"),
            None,
            Some(home),
            false,
            exists_set(&[
                "/Users/dev/.nvm/versions/node/v20.11.0/bin/node",
                "/Users/dev/.nvm/versions/node/v24.3.0/bin/node",
            ]),
            |_| vec!["v20.11.0".to_string(), "v24.3.0".to_string()],
        );
        assert_eq!(
            PathBuf::from(&resolved_nvm),
            PathBuf::from("/Users/dev/.nvm/versions/node/v24.3.0/bin/node")
        );

        // Volta shim takes priority over nvm/fnm
        let resolved_volta = resolve_node_executable_with_home(
            None,
            Some("/usr/bin:/bin"),
            None,
            Some(home),
            false,
            exists_set(&["/Users/dev/.volta/bin/node"]),
            |_| Vec::new(),
        );
        assert_eq!(
            PathBuf::from(&resolved_volta),
            PathBuf::from("/Users/dev/.volta/bin/node")
        );

        // fnm default alias fallback
        let resolved_fnm = resolve_node_executable_with_home(
            None,
            Some("/usr/bin:/bin"),
            None,
            Some(home),
            false,
            exists_set(&["/Users/dev/.fnm/aliases/default/bin/node"]),
            |_| Vec::new(),
        );
        assert_eq!(
            PathBuf::from(&resolved_fnm),
            PathBuf::from("/Users/dev/.fnm/aliases/default/bin/node")
        );
    }

    #[test]
    fn rotates_daemon_stderr_log_and_enforces_private_permissions() {
        let dir = std::env::temp_dir().join(format!("gaolda-tauri-logrot-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        prepare_secure_run_dir(&dir).expect("prepare secure run dir");

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let dir_mode = fs::metadata(&dir).expect("dir meta").permissions().mode() & 0o777;
            assert_eq!(dir_mode, 0o700);
        }

        let log_path = dir.join(DAEMON_STDERR_LOG_FILE);
        fs::write(&log_path, vec![b'x'; 256]).expect("seed oversized log");

        let mut rotated_file = open_daemon_stderr_log_with_limit(&dir, 128).expect("rotate log");
        writeln!(rotated_file, "fresh-line").expect("write fresh line");
        drop(rotated_file);

        let rotated_path = dir.join(DAEMON_STDERR_LOG_ROTATED_FILE);
        assert!(rotated_path.is_file(), "previous log should be rotated to .1");
        assert_eq!(fs::metadata(&rotated_path).expect("rot meta").len(), 256);
        assert!(fs::read_to_string(&log_path).expect("read new log").contains("fresh-line"));

        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let file_mode = fs::metadata(&log_path).expect("log meta").permissions().mode() & 0o777;
            assert_eq!(file_mode, 0o600);
        }

        let _ = fs::remove_dir_all(&dir);
    }

    #[cfg(unix)]
    #[test]
    fn shutdown_daemon_falls_back_to_sigterm_and_cleans_discovery() {
        use std::os::unix::process::CommandExt;

        let dir = std::env::temp_dir().join(format!("gaolda-tauri-shut-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create shut dir");

        let listener = TcpListener::bind("127.0.0.1:0").expect("bind dummy listener");
        let port = listener.local_addr().expect("addr").port();

        let mut child = Command::new("/bin/sleep")
            .arg("30")
            .process_group(0)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .expect("spawn sleep child");
        let pid = child.id();

        let token = "9".repeat(64);
        fs::write(
            dir.join(DAEMON_DISCOVERY_FILE),
            format!(
                r#"{{"pid":{pid},"host":"127.0.0.1","port":{port},"token":"{token}","startedAt":"2026-11-27T00:00:00.000Z","protocolVersion":"1.0"}}"#
            ),
        )
        .expect("write discovery");

        shutdown_daemon_in_with_timeouts(
            &dir,
            Duration::from_millis(80),
            Duration::from_millis(80),
            Duration::from_millis(500),
        );

        let _ = child.wait();
        assert!(!is_pid_alive(pid), "daemon child must be terminated by fallback");
        assert!(!dir.join(DAEMON_DISCOVERY_FILE).exists(), "daemon.json must be removed");

        drop(listener);
        let _ = fs::remove_dir_all(&dir);
    }
}
