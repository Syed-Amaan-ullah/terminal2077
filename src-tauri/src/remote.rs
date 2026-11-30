use portable_pty::CommandBuilder;
use serde::Deserialize;
use std::{
    io::Write,
    net::Ipv6Addr,
    path::{Path, PathBuf},
    process::Stdio,
};

#[derive(Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Target {
    Ssh {
        host: String,
        user: String,
        port: u16,
        key: Option<String>,
    },
    Sftp {
        host: String,
        user: String,
        port: u16,
        key: Option<String>,
    },
    Docker {
        id: String,
        shell: ContainerShell,
    },
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ContainerShell {
    Sh,
    Bash,
    Cmd,
    PowerShell,
}

fn openssh(
    host: String,
    user: String,
    port: u16,
    key: Option<String>,
    sftp: bool,
) -> Result<CommandBuilder, String> {
    let hostname = host.trim_matches(['[', ']']);
    let dns_name = hostname
        .as_bytes()
        .first()
        .is_some_and(u8::is_ascii_alphanumeric)
        && hostname.len() <= 253
        && hostname
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'.' | b'-' | b'_'));
    if (!dns_name && hostname.parse::<Ipv6Addr>().is_err())
        || port == 0
        || user.is_empty()
        || user.len() > 128
        || !user
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.'))
    {
        return Err("Enter a valid SSH host, username, and port.".into());
    }
    let executable = if sftp { "sftp.exe" } else { "ssh.exe" };
    let path = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .map(|root| root.join("System32/OpenSSH").join(executable))
        .filter(|path| path.is_file())
        .or_else(|| crate::process::find_program(executable))
        .ok_or("Windows OpenSSH Client is not available.")?;
    let mut command = CommandBuilder::new(path);
    command.args([
        if sftp { "-P" } else { "-p" },
        &port.to_string(),
        "-o",
        "ForwardAgent=no",
    ]);
    if let Some(key) = key.filter(|key| !key.is_empty()) {
        let file = Path::new(&key);
        if !file.is_absolute() || !file.is_file() {
            return Err("Choose an existing absolute SSH private-key path.".into());
        }
        command.arg("-i");
        command.arg(file.as_os_str());
    }
    let destination = if hostname.contains(':') && sftp {
        format!("{user}@[{hostname}]")
    } else {
        format!("{user}@{hostname}")
    };
    command.args(["--", &destination]);
    Ok(command)
}

impl Target {
    pub fn command(self) -> Result<CommandBuilder, String> {
        let mut command = match self {
            Self::Ssh {
                host,
                user,
                port,
                key,
            } => openssh(host, user, port, key, false)?,
            Self::Sftp {
                host,
                user,
                port,
                key,
            } => openssh(host, user, port, key, true)?,
            Self::Docker { id, shell } => {
                crate::docker::validate_id(&id)?;
                let mut command = CommandBuilder::new(crate::docker::executable()?);
                command.env_remove("DOCKER_CONTEXT");
                command.env_remove("DOCKER_HOST");
                let binary = match shell {
                    ContainerShell::Sh => "sh",
                    ContainerShell::Bash => "bash",
                    ContainerShell::Cmd => "cmd.exe",
                    ContainerShell::PowerShell => "powershell.exe",
                };
                command.args([
                    "--host",
                    crate::docker::LOCAL_ENGINE,
                    "exec",
                    "-it",
                    &id,
                    binary,
                ]);
                command
            }
        };
        command.env("TERM", "xterm-256color");
        Ok(command)
    }
}

#[tauri::command]
pub async fn sftp_directory(target: Target, path: String) -> Result<String, String> {
    let Target::Sftp {
        host,
        user,
        port,
        key,
    } = target
    else {
        return Err("Select an SFTP profile.".into());
    };
    if path.is_empty()
        || path.len() > 1024
        || path
            .chars()
            .any(|ch| ch.is_control() || matches!(ch, '"' | '\\' | '*' | '?' | '[' | ']'))
    {
        return Err("Enter a literal remote directory path without wildcard characters.".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        let ssh = openssh(host, user, port, key, true)?;
        let argv = ssh.get_argv();
        let path = if path.starts_with('-') {
            format!("./{path}")
        } else {
            path
        };
        let mut child = crate::process::background_command(&argv[0])
            .args([
                "-b",
                "-",
                "-o",
                "BatchMode=yes",
                "-o",
                "StrictHostKeyChecking=yes",
                "-o",
                "ConnectTimeout=8",
                "-o",
                "ServerAliveInterval=4",
                "-o",
                "ServerAliveCountMax=2",
            ])
            .args(&argv[1..])
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .map_err(|error| error.to_string())?;
        let written = child
            .stdin
            .take()
            .ok_or("SFTP input is unavailable.")
            .and_then(|mut input| {
                writeln!(input, "ls -la \"{path}\"")
                    .map_err(|_| "Could not send the SFTP directory request.")
            });
        if written.is_err() {
            let _ = child.kill();
        }
        let output = child
            .wait_with_output()
            .map_err(|error| error.to_string())?;
        written?;
        if !output.status.success() {
            return Err(String::from_utf8_lossy(&output.stderr)
                .trim()
                .chars()
                .take(1600)
                .collect());
        }
        Ok(String::from_utf8_lossy(&output.stdout)
            .chars()
            .take(160_000)
            .collect())
    })
    .await
    .map_err(|error| error.to_string())?
}
