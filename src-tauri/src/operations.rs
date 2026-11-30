use crate::process::background_command;
use serde::Serialize;
use std::{
    collections::HashSet,
    path::PathBuf,
    sync::{Arc, Mutex},
};
use sysinfo::{Pid, ProcessesToUpdate, System};
use tauri::State;

#[derive(Default, Clone)]
pub struct ProcessMonitor(Arc<Mutex<System>>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ProcessInfo {
    pid: u32,
    name: String,
    cpu: f32,
    memory: u64,
    status: String,
    started_at: u64,
    executable: Option<String>,
    parent: Option<u32>,
}

fn process_list(system: &mut System) -> Vec<ProcessInfo> {
    system.refresh_processes(ProcessesToUpdate::All, true);
    if system.cpus().is_empty() {
        system.refresh_cpu_list(sysinfo::CpuRefreshKind::nothing());
    }
    let cpus = system.cpus().len().max(1) as f32;
    system
        .processes()
        .iter()
        .map(|(pid, process)| ProcessInfo {
            pid: pid.as_u32(),
            name: process.name().to_string_lossy().into_owned(),
            cpu: (process.cpu_usage() / cpus).clamp(0.0, 100.0),
            memory: process.memory(),
            status: process.status().to_string(),
            started_at: process.start_time(),
            executable: process
                .exe()
                .map(|path| path.to_string_lossy().into_owned()),
            parent: process.parent().map(Pid::as_u32),
        })
        .collect()
}

#[tauri::command]
pub async fn process_snapshot(
    monitor: State<'_, ProcessMonitor>,
) -> Result<Vec<ProcessInfo>, String> {
    let monitor = monitor.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        process_list(&mut monitor.0.lock().expect("process monitor poisoned"))
    })
    .await
    .map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn terminate_process(pid: u32, started_at: u64, name: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        if pid <= 4 || pid == std::process::id() || started_at == 0 {
            return Err("This process is protected.".into());
        }
        let mut system = System::new();
        let pid = Pid::from_u32(pid);
        system.refresh_processes(ProcessesToUpdate::Some(&[pid]), true);
        let process = system
            .process(pid)
            .ok_or("This process has already exited.")?;
        if process.start_time() != started_at || process.name().to_string_lossy() != name {
            return Err("This process changed. Refresh the list before continuing.".into());
        }
        if [
            "csrss.exe",
            "lsass.exe",
            "services.exe",
            "smss.exe",
            "wininit.exe",
            "winlogon.exe",
        ]
        .contains(&name.to_ascii_lowercase().as_str())
        {
            return Err("This Windows process is protected.".into());
        }
        if process.kill() {
            Ok(())
        } else {
            Err("Windows could not terminate this process.".into())
        }
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Serialize, PartialEq, Eq, Hash)]
pub struct Listener {
    pub(crate) protocol: String,
    pub(crate) address: String,
    pub(crate) port: u16,
    pub(crate) pid: u32,
}

fn endpoint(value: &str) -> Option<(String, u16)> {
    let (host, port) = value.rsplit_once(':')?;
    Some((host.trim_matches(['[', ']']).to_owned(), port.parse().ok()?))
}

fn parse_listener(line: &str) -> Option<Listener> {
    let fields: Vec<_> = line.split_whitespace().collect();
    let [protocol, local, foreign, .., pid] = fields.as_slice() else {
        return None;
    };
    match *protocol {
        "TCP" if fields.len() == 5 && endpoint(foreign)?.1 == 0 => {}
        "UDP" if fields.len() == 4 => {}
        _ => return None,
    }
    let (address, port) = endpoint(local)?;
    Some(Listener {
        protocol: (*protocol).to_owned(),
        address,
        port,
        pid: pid.parse().ok()?,
    })
}

pub fn windows_executable(name: &str) -> Result<PathBuf, String> {
    std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .map(|root| root.join(name))
        .ok_or_else(|| "Windows SystemRoot is unavailable.".to_owned())
}

pub fn netstat_output() -> Result<String, String> {
    let output = background_command(windows_executable("System32/netstat.exe")?)
        .arg("-ano")
        .output()
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err("Could not inspect local sockets.".into());
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

#[tauri::command]
pub async fn port_snapshot() -> Result<Vec<Listener>, String> {
    tauri::async_runtime::spawn_blocking(local_listeners)
        .await
        .map_err(|error| error.to_string())?
}

pub(crate) fn local_listeners() -> Result<Vec<Listener>, String> {
    let unique: HashSet<_> = netstat_output()?
        .lines()
        .filter_map(parse_listener)
        .collect();
    let mut listeners: Vec<_> = unique.into_iter().collect();
    listeners.sort_by(|a, b| {
        (a.port, &a.protocol, &a.address, a.pid).cmp(&(b.port, &b.protocol, &b.address, b.pid))
    });
    Ok(listeners)
}

#[tauri::command]
pub fn open_localhost(port: u16) -> Result<(), String> {
    if port == 0 {
        return Err("Enter a port between 1 and 65535.".into());
    }
    let explorer = windows_executable("explorer.exe")?;
    background_command(explorer)
        .arg(format!("http://localhost:{port}"))
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}
