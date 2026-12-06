use portable_pty::{native_pty_system, Child, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::io::{Read, Write};
use std::sync::{Arc, Mutex, OnceLock};
use tauri::{AppHandle, Emitter};

const MAX_RING_BUFFER_BYTES: usize = 256 * 1024;
const MIN_COLS: u16 = 20;
const MAX_COLS: u16 = 400;
const MIN_ROWS: u16 = 5;
const MAX_ROWS: u16 = 200;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PtySpawnRequest {
    pub session_id: String,
    pub command: String,
    #[serde(default)]
    pub args: Vec<String>,
    pub cwd: Option<String>,
    #[serde(default)]
    pub env: HashMap<String, String>,
    pub cols: Option<u16>,
    pub rows: Option<u16>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PtySessionInfo {
    pub session_id: String,
    pub command: String,
    pub cwd: Option<String>,
    pub cols: u16,
    pub rows: u16,
    pub alive: bool,
    pub exit_code: Option<i32>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PtyDataEvent {
    session_id: String,
    chunk: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct PtyExitEvent {
    session_id: String,
    exit_code: Option<i32>,
}

struct LivePtySession {
    info: PtySessionInfo,
    master: Box<dyn MasterPty + Send>,
    writer: Box<dyn Write + Send>,
    child: Box<dyn Child + Send + Sync>,
    ring: Arc<Mutex<VecDeque<u8>>>,
}

static PTY_REGISTRY: OnceLock<Mutex<HashMap<String, LivePtySession>>> = OnceLock::new();

fn registry() -> &'static Mutex<HashMap<String, LivePtySession>> {
    PTY_REGISTRY.get_or_init(|| Mutex::new(HashMap::new()))
}

fn clamp_size(cols: Option<u16>, rows: Option<u16>) -> PtySize {
    PtySize {
        cols: cols.unwrap_or(120).clamp(MIN_COLS, MAX_COLS),
        rows: rows.unwrap_or(32).clamp(MIN_ROWS, MAX_ROWS),
        pixel_width: 0,
        pixel_height: 0,
    }
}

fn append_ring(ring: &Arc<Mutex<VecDeque<u8>>>, bytes: &[u8]) {
    if let Ok(mut buf) = ring.lock() {
        for &b in bytes {
            if buf.len() >= MAX_RING_BUFFER_BYTES {
                buf.pop_front();
            }
            buf.push_back(b);
        }
    }
}

fn read_ring_utf8(ring: &Arc<Mutex<VecDeque<u8>>>) -> String {
    if let Ok(buf) = ring.lock() {
        let bytes: Vec<u8> = buf.iter().copied().collect();
        String::from_utf8_lossy(&bytes).into_owned()
    } else {
        String::new()
    }
}

fn spawn_internal(
    req: PtySpawnRequest,
    app_handle: Option<AppHandle>,
) -> Result<PtySessionInfo, String> {
    let session_id = req.session_id.trim().to_string();
    if session_id.is_empty() {
        return Err("sessionId must not be blank".to_string());
    }
    let command = req.command.trim().to_string();
    if command.is_empty() {
        return Err("command must not be blank".to_string());
    }

    let size = clamp_size(req.cols, req.rows);
    let pty_system = native_pty_system();
    let pair = pty_system
        .openpty(size)
        .map_err(|e| format!("Failed to allocate native PTY: {e}"))?;

    let mut cmd = CommandBuilder::new(&command);
    for arg in &req.args {
        cmd.arg(arg);
    }
    if let Some(ref dir) = req.cwd {
        if !dir.trim().is_empty() {
            cmd.cwd(dir);
        }
    }
    cmd.env("TERM", "xterm-256color");
    cmd.env("COLORTERM", "truecolor");
    for (k, v) in &req.env {
        cmd.env(k, v);
    }

    let child = pair
        .slave
        .spawn_command(cmd)
        .map_err(|e| format!("Failed to spawn '{command}' in native PTY: {e}"))?;
    drop(pair.slave);

    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|e| format!("Failed to clone PTY reader: {e}"))?;
    let writer = pair
        .master
        .take_writer()
        .map_err(|e| format!("Failed to acquire PTY writer: {e}"))?;

    let info = PtySessionInfo {
        session_id: session_id.clone(),
        command,
        cwd: req.cwd,
        cols: size.cols,
        rows: size.rows,
        alive: true,
        exit_code: None,
    };

    let ring = Arc::new(Mutex::new(VecDeque::with_capacity(8192)));
    let ring_clone = Arc::clone(&ring);
    let sid_clone = session_id.clone();

    {
        let mut map = registry()
            .lock()
            .map_err(|_| "PTY registry lock poisoned".to_string())?;
        if let Some(mut existing) = map.remove(&session_id) {
            let _ = existing.child.kill();
            let _ = existing.child.wait();
        }
        map.insert(
            session_id,
            LivePtySession {
                info: info.clone(),
                master: pair.master,
                writer,
                child,
                ring,
            },
        );
    }

    std::thread::Builder::new()
        .name(format!("gaolda-pty-{}", &sid_clone))
        .spawn(move || {
            let mut buf = [0u8; 4096];
            loop {
                match reader.read(&mut buf) {
                    Ok(0) => break,
                    Ok(n) => {
                        let slice = &buf[..n];
                        append_ring(&ring_clone, slice);
                        if let Some(ref app) = app_handle {
                            let chunk = String::from_utf8_lossy(slice).into_owned();
                            let _ = app.emit(
                                "gaolda:pty-data",
                                PtyDataEvent {
                                    session_id: sid_clone.clone(),
                                    chunk,
                                },
                            );
                        }
                    }
                    Err(_) => break,
                }
            }

            let mut exit_code: Option<i32> = None;
            if let Ok(mut map) = registry().lock() {
                if let Some(entry) = map.get_mut(&sid_clone) {
                    if let Ok(Some(status)) = entry.child.try_wait() {
                        exit_code = Some(status.exit_code() as i32);
                    }
                    entry.info.alive = false;
                    entry.info.exit_code = exit_code;
                }
            }

            if let Some(ref app) = app_handle {
                let _ = app.emit(
                    "gaolda:pty-exit",
                    PtyExitEvent {
                        session_id: sid_clone,
                        exit_code,
                    },
                );
            }
        })
        .map_err(|e| format!("Failed to start PTY reader thread: {e}"))?;

    Ok(info)
}

#[tauri::command]
pub fn pty_spawn(app: AppHandle, req: PtySpawnRequest) -> Result<PtySessionInfo, String> {
    spawn_internal(req, Some(app))
}

#[tauri::command]
pub fn pty_write(session_id: String, data: String) -> Result<bool, String> {
    let mut map = registry()
        .lock()
        .map_err(|_| "PTY registry lock poisoned".to_string())?;
    let Some(entry) = map.get_mut(&session_id) else {
        return Ok(false);
    };
    entry
        .writer
        .write_all(data.as_bytes())
        .map_err(|e| format!("Failed to write to PTY '{session_id}': {e}"))?;
    let _ = entry.writer.flush();
    Ok(true)
}

#[tauri::command]
pub fn pty_resize(session_id: String, cols: u16, rows: u16) -> Result<bool, String> {
    let size = clamp_size(Some(cols), Some(rows));
    let mut map = registry()
        .lock()
        .map_err(|_| "PTY registry lock poisoned".to_string())?;
    let Some(entry) = map.get_mut(&session_id) else {
        return Ok(false);
    };
    entry
        .master
        .resize(size)
        .map_err(|e| format!("Failed to resize PTY '{session_id}': {e}"))?;
    entry.info.cols = size.cols;
    entry.info.rows = size.rows;
    Ok(true)
}

#[tauri::command]
pub fn pty_buffer(session_id: String) -> Result<String, String> {
    let map = registry()
        .lock()
        .map_err(|_| "PTY registry lock poisoned".to_string())?;
    let Some(entry) = map.get(&session_id) else {
        return Ok(String::new());
    };
    Ok(read_ring_utf8(&entry.ring))
}

#[tauri::command]
pub fn pty_list() -> Result<Vec<PtySessionInfo>, String> {
    let map = registry()
        .lock()
        .map_err(|_| "PTY registry lock poisoned".to_string())?;
    Ok(map.values().map(|e| e.info.clone()).collect())
}

#[tauri::command]
pub fn pty_kill(session_id: String) -> Result<bool, String> {
    let removed = {
        let mut map = registry()
            .lock()
            .map_err(|_| "PTY registry lock poisoned".to_string())?;
        map.remove(&session_id)
    };
    if let Some(mut entry) = removed {
        let _ = entry.child.kill();
        let _ = entry.child.wait();
        return Ok(true);
    }
    Ok(false)
}

pub fn shutdown_all_ptys() {
    let drained: Vec<LivePtySession> = {
        let Ok(mut map) = registry().lock() else {
            return;
        };
        map.drain().map(|(_, v)| v).collect()
    };
    for mut entry in drained {
        let _ = entry.child.kill();
        let _ = entry.child.wait();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[cfg(unix)]
    #[test]
    fn allocates_real_tty_supports_interactive_io_resize_and_clean_kill() {
        let sid = format!("test-pty-{}", std::process::id());
        let info = spawn_internal(
            PtySpawnRequest {
                session_id: sid.clone(),
                command: "/bin/sh".to_string(),
                args: vec![
                    "-c".to_string(),
                    "test -t 0 && echo TTY_OK; read line; echo GOT:$line; sleep 30".to_string(),
                ],
                cwd: None,
                env: HashMap::new(),
                cols: Some(100),
                rows: Some(30),
            },
            None,
        )
        .expect("spawn_internal should succeed");

        assert!(info.alive);
        assert_eq!(info.cols, 100);
        assert_eq!(info.rows, 30);

        assert!(pty_resize(sid.clone(), 132, 42).expect("resize should succeed"));
        assert!(pty_write(sid.clone(), "gaolda-ping\n".to_string()).expect("write should succeed"));

        let deadline = Instant::now() + Duration::from_secs(5);
        let mut out = String::new();
        while Instant::now() < deadline {
            out = pty_buffer(sid.clone()).expect("buffer should succeed");
            if out.contains("TTY_OK") && out.contains("GOT:gaolda-ping") {
                break;
            }
            std::thread::sleep(Duration::from_millis(25));
        }

        assert!(out.contains("TTY_OK"), "expected real TTY_OK, got: {out:?}");
        assert!(
            out.contains("GOT:gaolda-ping"),
            "expected interactive echo, got: {out:?}"
        );
        assert!(pty_kill(sid.clone()).expect("kill should succeed"));
        assert!(!pty_kill(sid).expect("second kill should return false"));
    }
}
