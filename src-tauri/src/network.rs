use crate::{
    operations::{netstat_output, windows_executable},
    process::background_command,
};
use serde::Serialize;
use std::{
    net::{Ipv4Addr, SocketAddr, TcpStream},
    time::{Duration, Instant},
};

#[derive(Serialize)]
pub struct Connection {
    local: String,
    remote: String,
    state: String,
    pid: u32,
}

#[tauri::command]
pub async fn network_connections() -> Result<Vec<Connection>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        Ok(netstat_output()?
            .lines()
            .filter_map(|line| {
                let fields: Vec<_> = line.split_whitespace().collect();
                let ["TCP", local, remote, state, pid] = fields.as_slice() else {
                    return None;
                };
                if remote.rsplit_once(':')?.1 == "0" {
                    return None;
                }
                Some(Connection {
                    local: (*local).into(),
                    remote: (*remote).into(),
                    state: (*state).into(),
                    pid: pid.parse().ok()?,
                })
            })
            .collect())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn network_configuration() -> Result<String, String> {
    tauri::async_runtime::spawn_blocking(|| read_configuration(true))
        .await
        .map_err(|error| error.to_string())?
}

pub(crate) fn read_configuration(full: bool) -> Result<String, String> {
    let mut command = background_command(windows_executable("System32/ipconfig.exe")?);
    if full {
        command.arg("/all");
    }
    let result = command.output().map_err(|error| error.to_string())?;
    if !result.status.success() {
        return Err("Could not read interface and DNS configuration.".into());
    }
    Ok(String::from_utf8_lossy(&result.stdout).into_owned())
}

#[tauri::command]
pub async fn measure_local_port(port: u16) -> Result<f64, String> {
    if port == 0 {
        return Err("Enter a valid localhost port.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let start = Instant::now();
        TcpStream::connect_timeout(
            &SocketAddr::from((Ipv4Addr::LOCALHOST, port)),
            Duration::from_secs(2),
        )
        .map_err(|_| "No TCP connection to 127.0.0.1 on that port.")?;
        Ok(start.elapsed().as_secs_f64() * 1000.)
    })
    .await
    .map_err(|error| error.to_string())?
}
