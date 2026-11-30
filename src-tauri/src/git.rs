use crate::process::background_command;
use serde::Serialize;
use std::{
    env,
    io::Read,
    path::{Path, PathBuf},
    process::{Command, Stdio},
};

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Repository {
    root: String,
    branch: String,
    upstream: Option<String>,
    ahead: u32,
    behind: u32,
    files: Vec<ChangedFile>,
    commits: Vec<Commit>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ChangedFile {
    path: String,
    original_path: Option<String>,
    index: char,
    working_tree: char,
    conflict: bool,
}

#[derive(Serialize)]
struct Commit {
    hash: String,
    subject: String,
    author: String,
    date: String,
}

#[derive(Serialize)]
pub struct Diff {
    content: String,
    truncated: bool,
}

fn git_command(root: &Path) -> Result<Command, String> {
    let name = if cfg!(windows) { "git.exe" } else { "git" };
    let path = env::var_os("PATH").ok_or("Git is unavailable on PATH.")?;
    let executable = env::split_paths(&path)
        .filter(|path| path.is_absolute())
        .map(|path| path.join(name))
        .find(|candidate| candidate.is_file())
        .ok_or("Git is unavailable on PATH. Install Git and reopen Terminal 2077.")?;
    let mut command = background_command(executable);
    command
        .arg("--no-pager")
        .arg("--no-optional-locks")
        .arg("-c")
        .arg("core.fsmonitor=false")
        .arg("-C")
        .arg(root)
        .stdin(Stdio::null());
    Ok(command)
}

fn git_output(root: &Path, args: &[&str]) -> Result<String, String> {
    let output = git_command(root)?
        .args(args)
        .output()
        .map_err(|error| error.to_string())?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_owned());
    }
    Ok(String::from_utf8_lossy(&output.stdout).into_owned())
}

fn repository(path: Option<String>) -> Result<Repository, String> {
    let cwd = env::current_dir().map_err(|error| error.to_string())?;
    let directory = path
        .filter(|value| !value.is_empty())
        .map(PathBuf::from)
        .unwrap_or(cwd);
    if !directory.is_dir() {
        return Err("Enter an existing repository folder.".into());
    }
    let root = git_output(&directory, &["rev-parse", "--show-toplevel"])?;
    let root = root.trim_end_matches(['\r', '\n']);
    let status = git_output(
        Path::new(root),
        &["status", "--porcelain=v2", "--branch", "-z"],
    )?;
    let mut result = Repository {
        root: root.to_owned(),
        ..Repository::default()
    };
    let has_commits = parse_status(&status, &mut result);
    if has_commits {
        let output = git_output(
            Path::new(root),
            &[
                "-c",
                "log.showSignature=false",
                "log",
                "-z",
                "-n",
                "24",
                "--no-notes",
                "--encoding=UTF-8",
                "--date=short",
                "--format=%h%x00%s%x00%an%x00%ad",
            ],
        )?;
        let fields = output
            .trim_end_matches('\0')
            .split('\0')
            .collect::<Vec<_>>();
        result.commits = fields
            .chunks_exact(4)
            .map(|record| Commit {
                hash: record[0].into(),
                subject: record[1].into(),
                author: record[2].into(),
                date: record[3].into(),
            })
            .collect();
    }
    Ok(result)
}

fn parse_status(status: &str, result: &mut Repository) -> bool {
    let mut has_commits = false;
    let mut records = status.split('\0');
    while let Some(record) = records.next() {
        if let Some(oid) = record.strip_prefix("# branch.oid ") {
            has_commits = oid != "(initial)";
        } else if let Some(head) = record.strip_prefix("# branch.head ") {
            result.branch = if head == "(detached)" {
                "Detached HEAD".into()
            } else {
                head.into()
            };
        } else if let Some(upstream) = record.strip_prefix("# branch.upstream ") {
            result.upstream = Some(upstream.into());
        } else if let Some(counts) = record.strip_prefix("# branch.ab ") {
            if let Some((ahead, behind)) = counts.split_once(' ') {
                result.ahead = ahead.trim_start_matches('+').parse().unwrap_or_default();
                result.behind = behind.trim_start_matches('-').parse().unwrap_or_default();
            }
        } else if let Some(path) = record.strip_prefix("? ") {
            result.files.push(ChangedFile {
                path: path.into(),
                original_path: None,
                index: '?',
                working_tree: '?',
                conflict: false,
            });
        } else {
            let (fields, renamed, conflict) = match record.as_bytes().first() {
                Some(b'1') => (9, false, false),
                Some(b'2') => (10, true, false),
                Some(b'u') => (11, false, true),
                _ => continue,
            };
            let mut fields = record.splitn(fields, ' ');
            let mut flags = fields.nth(1).unwrap_or_default().chars();
            let original_path = if renamed {
                records.next().map(str::to_owned)
            } else {
                None
            };
            if let (Some(index), Some(working_tree), Some(path)) =
                (flags.next(), flags.next(), fields.last())
            {
                result.files.push(ChangedFile {
                    path: path.into(),
                    original_path,
                    index,
                    working_tree,
                    conflict,
                });
            }
        }
    }
    has_commits
}

fn diff(
    root: String,
    path: String,
    original_path: Option<String>,
    staged: bool,
) -> Result<Diff, String> {
    const LIMIT: usize = 192 * 1024;
    let mut command = git_command(Path::new(&root))?;
    command.args([
        "--literal-pathspecs",
        "diff",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
    ]);
    if staged {
        command.arg("--cached");
    }
    command.arg("--").arg(&path);
    if let Some(original) = original_path {
        command.arg(original);
    }
    let mut child = command
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .map_err(|error| error.to_string())?;
    let mut bytes = Vec::new();
    let read = child
        .stdout
        .take()
        .expect("Git stdout must be piped")
        .take((LIMIT + 1) as u64)
        .read_to_end(&mut bytes);
    let truncated = bytes.len() > LIMIT;
    if truncated || read.is_err() {
        let _ = child.kill();
    }
    let status = child.wait().map_err(|error| error.to_string())?;
    read.map_err(|error| error.to_string())?;
    if !status.success() && !truncated {
        return Err("Git could not read this diff. Refresh the repository and try again.".into());
    }
    bytes.truncate(LIMIT);
    Ok(Diff {
        content: String::from_utf8_lossy(&bytes).into_owned(),
        truncated,
    })
}

#[tauri::command]
pub async fn git_snapshot(path: Option<String>) -> Result<Repository, String> {
    tauri::async_runtime::spawn_blocking(move || repository(path))
        .await
        .map_err(|error| error.to_string())?
}

#[tauri::command]
pub async fn git_diff(
    root: String,
    path: String,
    original_path: Option<String>,
    staged: bool,
) -> Result<Diff, String> {
    tauri::async_runtime::spawn_blocking(move || diff(root, path, original_path, staged))
        .await
        .map_err(|error| error.to_string())?
}
