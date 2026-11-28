use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{Read, Write};
use std::net::{TcpStream, ToSocketAddrs};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::mpsc;
use std::time::{Duration, Instant};
use tauri_plugin_dialog::DialogExt;

const DAEMON_DISCOVERY_FILE: &str = "daemon.json";
const DAEMON_POLL_TIMEOUT_MS: u64 = 3_000;
const DAEMON_POLL_INTERVAL_MS: u64 = 50;
const RPC_CONNECT_TIMEOUT_SECS: u64 = 3;
const RPC_ENSURE_TIMEOUT_SECS: u64 = 35;
const RPC_DEFAULT_TIMEOUT_SECS: u64 = 5;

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

pub fn resolve_run_dir() -> Result<PathBuf, String> {
    if let Ok(override_dir) = std::env::var("GAOLDA_RUN_DIR") {
        let trimmed = override_dir.trim();
        if !trimmed.is_empty() {
            return Ok(PathBuf::from(trimmed));
        }
    }

    let home = std::env::var("HOME")
        .or_else(|_| std::env::var("USERPROFILE"))
        .map_err(|_| "Could not determine user home directory for ~/.gaolda/run".to_string())?;
    let trimmed_home = home.trim();
    if trimmed_home.is_empty() {
        return Err("User home directory environment variable is empty".to_string());
    }
    Ok(PathBuf::from(trimmed_home).join(".gaolda").join("run"))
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
    if pid == 0 {
        return false;
    }
    let filter = format!("PID eq {pid}");
    match Command::new("tasklist")
        .args(["/FI", &filter, "/FO", "CSV", "/NH"])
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

pub fn read_valid_discovery_in(run_dir: &Path) -> Option<DaemonConnection> {
    let discovery_path = run_dir.join(DAEMON_DISCOVERY_FILE);
    let raw = fs::read_to_string(discovery_path).ok()?;
    let conn = parse_discovery_json(&raw).ok()?;
    if is_pid_alive(conn.pid) {
        Some(conn)
    } else {
        None
    }
}

fn find_workspace_daemon_entrypoint() -> Option<PathBuf> {
    let mut candidates = Vec::new();
    if let Ok(cwd) = std::env::current_dir() {
        candidates.push(cwd);
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            candidates.push(parent.to_path_buf());
        }
    }
    if let Some(manifest_dir) = option_env!("CARGO_MANIFEST_DIR") {
        candidates.push(PathBuf::from(manifest_dir));
    }

    for base in candidates {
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
            "node".to_string(),
            vec![
                entrypoint.to_string_lossy().to_string(),
                "--run-dir".to_string(),
                run_dir_str,
            ],
        );
    }

    (
        "gaolda-daemon".to_string(),
        vec!["--run-dir".to_string(), run_dir_str],
    )
}

pub fn ensure_daemon_connection_in(run_dir: &Path) -> Result<DaemonConnection, String> {
    if let Some(existing) = read_valid_discovery_in(run_dir) {
        return Ok(existing);
    }

    fs::create_dir_all(run_dir)
        .map_err(|err| format!("Failed to prepare run dir {}: {err}", run_dir.display()))?;

    let (program, args) = resolve_daemon_command(run_dir);
    let mut cmd = Command::new(&program);
    cmd.args(&args)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }

    let mut child = cmd
        .spawn()
        .map_err(|err| format!("Failed to spawn gaolda-daemon ({program}): {err}"))?;

    let deadline = Instant::now() + Duration::from_millis(DAEMON_POLL_TIMEOUT_MS);
    loop {
        if let Some(conn) = read_valid_discovery_in(run_dir) {
            return Ok(conn);
        }

        match child.try_wait() {
            Ok(Some(status)) => {
                if let Some(conn) = read_valid_discovery_in(run_dir) {
                    return Ok(conn);
                }
                return Err(format!(
                    "gaolda-daemon exited before publishing daemon.json (status: {status})"
                ));
            }
            Ok(None) => {}
            Err(err) => {
                return Err(format!("Failed polling gaolda-daemon process: {err}"));
            }
        }

        if Instant::now() >= deadline {
            return Err(format!(
                "Timed out waiting for gaolda-daemon discovery in {} after {}ms",
                run_dir.display(),
                DAEMON_POLL_TIMEOUT_MS
            ));
        }

        std::thread::sleep(Duration::from_millis(DAEMON_POLL_INTERVAL_MS));
    }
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

fn decode_chunked_body(raw: &str) -> Result<String, String> {
    let mut cursor = raw;
    let mut out = String::new();

    loop {
        let Some((size_line, rest)) = cursor.split_once("\r\n") else {
            return Err("Malformed chunked HTTP response: missing chunk size line".to_string());
        };
        let hex_part = size_line.split(';').next().unwrap_or("").trim();
        let chunk_len = usize::from_str_radix(hex_part, 16)
            .map_err(|err| format!("Invalid HTTP chunk size \"{hex_part}\": {err}"))?;
        if chunk_len == 0 {
            return Ok(out);
        }
        if rest.len() < chunk_len + 2 {
            return Err("Truncated chunked HTTP response body".to_string());
        }
        let (chunk_data, after_chunk) = rest.split_at(chunk_len);
        out.push_str(chunk_data);
        if !after_chunk.starts_with("\r\n") {
            return Err("Malformed chunked HTTP response: missing CRLF terminator".to_string());
        }
        cursor = &after_chunk[2..];
    }
}

pub fn parse_http_json_rpc_response(raw_response: &str) -> Result<serde_json::Value, String> {
    let (head, raw_body) = if let Some(parts) = raw_response.split_once("\r\n\r\n") {
        parts
    } else if let Some(parts) = raw_response.split_once("\n\n") {
        parts
    } else {
        return Err("Malformed HTTP response from gaolda-daemon: missing header separator".to_string());
    };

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

    let body = if is_chunked {
        decode_chunked_body(raw_body)?
    } else {
        raw_body.to_string()
    };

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

    let mut raw_response = String::new();
    stream
        .read_to_string(&mut raw_response)
        .map_err(|err| format!("Failed reading RPC response from gaolda-daemon: {err}"))?;

    parse_http_json_rpc_response(&raw_response)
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
pub async fn ensure_ide_host(
    project_id: Option<String>,
    workspace_path: Option<String>,
) -> Result<serde_json::Value, String> {
    let mut params = serde_json::Map::new();
    if let Some(pid) = project_id {
        let trimmed = pid.trim();
        if !trimmed.is_empty() {
            params.insert(
                "projectId".to_string(),
                serde_json::Value::String(trimmed.to_string()),
            );
        }
    }
    if let Some(path) = workspace_path {
        let trimmed = path.trim();
        if !trimmed.is_empty() {
            params.insert(
                "workspacePath".to_string(),
                serde_json::Value::String(trimmed.to_string()),
            );
        }
    }
    if params.is_empty() {
        return Err("ensure_ide_host requires either project_id or workspace_path".to_string());
    }

    tauri::async_runtime::spawn_blocking(move || {
        let run_dir = resolve_run_dir()?;
        let conn = ensure_daemon_connection_in(&run_dir)?;
        call_daemon_rpc_with_timeout(
            &conn,
            "ide.ensure",
            serde_json::Value::Object(params),
            Duration::from_secs(RPC_ENSURE_TIMEOUT_SECS),
        )
    })
    .await
    .map_err(|err| format!("ensure_ide_host task panicked: {err}"))?
}

#[tauri::command]
pub async fn hibernate_ide_host() -> Result<serde_json::Value, String> {
    tauri::async_runtime::spawn_blocking(|| {
        let run_dir = resolve_run_dir()?;
        let conn = ensure_daemon_connection_in(&run_dir)?;
        call_daemon_rpc_with_timeout(
            &conn,
            "ide.hibernate",
            serde_json::json!({}),
            Duration::from_secs(RPC_DEFAULT_TIMEOUT_SECS),
        )
    })
    .await
    .map_err(|err| format!("hibernate_ide_host task panicked: {err}"))?
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::net::TcpListener;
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
    fn reads_valid_discovery_from_run_dir_only_when_pid_is_alive_and_schema_valid() {
        let dir = std::env::temp_dir().join(format!("gaolda-tauri-disc-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        fs::create_dir_all(&dir).expect("create temp run dir");

        let token = "d".repeat(64);
        let live_json = format!(
            r#"{{
                "pid": {},
                "host": "127.0.0.1",
                "port": 49444,
                "token": "{token}",
                "startedAt": "2026-11-27T00:00:00.000Z",
                "protocolVersion": "1.0"
            }}"#,
            std::process::id()
        );
        fs::write(dir.join("daemon.json"), live_json).expect("write live daemon.json");
        let live = read_valid_discovery_in(&dir).expect("current PID discovery should load");
        assert_eq!(live.port, 49444);

        let invalid_token_json = format!(
            r#"{{
                "pid": {},
                "host": "127.0.0.1",
                "port": 49444,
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
}
