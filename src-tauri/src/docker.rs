use crate::process::{background_command, find_program};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::PathBuf;

pub const LOCAL_ENGINE: &str = "npipe:////./pipe/docker_engine";

pub fn executable() -> Result<PathBuf, String> {
    find_program("docker.exe").ok_or_else(|| "Docker CLI could not be found on PATH.".into())
}

pub fn validate_id(id: &str) -> Result<(), String> {
    if (12..=64).contains(&id.len()) && id.bytes().all(|byte| byte.is_ascii_hexdigit()) {
        Ok(())
    } else {
        Err("Invalid Docker container ID.".into())
    }
}

fn docker(args: &[&str]) -> Result<String, String> {
    let output = background_command(executable()?)
        .env_remove("DOCKER_CONTEXT")
        .env_remove("DOCKER_HOST")
        .args(["--host", LOCAL_ENGINE])
        .args(args)
        .output()
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        let message = String::from_utf8_lossy(&output.stderr);
        return Err(message.trim().chars().take(1800).collect());
    }
    let mut bytes = output.stdout;
    if args.get(1) == Some(&"logs") {
        bytes.extend(output.stderr);
    }
    let start = bytes.len().saturating_sub(512 * 1024);
    Ok(String::from_utf8_lossy(&bytes[start..]).into_owned())
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum Inventory {
    Containers,
    Stats,
    Images,
    Volumes,
    Networks,
}

#[tauri::command]
pub async fn docker_inventory(kind: Inventory) -> Result<Vec<Value>, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let args: &[&str] = match kind {
            Inventory::Containers => &["container", "ls", "--all", "--no-trunc"],
            Inventory::Stats => &["stats", "--no-stream", "--no-trunc"],
            Inventory::Images => &["image", "ls"],
            Inventory::Volumes => &["volume", "ls"],
            Inventory::Networks => &["network", "ls"],
        };
        let args = [args, &["--format", "{{json .}}"]].concat();
        docker(&args)?
            .lines()
            .filter(|line| !line.trim().is_empty())
            .map(|line| {
                serde_json::from_str(line)
                    .map_err(|_| "Docker returned malformed inventory.".to_owned())
            })
            .collect()
    })
    .await
    .map_err(|error| error.to_string())?
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Action {
    Start,
    Stop,
    Restart,
}

#[tauri::command]
pub async fn docker_control(id: String, action: Action) -> Result<(), String> {
    validate_id(&id)?;
    tauri::async_runtime::spawn_blocking(move || {
        let verb = match action {
            Action::Start => "start",
            Action::Stop => "stop",
            Action::Restart => "restart",
        };
        docker(&["container", verb, &id]).map(|_| ())
    })
    .await
    .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn docker_logs(id: String) -> Result<String, String> {
    validate_id(&id)?;
    tauri::async_runtime::spawn_blocking(move || {
        docker(&["container", "logs", "--tail", "200", "--timestamps", &id])
    })
    .await
    .map_err(|error| error.to_string())?
}
