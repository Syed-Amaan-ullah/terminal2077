use crate::projects::validate_directory;
use base64::{engine::general_purpose::STANDARD, Engine};
use portable_pty::{native_pty_system, ChildKiller, CommandBuilder, MasterPty, PtySize};
use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    io::{self, Read, Write},
    path::Path,
    sync::{
        atomic::{AtomicBool, Ordering},
        mpsc::{self, SyncSender},
        Arc, Mutex,
    },
    thread,
};
use tauri::{ipc::Channel, State};

#[derive(Default, Clone)]
pub struct Sessions(Arc<Mutex<Registry>>);

#[derive(Default)]
struct Registry {
    page: u64,
    entries: HashMap<String, Session>,
}

struct Session {
    input: SyncSender<String>,
    master: Box<dyn MasterPty + Send>,
    killer: Box<dyn ChildKiller + Send + Sync>,
    exited: Arc<AtomicBool>,
}

impl Drop for Session {
    fn drop(&mut self) {
        if !self.exited.load(Ordering::Acquire) {
            let _ = self.killer.kill();
        }
    }
}

impl Sessions {
    fn remove(&self, id: &str, owner: Option<&Arc<AtomicBool>>) {
        let session = {
            let mut registry = self.0.lock().expect("session registry poisoned");
            if let Some(owner) = owner {
                if !registry
                    .entries
                    .get(id)
                    .is_some_and(|session| Arc::ptr_eq(&session.exited, owner))
                {
                    return;
                }
            }
            registry.entries.remove(id)
        };
        drop(session);
    }

    pub fn close_all(&self) {
        let sessions = {
            let mut registry = self.0.lock().expect("session registry poisoned");
            registry.page += 1;
            std::mem::take(&mut registry.entries)
        };
        drop(sessions);
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Profile {
    PowerShell,
    CommandPrompt,
    Wsl,
}

impl Profile {
    fn command(&self, cwd: Option<&str>) -> Result<CommandBuilder, String> {
        if !cfg!(windows) {
            return Err("These terminal profiles require Windows.".into());
        }
        let system = std::env::var_os("SystemRoot")
            .map(std::path::PathBuf::from)
            .ok_or("Windows SystemRoot is unavailable.")?
            .join("System32");
        let executable = match self {
            Self::PowerShell => system.join("WindowsPowerShell/v1.0/powershell.exe"),
            Self::CommandPrompt => system.join("cmd.exe"),
            Self::Wsl => system.join("wsl.exe"),
        };
        let mut command = CommandBuilder::new(executable);
        let directory = cwd.map(Path::new).map(validate_directory).transpose()?;
        if matches!(self, Self::PowerShell) {
            command.arg("-NoLogo");
            command.arg("-NoExit");
            command.arg("-Command");
            command.arg(
                r#"
$global:Terminal2077PreviousPrompt = (Get-Item Function:\prompt).ScriptBlock
$global:Terminal2077LastHistoryId = 0
function global:prompt {
    $location = $ExecutionContext.SessionState.Path.CurrentFileSystemLocation.Path
    try {
        [Console]::Write(([string][char]27 + ']7;' + ([uri]$location).AbsoluteUri + [char]7))
        $record = Microsoft.PowerShell.Core\Get-History -Count 1
        if ($record -and $record.Id -gt $global:Terminal2077LastHistoryId) {
            $global:Terminal2077LastHistoryId = $record.Id
            $encoded = [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes($record.CommandLine))
            [Console]::Write(([string][char]27 + ']777;command:' + $encoded + [char]7))
        }
    } catch {}
    & $global:Terminal2077PreviousPrompt
}
"#,
            );
        } else if matches!(self, Self::CommandPrompt) {
            let mut prompt = std::ffi::OsString::from("$E]7;winpath:$P$E\\");
            prompt.push(std::env::var_os("PROMPT").unwrap_or_else(|| "$P$G".into()));
            prompt.push("$E]777;cmd-ready$E\\");
            command.env("PROMPT", prompt);
        }
        if matches!(self, Self::Wsl) {
            command.arg("--cd");
            command.arg(directory.as_deref().unwrap_or_else(|| Path::new("~")));
        } else if let Some(directory) = directory {
            command.cwd(directory);
        } else if let Some(home) = std::env::var_os("USERPROFILE") {
            command.cwd(home);
        }
        command.env("TERM", "xterm-256color");
        command.env("COLORTERM", "truecolor");
        Ok(command)
    }
}

#[derive(Serialize)]
#[serde(tag = "type", content = "data", rename_all = "camelCase")]
pub enum TerminalEvent {
    Output(String),
    Closed,
}

fn dimensions(cols: u16, rows: u16) -> Result<PtySize, String> {
    if cols == 0 || rows == 0 || cols > 1000 || rows > 1000 {
        return Err("Invalid terminal dimensions.".into());
    }
    Ok(PtySize {
        cols,
        rows,
        pixel_width: 0,
        pixel_height: 0,
    })
}

#[tauri::command]
pub async fn open_terminal(
    sessions: State<'_, Sessions>,
    id: String,
    profile: Profile,
    cwd: Option<String>,
    target: Option<crate::remote::Target>,
    cols: u16,
    rows: u16,
    events: Channel<TerminalEvent>,
) -> Result<(), String> {
    let sessions = sessions.inner().clone();
    let page = sessions.0.lock().expect("session registry poisoned").page;
    let size = dimensions(cols, rows)?;
    tauri::async_runtime::spawn_blocking(move || {
        let command = match target {
            Some(target) => target.command()?,
            None => profile.command(cwd.as_deref())?,
        };
        start(sessions, page, id, command, size, events)
    })
    .await
    .map_err(|error| error.to_string())?
}

fn start(
    sessions: Sessions,
    page: u64,
    id: String,
    command: CommandBuilder,
    size: PtySize,
    events: Channel<TerminalEvent>,
) -> Result<(), String> {
    let mut registry = sessions.0.lock().expect("session registry poisoned");
    if registry.page != page {
        return Err("The terminal window reloaded while opening this shell.".into());
    }
    if registry.entries.contains_key(&id) {
        return Err("This shell is already open. Restart the shell to reconnect.".into());
    }
    let pair = native_pty_system()
        .openpty(size)
        .map_err(|error| error.to_string())?;
    let mut reader = pair
        .master
        .try_clone_reader()
        .map_err(|error| error.to_string())?;
    let mut writer = pair
        .master
        .take_writer()
        .map_err(|error| error.to_string())?;
    let mut child = pair
        .slave
        .spawn_command(command)
        .map_err(|error| error.to_string())?;
    let exited = Arc::new(AtomicBool::new(false));
    let (input, commands) = mpsc::sync_channel::<String>(128);
    drop(pair.slave);
    registry.entries.insert(
        id.clone(),
        Session {
            input,
            master: pair.master,
            killer: child.clone_killer(),
            exited: exited.clone(),
        },
    );
    drop(registry);

    thread::spawn(move || {
        for data in commands {
            if writer.write_all(data.as_bytes()).is_err() {
                break;
            }
        }
    });
    let reader_sessions = sessions.clone();
    let reader_id = id.clone();
    let reader_owner = exited.clone();
    thread::spawn(move || {
        let mut buffer = [0; 4096];
        loop {
            match reader.read(&mut buffer) {
                Ok(0) => break,
                Ok(count) => {
                    if events
                        .send(TerminalEvent::Output(STANDARD.encode(&buffer[..count])))
                        .is_err()
                    {
                        break;
                    }
                }
                Err(error) if error.kind() == io::ErrorKind::Interrupted => continue,
                Err(_) => break,
            }
        }
        reader_sessions.remove(&reader_id, Some(&reader_owner));
        let _ = events.send(TerminalEvent::Closed);
    });
    thread::spawn(move || {
        if child.wait().is_ok() {
            exited.store(true, Ordering::Release);
        }
        sessions.remove(&id, Some(&exited));
    });
    Ok(())
}

#[tauri::command]
pub fn write_terminal(
    sessions: State<'_, Sessions>,
    id: String,
    data: String,
) -> Result<(), String> {
    let registry = sessions.0.lock().expect("session registry poisoned");
    let session = registry.entries.get(&id).ok_or("The shell has ended.")?;
    session
        .input
        .try_send(data)
        .map_err(|error| error.to_string())
}

#[tauri::command]
pub fn resize_terminal(
    sessions: State<'_, Sessions>,
    id: String,
    cols: u16,
    rows: u16,
) -> Result<(), String> {
    let size = dimensions(cols, rows)?;
    let registry = sessions.0.lock().expect("session registry poisoned");
    if let Some(session) = registry.entries.get(&id) {
        session
            .master
            .resize(size)
            .map_err(|error| error.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn close_terminal(sessions: State<'_, Sessions>, id: String) {
    sessions.remove(&id, None);
}
