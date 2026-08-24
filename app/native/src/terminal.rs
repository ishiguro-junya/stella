use crate::model::{ErrorCode, WorkspaceError, WorkspaceResult};
use crate::workspace::Workspace;
use nix::errno::Errno;
use nix::sys::signal::{Signal, kill};
use nix::unistd::{Pid, Uid, User};
use portable_pty::{CommandBuilder, MasterPty, PtySize, native_pty_system};
use serde::Serialize;
use std::collections::HashMap;
use std::ffi::CStr;
use std::fs;
use std::io::{Read, Write};
use std::os::unix::fs::PermissionsExt;
use std::path::PathBuf;
use std::process::Command;
use std::sync::{
    Arc, Mutex,
    atomic::{AtomicBool, AtomicU64, AtomicUsize, Ordering},
};
use std::thread::{self, JoinHandle};
use std::time::Duration;
use tauri::{State, WebviewWindow, ipc::Channel};
use url::Url;
use uuid::Uuid;

const MAX_SESSIONS_PER_REPOSITORY: usize = 8;
const MAX_INPUT_BYTES: usize = 64 * 1024;
const MAX_OUTPUT_CHUNK_BYTES: usize = 16 * 1024;
const MAX_UNACKNOWLEDGED_BYTES: usize = 256 * 1024;
const MAX_REPOSITORY_UNACKNOWLEDGED_BYTES: usize = 1024 * 1024;
const CLOSE_POLL_INTERVAL: Duration = Duration::from_millis(20);
const CLOSE_TIMEOUT_POLLS: usize = 25;
const TITLE_POLL_INTERVAL: Duration = Duration::from_millis(500);

fn wait_for_title_poll(monitoring: &AtomicBool) -> bool {
    thread::sleep(TITLE_POLL_INTERVAL);
    monitoring.load(Ordering::Acquire)
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "event", rename_all = "camelCase")]
pub enum TerminalLifecycle {
    Started,
    Title {
        title: Option<String>,
    },
    Exited {
        exit_code: u32,
        signal: Option<String>,
    },
    Error {
        message: String,
    },
}

#[cfg(target_os = "macos")]
fn process_name(process_id: i32) -> Option<String> {
    process_title(
        process_invocation_name(process_id),
        process_executable_name(process_id),
    )
}

#[cfg(target_os = "macos")]
fn process_title(
    invocation_name: Option<String>,
    executable_name: Option<String>,
) -> Option<String> {
    invocation_name.or(executable_name)
}

#[cfg(target_os = "macos")]
fn process_arguments(arguments: &[u8]) -> Option<String> {
    let argument_count = i32::from_ne_bytes(arguments.get(..4)?.try_into().ok()?);
    if argument_count <= 0 {
        return None;
    }

    let executable_path = arguments.get(4..)?;
    let executable_length = executable_path.iter().position(|byte| *byte == 0)?;
    let arguments = executable_path.get(executable_length..)?;
    let first_argument = arguments
        .iter()
        .position(|byte| *byte != 0)
        .and_then(|padding| arguments.get(padding..))?;
    let argument_length = first_argument.iter().position(|byte| *byte == 0)?;
    let argument = std::str::from_utf8(&first_argument[..argument_length]).ok()?;
    let title = PathBuf::from(argument).file_name()?.to_str()?.to_owned();

    (!title.is_empty() && !title.chars().any(char::is_control)).then_some(title)
}

#[cfg(target_os = "macos")]
#[allow(unsafe_code)] // macOSで前景プロセスの起動コマンド名を得る最小のFFI境界。
fn process_invocation_name(process_id: i32) -> Option<String> {
    if process_id <= 0 {
        return None;
    }
    let mut mib = [nix::libc::CTL_KERN, nix::libc::KERN_PROCARGS2, process_id];
    let mut length = 0_usize;
    // SAFETY: `mib`は有効で、最初の呼び出しは必要なバッファー長だけを要求する。
    // nosemgrep: rust.lang.security.unsafe-usage.unsafe-usage -- sysctlの安全条件は直前のコメントで確認済み。
    if unsafe {
        nix::libc::sysctl(
            mib.as_mut_ptr(),
            u32::try_from(mib.len()).ok()?,
            std::ptr::null_mut(),
            &mut length,
            std::ptr::null_mut(),
            0,
        )
    } != 0
    {
        return None;
    }
    let mut arguments = vec![0_u8; length];
    // SAFETY: `arguments`はカーネルが返した長さで確保し、呼び出し中も有効である。
    // nosemgrep: rust.lang.security.unsafe-usage.unsafe-usage -- sysctlの安全条件は直前のコメントで確認済み。
    if unsafe {
        nix::libc::sysctl(
            mib.as_mut_ptr(),
            u32::try_from(mib.len()).ok()?,
            arguments.as_mut_ptr().cast(),
            &mut length,
            std::ptr::null_mut(),
            0,
        )
    } != 0
    {
        return None;
    }
    process_arguments(arguments.get(..length)?)
}

#[cfg(target_os = "macos")]
#[allow(unsafe_code)] // macOSで前景プロセス名を得る最小のFFI境界。
fn process_executable_name(process_id: i32) -> Option<String> {
    if process_id <= 0 {
        return None;
    }
    let mut buffer = [0_u8; 1024];
    // SAFETY: `buffer`は渡した長さまで書き込み可能で、呼び出し中も有効である。
    // nosemgrep: rust.lang.security.unsafe-usage.unsafe-usage -- proc_nameの安全条件は直前のコメントで確認済み。
    let length = unsafe {
        nix::libc::proc_name(
            process_id,
            buffer.as_mut_ptr().cast(),
            u32::try_from(buffer.len()).ok()?,
        )
    };
    if length <= 0 {
        return None;
    }
    let title = CStr::from_bytes_until_nul(&buffer)
        .ok()?
        .to_str()
        .ok()?
        .to_owned();
    (!title.is_empty() && !title.chars().any(char::is_control)).then_some(title)
}

#[cfg(not(target_os = "macos"))]
fn process_name(_process_id: i32) -> Option<String> {
    None
}

fn changed_process_name(
    previous: &mut Option<String>,
    candidate: Option<String>,
) -> Option<Option<String>> {
    if *previous == candidate {
        return None;
    }
    *previous = candidate.clone();
    Some(candidate)
}

struct TerminalSession {
    repo_id: String,
    terminal_id: String,
    writer: Mutex<Box<dyn Write + Send>>,
    master: Mutex<Box<dyn MasterPty + Send>>,
    process_group: i32,
    unacknowledged: AtomicUsize,
    acknowledged: AtomicU64,
    active: AtomicBool,
}

#[derive(Default)]
pub struct TerminalManager {
    sessions: Mutex<HashMap<String, Arc<TerminalSession>>>,
    reservations: Mutex<HashMap<String, String>>,
    repository_unacknowledged: Mutex<HashMap<String, usize>>,
    output_gate: Mutex<()>,
    shutting_down: AtomicBool,
}

struct TerminalStartRequest {
    repo_id: String,
    terminal_id: String,
    rows: u16,
    columns: u16,
    shell_path: Option<String>,
    on_output: Channel<Vec<u8>>,
    on_lifecycle: Channel<TerminalLifecycle>,
}

fn invalid(message: impl Into<String>) -> WorkspaceError {
    WorkspaceError::new(ErrorCode::InvalidRequest, message)
}

fn main_window(window: &WebviewWindow) -> WorkspaceResult<()> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err(invalid("Terminal commands require the main window"))
    }
}

fn valid_terminal_id(value: &str) -> WorkspaceResult<()> {
    if value.trim().is_empty() || value.len() > 128 || value.chars().any(char::is_control) {
        return Err(invalid("terminalId is invalid"));
    }
    Ok(())
}

fn valid_size(rows: u16, columns: u16) -> WorkspaceResult<()> {
    if rows == 0 || columns == 0 || rows > 1000 || columns > 1000 {
        return Err(invalid(
            "Terminal rows and columns must be between 1 and 1000",
        ));
    }
    Ok(())
}

fn login_shell_path() -> PathBuf {
    User::from_uid(Uid::current())
        .ok()
        .flatten()
        .map(|user| user.shell)
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or_else(|| PathBuf::from("/bin/zsh"))
}

fn executable_shell(shell_path: Option<&str>) -> WorkspaceResult<PathBuf> {
    let requested = match shell_path {
        Some(path) if !path.is_empty() => PathBuf::from(path),
        _ => login_shell_path(),
    };
    if !requested.is_absolute() {
        return Err(invalid("Shell path must be absolute"));
    }
    let canonical = requested
        .canonicalize()
        .map_err(|error| invalid(format!("Shell cannot be resolved: {error}")))?;
    let metadata = fs::metadata(&canonical)
        .map_err(|error| invalid(format!("Shell cannot be read: {error}")))?;
    if !metadata.is_file() || metadata.permissions().mode() & 0o111 == 0 {
        return Err(invalid("Shell must be an executable regular file"));
    }
    Ok(canonical)
}

fn validated_url(value: &str) -> WorkspaceResult<&str> {
    if value.len() > 2048
        || value.chars().any(char::is_control)
        || value.chars().any(char::is_whitespace)
    {
        return Err(invalid("URL is invalid"));
    }
    let url = Url::parse(value).map_err(|_| invalid("URL is invalid"))?;
    if !matches!(url.scheme(), "http" | "https")
        || url.host_str().is_none()
        || !url.username().is_empty()
        || url.password().is_some()
        || url.port().is_some_and(|port| port == 0)
    {
        return Err(invalid("URL is invalid"));
    }
    Ok(value)
}

fn process_group_is_gone(result: Result<(), Errno>) -> Result<bool, Errno> {
    match result {
        Ok(()) => Ok(false),
        Err(Errno::ESRCH) => Ok(true),
        Err(error) => Err(error),
    }
}

fn wait_for_process_group_exit<F>(mut probe: F, polls: usize) -> Result<bool, Errno>
where
    F: FnMut() -> Result<bool, Errno>,
{
    for _ in 0..polls {
        if probe()? {
            return Ok(true);
        }
        thread::sleep(CLOSE_POLL_INTERVAL);
    }
    probe()
}

fn terminal_process_group_ids(
    saved_process_group: i32,
    foreground_process_group: Option<i32>,
) -> Vec<i32> {
    let mut process_groups = vec![saved_process_group];
    if let Some(process_group) = foreground_process_group.filter(|process_group| *process_group > 0)
        && process_group != saved_process_group
    {
        process_groups.push(process_group);
    }
    process_groups
}

fn available_output_capacity(
    session_bytes: usize,
    repository_bytes: usize,
    maximum: usize,
) -> usize {
    maximum.min(
        MAX_UNACKNOWLEDGED_BYTES
            .saturating_sub(session_bytes)
            .min(MAX_REPOSITORY_UNACKNOWLEDGED_BYTES.saturating_sub(repository_bytes)),
    )
}

fn terminal_id_in_use<'a>(
    mut active_terminal_ids: impl Iterator<Item = &'a str>,
    reservations: &HashMap<String, String>,
    terminal_id: &str,
) -> bool {
    active_terminal_ids.any(|active_id| active_id == terminal_id)
        || reservations.contains_key(terminal_id)
}

fn abort_started_process(process_group: i32) -> Result<(), String> {
    let process_group = Pid::from_raw(-process_group);
    match kill(process_group, Signal::SIGKILL) {
        Ok(()) | Err(Errno::ESRCH) => {}
        Err(error) => return Err(error.to_string()),
    }
    wait_for_process_group_exit(
        || process_group_is_gone(kill(process_group, None)),
        CLOSE_TIMEOUT_POLLS,
    )
    .map_err(|error| error.to_string())?
    .then_some(())
    .ok_or_else(|| "Terminal process group did not exit in time".to_owned())
}

impl TerminalManager {
    fn session_for(
        &self,
        repo_id: &str,
        terminal_id: &str,
        session_id: &str,
    ) -> WorkspaceResult<Option<Arc<TerminalSession>>> {
        let session = self
            .sessions
            .lock()
            .expect("terminal sessions lock")
            .get(session_id)
            .cloned();
        let Some(session) = session else {
            return Ok(None);
        };
        if session.repo_id != repo_id || session.terminal_id != terminal_id {
            return Err(invalid(
                "Terminal session does not belong to the requested terminal",
            ));
        }
        Ok(Some(session))
    }

    fn release_reservation(&self, terminal_id: &str) {
        self.reservations
            .lock()
            .expect("terminal reservations lock")
            .remove(terminal_id);
    }

    fn reserve_output(&self, session: &TerminalSession, maximum: usize) -> usize {
        let _gate = self.output_gate.lock().expect("terminal output gate");
        if !session.active.load(Ordering::Acquire) {
            return 0;
        }
        let session_bytes = session.unacknowledged.load(Ordering::Acquire);
        let repository_bytes = self.repository_bytes(&session.repo_id);
        let amount = available_output_capacity(session_bytes, repository_bytes, maximum);
        if amount == 0 {
            return 0;
        }
        session.unacknowledged.fetch_add(amount, Ordering::AcqRel);
        self.add_repository_bytes(&session.repo_id, amount);
        amount
    }

    fn release_output(&self, session: &TerminalSession, amount: usize) {
        let _gate = self.output_gate.lock().expect("terminal output gate");
        self.release_output_locked(session, amount);
    }

    fn release_output_locked(&self, session: &TerminalSession, amount: usize) {
        let removed = amount.min(session.unacknowledged.load(Ordering::Acquire));
        session.unacknowledged.fetch_sub(removed, Ordering::AcqRel);
        self.subtract_repository_bytes(&session.repo_id, removed);
    }

    fn deactivate_session(&self, session: &TerminalSession) {
        let _gate = self.output_gate.lock().expect("terminal output gate");
        self.deactivate_session_locked(session);
    }

    fn deactivate_session_locked(&self, session: &TerminalSession) {
        if !session.active.swap(false, Ordering::AcqRel) {
            return;
        }
        self.release_output_locked(session, session.unacknowledged.load(Ordering::Acquire));
    }

    fn remove_session(&self, session_id: &str) {
        let _gate = self.output_gate.lock().expect("terminal output gate");
        let session = self
            .sessions
            .lock()
            .expect("terminal sessions lock")
            .remove(session_id);
        if let Some(session) = session {
            self.deactivate_session_locked(&session);
        }
    }

    fn start(
        self: &Arc<Self>,
        workspace: &Workspace,
        request: TerminalStartRequest,
    ) -> WorkspaceResult<String> {
        if self.shutting_down.load(Ordering::Acquire) {
            return Err(invalid("Terminal is shutting down"));
        }
        valid_terminal_id(&request.terminal_id)?;
        valid_size(request.rows, request.columns)?;
        let root = workspace.repository_root(&request.repo_id)?;
        let shell = executable_shell(request.shell_path.as_deref())?;
        {
            let sessions = self.sessions.lock().expect("terminal sessions lock");
            let mut reservations = self
                .reservations
                .lock()
                .expect("terminal reservations lock");
            if self.shutting_down.load(Ordering::Acquire) {
                return Err(invalid("Terminal is shutting down"));
            }
            if terminal_id_in_use(
                sessions
                    .values()
                    .map(|session| session.terminal_id.as_str()),
                &reservations,
                &request.terminal_id,
            ) {
                return Err(invalid(
                    "A terminal with this terminalId is already running",
                ));
            }
            if sessions
                .values()
                .filter(|session| session.repo_id == request.repo_id)
                .count()
                + reservations
                    .values()
                    .filter(|repo_id| *repo_id == &request.repo_id)
                    .count()
                >= MAX_SESSIONS_PER_REPOSITORY
            {
                return Err(invalid("A repository can have at most eight terminals"));
            }
            reservations.insert(request.terminal_id.clone(), request.repo_id.clone());
        }
        let reservation = request.terminal_id.clone();
        let pair = native_pty_system()
            .openpty(PtySize {
                rows: request.rows,
                cols: request.columns,
                pixel_width: 0,
                pixel_height: 0,
            })
            .map_err(|error| {
                self.release_reservation(&reservation);
                WorkspaceError::new(
                    ErrorCode::Io,
                    format!("Terminal PTY could not be created: {error}"),
                )
            })?;
        let mut command = CommandBuilder::new(shell);
        command.arg("-l");
        command.cwd(root);
        command.env("TERM", "xterm-256color");
        command.env("COLORTERM", "truecolor");
        let mut child = match pair.slave.spawn_command(command) {
            Ok(child) => child,
            Err(error) => {
                self.release_reservation(&reservation);
                return Err(WorkspaceError::new(
                    ErrorCode::Io,
                    format!("Terminal shell could not be started: {error}"),
                ));
            }
        };
        let Some(process_group) = pair
            .master
            .process_group_leader()
            .filter(|group| *group > 0)
        else {
            let _ = child.clone_killer().kill();
            let _ = child.wait();
            self.release_reservation(&reservation);
            return Err(WorkspaceError::new(
                ErrorCode::Io,
                "Terminal process group is unavailable",
            ));
        };
        let writer = match pair.master.take_writer() {
            Ok(writer) => writer,
            Err(error) => {
                let _ = abort_started_process(process_group);
                let _ = child.wait();
                self.release_reservation(&reservation);
                return Err(WorkspaceError::new(
                    ErrorCode::Io,
                    format!("Terminal input is unavailable: {error}"),
                ));
            }
        };
        let reader = match pair.master.try_clone_reader() {
            Ok(reader) => reader,
            Err(error) => {
                let _ = abort_started_process(process_group);
                let _ = child.wait();
                self.release_reservation(&reservation);
                return Err(WorkspaceError::new(
                    ErrorCode::Io,
                    format!("Terminal output is unavailable: {error}"),
                ));
            }
        };
        let session_id = Uuid::new_v4().to_string();
        let session = Arc::new(TerminalSession {
            repo_id: request.repo_id.clone(),
            terminal_id: request.terminal_id,
            writer: Mutex::new(writer),
            master: Mutex::new(pair.master),
            process_group,
            unacknowledged: AtomicUsize::new(0),
            acknowledged: AtomicU64::new(0),
            active: AtomicBool::new(true),
        });
        self.sessions
            .lock()
            .expect("terminal sessions lock")
            .insert(session_id.clone(), session.clone());
        self.release_reservation(&reservation);
        if let Err(error) = request.on_lifecycle.send(TerminalLifecycle::Started) {
            let _ = kill(Pid::from_raw(-process_group), Signal::SIGKILL);
            let _ = child.wait();
            self.remove_session(&session_id);
            return Err(WorkspaceError::new(ErrorCode::Internal, error.to_string()));
        }
        let output_reader = self.spawn_output_reader(session.clone(), reader, request.on_output);
        let (title_monitoring, title_watcher) =
            self.spawn_title_watcher(session.clone(), request.on_lifecycle.clone());
        self.spawn_waiter(
            session_id.clone(),
            child,
            output_reader,
            title_monitoring,
            title_watcher,
            request.on_lifecycle,
        );
        Ok(session_id)
    }

    fn spawn_title_watcher(
        self: &Arc<Self>,
        session: Arc<TerminalSession>,
        on_lifecycle: Channel<TerminalLifecycle>,
    ) -> (Arc<AtomicBool>, JoinHandle<()>) {
        let monitoring = Arc::new(AtomicBool::new(true));
        let watcher_monitoring = Arc::clone(&monitoring);
        let watcher = thread::spawn(move || {
            let mut previous = None;
            while wait_for_title_poll(&watcher_monitoring) {
                let process_group = session
                    .master
                    .lock()
                    .expect("terminal master lock")
                    .process_group_leader()
                    .unwrap_or(session.process_group);
                if let Some(title) =
                    changed_process_name(&mut previous, process_name(process_group))
                    && on_lifecycle
                        .send(TerminalLifecycle::Title { title })
                        .is_err()
                {
                    break;
                }
            }
        });
        (monitoring, watcher)
    }

    fn spawn_output_reader(
        self: &Arc<Self>,
        session: Arc<TerminalSession>,
        mut reader: Box<dyn Read + Send>,
        on_output: Channel<Vec<u8>>,
    ) -> JoinHandle<()> {
        let manager = Arc::clone(self);
        thread::spawn(move || {
            let mut buffer = vec![0; MAX_OUTPUT_CHUNK_BYTES];
            'reader: loop {
                let reserved = loop {
                    let reserved = manager.reserve_output(&session, MAX_OUTPUT_CHUNK_BYTES);
                    if reserved > 0 {
                        break reserved;
                    }
                    if !session.active.load(Ordering::Acquire) {
                        break 'reader;
                    }
                    thread::sleep(Duration::from_millis(4));
                };
                let read = match reader.read(&mut buffer[..reserved]) {
                    Ok(0) | Err(_) => {
                        manager.release_output(&session, reserved);
                        break;
                    }
                    Ok(read) => read,
                };
                let bytes = buffer[..read].to_vec();
                let _gate = manager.output_gate.lock().expect("terminal output gate");
                if !session.active.load(Ordering::Acquire) {
                    break;
                }
                if reserved > read {
                    manager.release_output_locked(&session, reserved - read);
                }
                if on_output.send(bytes).is_err() {
                    manager.release_output_locked(&session, read);
                    break;
                }
            }
        })
    }

    fn spawn_waiter(
        self: &Arc<Self>,
        session_id: String,
        mut child: Box<dyn portable_pty::Child + Send + Sync>,
        output_reader: JoinHandle<()>,
        title_monitoring: Arc<AtomicBool>,
        title_watcher: JoinHandle<()>,
        on_lifecycle: Channel<TerminalLifecycle>,
    ) {
        let manager = Arc::clone(self);
        thread::spawn(move || {
            let event = match child.wait() {
                Ok(status) => TerminalLifecycle::Exited {
                    exit_code: status.exit_code(),
                    signal: status.signal().map(str::to_owned),
                },
                Err(error) => TerminalLifecycle::Error {
                    message: error.to_string(),
                },
            };
            let _ = output_reader.join();
            title_monitoring.store(false, Ordering::Release);
            let _ = title_watcher.join();
            let _ = on_lifecycle.send(event);
            manager.remove_session(&session_id);
        });
    }

    fn repository_bytes(&self, repo_id: &str) -> usize {
        *self
            .repository_unacknowledged
            .lock()
            .expect("terminal bytes lock")
            .get(repo_id)
            .unwrap_or(&0)
    }

    fn add_repository_bytes(&self, repo_id: &str, amount: usize) {
        let mut bytes = self
            .repository_unacknowledged
            .lock()
            .expect("terminal bytes lock");
        *bytes.entry(repo_id.to_owned()).or_default() = bytes
            .get(repo_id)
            .copied()
            .unwrap_or(0)
            .saturating_add(amount);
    }

    fn subtract_repository_bytes(&self, repo_id: &str, amount: usize) {
        let mut bytes = self
            .repository_unacknowledged
            .lock()
            .expect("terminal bytes lock");
        let current = bytes.entry(repo_id.to_owned()).or_default();
        *current = current.saturating_sub(amount);
    }

    fn acknowledge(&self, session: &TerminalSession, processed_bytes: u64) -> WorkspaceResult<()> {
        let _gate = self.output_gate.lock().expect("terminal output gate");
        let previous = session.acknowledged.load(Ordering::Acquire);
        if processed_bytes < previous {
            return Err(invalid("Terminal acknowledgement must be monotonic"));
        }
        let advanced = processed_bytes - previous;
        session
            .acknowledged
            .store(processed_bytes, Ordering::Release);
        let advanced = usize::try_from(advanced).unwrap_or(usize::MAX);
        let removed = advanced.min(session.unacknowledged.load(Ordering::Acquire));
        session.unacknowledged.fetch_sub(removed, Ordering::AcqRel);
        self.subtract_repository_bytes(&session.repo_id, removed);
        Ok(())
    }

    fn close(&self, session_id: &str) -> WorkspaceResult<()> {
        let session = self
            .sessions
            .lock()
            .expect("terminal sessions lock")
            .get(session_id)
            .cloned();
        let Some(session) = session else {
            return Ok(());
        };
        self.close_session(&session)
    }

    fn close_session(&self, session: &TerminalSession) -> WorkspaceResult<()> {
        let foreground_process_group = session
            .master
            .lock()
            .expect("terminal master lock")
            .process_group_leader();
        let process_groups =
            terminal_process_group_ids(session.process_group, foreground_process_group);
        for process_group in &process_groups {
            match kill(Pid::from_raw(-process_group), Signal::SIGTERM) {
                Ok(()) | Err(Errno::ESRCH) => {}
                Err(error) => {
                    return Err(WorkspaceError::new(
                        ErrorCode::Io,
                        format!("Terminal process group could not be stopped: {error}"),
                    ));
                }
            }
        }
        let mut remaining = Vec::new();
        for process_group in process_groups {
            let group = Pid::from_raw(-process_group);
            let exited = wait_for_process_group_exit(
                || process_group_is_gone(kill(group, None)),
                CLOSE_TIMEOUT_POLLS,
            )
            .map_err(|error| {
                WorkspaceError::new(
                    ErrorCode::Io,
                    format!("Terminal process group could not be checked: {error}"),
                )
            })?;
            if !exited {
                remaining.push(process_group);
            }
        }
        for process_group in &remaining {
            match kill(Pid::from_raw(-process_group), Signal::SIGKILL) {
                Ok(()) | Err(Errno::ESRCH) => {}
                Err(error) => {
                    return Err(WorkspaceError::new(
                        ErrorCode::Io,
                        format!("Terminal process group could not be forced to stop: {error}"),
                    ));
                }
            }
        }
        for process_group in remaining {
            let group = Pid::from_raw(-process_group);
            if !wait_for_process_group_exit(
                || process_group_is_gone(kill(group, None)),
                CLOSE_TIMEOUT_POLLS,
            )
            .map_err(|error| {
                WorkspaceError::new(
                    ErrorCode::Io,
                    format!("Terminal process group could not be checked: {error}"),
                )
            })? {
                return Err(WorkspaceError::new(
                    ErrorCode::Io,
                    "Terminal process group did not exit in time",
                ));
            }
        }
        self.deactivate_session(session);
        Ok(())
    }

    pub fn close_all(&self) -> WorkspaceResult<()> {
        self.shutting_down.store(true, Ordering::Release);
        let result = (|| {
            if !self
                .reservations
                .lock()
                .expect("terminal reservations lock")
                .is_empty()
            {
                return Err(WorkspaceError::new(
                    ErrorCode::Io,
                    "Terminal startup is still in progress",
                ));
            }
            let session_ids = self
                .sessions
                .lock()
                .expect("terminal sessions lock")
                .keys()
                .cloned()
                .collect::<Vec<_>>();
            for session_id in session_ids {
                self.close(&session_id)?;
            }
            Ok(())
        })();
        if result.is_err() {
            self.shutting_down.store(false, Ordering::Release);
        }
        result
    }
}

#[tauri::command(rename_all = "camelCase")]
#[expect(
    clippy::too_many_arguments,
    reason = "TauriのIPC契約で各引数を個別に受け取るため。"
)]
pub fn terminal_start(
    window: WebviewWindow,
    workspace: State<'_, Arc<Workspace>>,
    terminal: State<'_, Arc<TerminalManager>>,
    repo_id: String,
    terminal_id: String,
    rows: u16,
    columns: u16,
    shell_path: Option<String>,
    on_output: Channel<Vec<u8>>,
    on_lifecycle: Channel<TerminalLifecycle>,
) -> WorkspaceResult<String> {
    main_window(&window)?;
    terminal.inner().start(
        workspace.inner(),
        TerminalStartRequest {
            repo_id,
            terminal_id,
            rows,
            columns,
            shell_path,
            on_output,
            on_lifecycle,
        },
    )
}

#[tauri::command]
pub fn terminal_default_shell(window: WebviewWindow) -> WorkspaceResult<String> {
    main_window(&window)?;
    Ok(executable_shell(None)?.to_string_lossy().into_owned())
}

#[tauri::command(rename_all = "camelCase")]
pub fn terminal_write(
    window: WebviewWindow,
    terminal: State<'_, Arc<TerminalManager>>,
    repo_id: String,
    terminal_id: String,
    session_id: String,
    data: Vec<u8>,
) -> WorkspaceResult<()> {
    main_window(&window)?;
    if data.len() > MAX_INPUT_BYTES {
        return Err(invalid("Terminal input exceeds 64 KiB"));
    }
    let session = terminal
        .session_for(&repo_id, &terminal_id, &session_id)?
        .ok_or_else(|| invalid("Terminal session is not running"))?;
    let mut writer = session.writer.lock().expect("terminal writer lock");
    writer
        .write_all(&data)
        .and_then(|_| writer.flush())
        .map_err(|error| {
            WorkspaceError::new(
                ErrorCode::Io,
                format!("Terminal input could not be written: {error}"),
            )
        })
}

#[tauri::command(rename_all = "camelCase")]
pub fn terminal_resize(
    window: WebviewWindow,
    terminal: State<'_, Arc<TerminalManager>>,
    repo_id: String,
    terminal_id: String,
    session_id: String,
    rows: u16,
    columns: u16,
) -> WorkspaceResult<()> {
    main_window(&window)?;
    valid_size(rows, columns)?;
    let session = terminal
        .session_for(&repo_id, &terminal_id, &session_id)?
        .ok_or_else(|| invalid("Terminal session is not running"))?;
    session
        .master
        .lock()
        .expect("terminal master lock")
        .resize(PtySize {
            rows,
            cols: columns,
            pixel_width: 0,
            pixel_height: 0,
        })
        .map_err(|error| {
            WorkspaceError::new(
                ErrorCode::Io,
                format!("Terminal could not be resized: {error}"),
            )
        })
}

#[tauri::command(rename_all = "camelCase")]
pub fn terminal_ack(
    window: WebviewWindow,
    terminal: State<'_, Arc<TerminalManager>>,
    repo_id: String,
    terminal_id: String,
    session_id: String,
    processed_bytes: u64,
) -> WorkspaceResult<()> {
    main_window(&window)?;
    let session = terminal
        .session_for(&repo_id, &terminal_id, &session_id)?
        .ok_or_else(|| invalid("Terminal session is not running"))?;
    terminal.acknowledge(&session, processed_bytes)
}

#[tauri::command(rename_all = "camelCase")]
pub fn terminal_close(
    window: WebviewWindow,
    terminal: State<'_, Arc<TerminalManager>>,
    repo_id: String,
    terminal_id: String,
    session_id: String,
) -> WorkspaceResult<()> {
    main_window(&window)?;
    let Some(session) = terminal.session_for(&repo_id, &terminal_id, &session_id)? else {
        return Ok(());
    };
    terminal.close_session(&session)
}

#[tauri::command]
pub fn terminal_exit_application(
    window: WebviewWindow,
    app: tauri::AppHandle,
    terminal: State<'_, Arc<TerminalManager>>,
) -> WorkspaceResult<()> {
    main_window(&window)?;
    terminal.close_all()?;
    app.exit(0);
    Ok(())
}

#[tauri::command(rename_all = "camelCase")]
pub fn terminal_open_url(window: WebviewWindow, url: String) -> WorkspaceResult<()> {
    main_window(&window)?;
    let url = validated_url(&url)?;
    let status = Command::new("/usr/bin/open")
        .arg("--")
        .arg(url)
        .status()
        .map_err(|error| {
            WorkspaceError::new(ErrorCode::Io, format!("URL could not be opened: {error}"))
        })?;
    if status.success() {
        Ok(())
    } else {
        Err(WorkspaceError::new(
            ErrorCode::Io,
            "URL could not be opened",
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use nix::unistd::{Uid, User};
    use std::time::Instant;
    use tempfile::TempDir;

    #[test]
    fn resolves_the_current_users_login_shell_without_using_shell_environment() {
        let user_shell = User::from_uid(Uid::current())
            .unwrap()
            .map(|user| user.shell)
            .filter(|path| !path.as_os_str().is_empty())
            .unwrap_or_else(|| PathBuf::from("/bin/zsh"));
        let expected = executable_shell(Some(user_shell.to_str().unwrap())).unwrap();
        let replacement = ["/bin/sh", "/bin/bash", "/bin/zsh"]
            .into_iter()
            .filter_map(|path| executable_shell(Some(path)).ok())
            .find(|path| path != &expected)
            .expect("an alternate executable shell is available for this test");
        const CHILD_ENVIRONMENT: &str = "STELLA_TEST_LOGIN_SHELL_CHILD";
        if std::env::var_os(CHILD_ENVIRONMENT).is_some() {
            assert_eq!(executable_shell(None).unwrap(), expected);
            return;
        }
        // テスト専用: 環境変数を隔離するため、このテストだけを子プロセスで再実行する。
        let status = std::process::Command::new(
            std::env::current_exe().unwrap(), // nosemgrep: rust.lang.security.current-exe.current-exe
        )
            .args([
                "terminal::tests::resolves_the_current_users_login_shell_without_using_shell_environment",
                "--exact",
            ])
            .env("SHELL", replacement)
            .env(CHILD_ENVIRONMENT, "1")
            .status()
            .unwrap();
        assert!(status.success());
    }

    #[test]
    fn resolves_an_absolute_executable_shell_path() {
        let directory = TempDir::new().unwrap();
        let shell = directory.path().join("shell");
        fs::write(&shell, "#!/bin/sh\n").unwrap();
        let mut permissions = fs::metadata(&shell).unwrap().permissions();
        permissions.set_mode(0o755);
        fs::set_permissions(&shell, permissions).unwrap();

        assert_eq!(
            executable_shell(Some(shell.to_str().unwrap())).unwrap(),
            shell.canonicalize().unwrap()
        );
        assert!(executable_shell(Some("relative-shell")).is_err());
    }

    #[test]
    fn validates_terminal_trust_boundaries() {
        assert!(valid_size(1, 1000).is_ok());
        assert!(valid_size(0, 80).is_err());
        assert!(valid_size(1001, 80).is_err());
        assert!(validated_url("https://example.com/path").is_ok());
        assert!(validated_url("file:///tmp/file").is_err());
        let credential_url = format!("https://{}{}example.com", "user", "@");
        assert!(validated_url(&credential_url).is_err());
        assert!(validated_url("https://?query").is_err());
        assert!(validated_url("https://example.com:0").is_err());
        assert!(validated_url("https://example.com/a b").is_err());
        assert!(validated_url("https://example.com:99999").is_err());
    }

    #[test]
    fn rejects_terminal_sessions_owned_by_another_repository_or_terminal() {
        let manager = TerminalManager::default();
        let pair = native_pty_system()
            .openpty(PtySize {
                rows: 24,
                cols: 80,
                pixel_width: 0,
                pixel_height: 0,
            })
            .unwrap();
        manager.sessions.lock().unwrap().insert(
            "session".to_owned(),
            Arc::new(TerminalSession {
                repo_id: "repository".to_owned(),
                terminal_id: "terminal".to_owned(),
                writer: Mutex::new(pair.master.take_writer().unwrap()),
                master: Mutex::new(pair.master),
                process_group: 1,
                unacknowledged: AtomicUsize::new(0),
                acknowledged: AtomicU64::new(0),
                active: AtomicBool::new(true),
            }),
        );

        assert!(
            manager
                .session_for("repository", "terminal", "session")
                .is_ok()
        );
        assert!(
            manager
                .session_for("another-repository", "terminal", "session")
                .is_err()
        );
        assert!(
            manager
                .session_for("repository", "another-terminal", "session")
                .is_err()
        );
    }

    #[test]
    fn reports_process_name_removal() {
        let mut previous = None;
        assert_eq!(
            changed_process_name(&mut previous, Some("zsh".to_owned())),
            Some(Some("zsh".to_owned()))
        );
        assert_eq!(
            changed_process_name(&mut previous, Some("zsh".to_owned())),
            None
        );
        assert_eq!(changed_process_name(&mut previous, None), Some(None));
        assert_eq!(previous, None);
    }

    #[test]
    fn waits_for_the_existing_interval_before_the_first_title_probe() {
        let monitoring = AtomicBool::new(false);
        let started = Instant::now();

        assert!(!wait_for_title_poll(&monitoring));
        assert!(started.elapsed() >= TITLE_POLL_INTERVAL);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn prefers_the_invocation_name_over_the_executable_name() {
        let arguments = process_arguments(&[
            1, 0, 0, 0, b'/', b'u', b's', b'r', b'/', b'l', b'o', b'c', b'a', b'l', b'/', b's',
            b'h', b'a', b'r', b'e', b'/', b'c', b'l', b'a', b'u', b'd', b'e', b'/', b'v', b'e',
            b'r', b's', b'i', b'o', b'n', b's', b'/', b'2', b'.', b'1', b'.', b'2', b'4', b'1', 0,
            0, b'c', b'l', b'a', b'u', b'd', b'e', 0,
        ]);

        assert_eq!(
            process_title(arguments, Some("2.1.241".to_owned())),
            Some("claude".to_owned())
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn rejects_invocation_paths_with_control_characters() {
        let arguments = [
            1, 0, 0, 0, b'/', b'u', b's', b'r', b'/', b'b', b'i', b'n', b'/', b's', b'h', 0, 0,
            b'c', b'l', b'a', b'u', b'd', b'e', b'\n', 0,
        ];

        assert_eq!(process_arguments(&arguments), None);
        assert_eq!(
            process_title(process_arguments(&arguments), Some("sh".to_owned())),
            Some("sh".to_owned())
        );
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn reads_a_process_name_without_arguments_or_paths() {
        let name = process_name(i32::try_from(std::process::id()).unwrap()).unwrap();
        assert!(!name.is_empty());
        assert!(!name.contains('/'));
        assert!(process_name(i32::MAX).is_none());
    }

    #[test]
    fn confirms_a_process_group_is_gone_before_closing() {
        assert!(process_group_is_gone(Err(Errno::ESRCH)).unwrap());
        assert!(!process_group_is_gone(Ok(())).unwrap());
        let mut checks = 0;
        assert!(
            wait_for_process_group_exit(
                || {
                    checks += 1;
                    Ok(checks == 2)
                },
                2,
            )
            .unwrap()
        );
    }

    #[test]
    fn closes_the_saved_and_current_foreground_process_groups_once_each() {
        assert_eq!(terminal_process_group_ids(42, Some(73)), vec![42, 73]);
        assert_eq!(terminal_process_group_ids(42, Some(42)), vec![42]);
        assert_eq!(terminal_process_group_ids(42, Some(0)), vec![42]);
    }

    #[test]
    fn closing_an_already_finished_session_succeeds() {
        assert!(TerminalManager::default().close("finished").is_ok());
    }

    #[test]
    fn closing_all_terminals_rejects_a_startup_reservation() {
        let manager = TerminalManager::default();
        manager
            .reservations
            .lock()
            .unwrap()
            .insert("terminal".to_owned(), "repo".to_owned());

        assert!(manager.close_all().is_err());
        assert!(!manager.shutting_down.load(Ordering::Acquire));
    }

    #[test]
    fn reserves_terminal_ids_across_repositories() {
        let reservations = HashMap::from([("shared".to_owned(), "first".to_owned())]);
        assert!(terminal_id_in_use(
            std::iter::empty(),
            &reservations,
            "shared",
        ));
        assert!(terminal_id_in_use(
            ["shared"].into_iter(),
            &HashMap::new(),
            "shared",
        ));
    }

    #[test]
    fn reserves_only_the_available_output_without_exceeding_either_limit() {
        assert_eq!(
            available_output_capacity(
                MAX_UNACKNOWLEDGED_BYTES - 1,
                MAX_REPOSITORY_UNACKNOWLEDGED_BYTES - 1,
                MAX_OUTPUT_CHUNK_BYTES,
            ),
            1
        );
        assert_eq!(
            available_output_capacity(
                MAX_UNACKNOWLEDGED_BYTES,
                MAX_REPOSITORY_UNACKNOWLEDGED_BYTES - 1,
                MAX_OUTPUT_CHUNK_BYTES,
            ),
            0
        );
        assert_eq!(
            available_output_capacity(
                0,
                MAX_REPOSITORY_UNACKNOWLEDGED_BYTES,
                MAX_OUTPUT_CHUNK_BYTES,
            ),
            0
        );
    }

    #[test]
    fn deactivating_a_capped_session_releases_output_backpressure() {
        let manager = TerminalManager::default();
        let pair = native_pty_system()
            .openpty(PtySize {
                rows: 24,
                cols: 80,
                pixel_width: 0,
                pixel_height: 0,
            })
            .unwrap();
        let session = TerminalSession {
            repo_id: "repository".to_owned(),
            terminal_id: "terminal".to_owned(),
            writer: Mutex::new(pair.master.take_writer().unwrap()),
            master: Mutex::new(pair.master),
            process_group: 1,
            unacknowledged: AtomicUsize::new(MAX_UNACKNOWLEDGED_BYTES),
            acknowledged: AtomicU64::new(0),
            active: AtomicBool::new(true),
        };
        manager
            .repository_unacknowledged
            .lock()
            .unwrap()
            .insert(session.repo_id.clone(), MAX_UNACKNOWLEDGED_BYTES);

        assert_eq!(manager.reserve_output(&session, MAX_OUTPUT_CHUNK_BYTES), 0);

        manager.deactivate_session(&session);

        assert!(!session.active.load(Ordering::Acquire));
        assert_eq!(session.unacknowledged.load(Ordering::Acquire), 0);
        assert_eq!(manager.repository_bytes(&session.repo_id), 0);
    }
}
