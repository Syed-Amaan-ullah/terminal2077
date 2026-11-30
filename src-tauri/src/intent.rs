use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs::{self, OpenOptions},
    io::Read,
    path::{Component, Path, PathBuf},
    sync::{
        atomic::{AtomicU64, Ordering},
        Mutex,
    },
    time::{Duration, Instant},
};
use tauri::State;

#[derive(Clone, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct References {
    folder: Option<PathBuf>,
    file: Option<PathBuf>,
    folder_history: Vec<PathBuf>,
}

impl References {
    fn created_folder(&mut self, path: &Path) {
        self.folder = Some(path.to_path_buf());
        if self.folder_history.len() < 30 && !self.folder_history.iter().any(|item| item == path) {
            self.folder_history.push(path.to_path_buf());
        }
    }
}

#[derive(Deserialize)]
pub struct Context {
    root: PathBuf,
    cwd: PathBuf,
    #[serde(default)]
    references: References,
}

#[derive(Clone, Copy, PartialEq, Eq, PartialOrd, Ord, Serialize)]
#[serde(rename_all = "lowercase")]
enum Risk {
    Safe,
    Moderate,
    Review,
    Dangerous,
}

enum Action {
    MakeFolder(PathBuf),
    MakeFile(PathBuf),
    Navigate(PathBuf),
    List(PathBuf),
    Tree(PathBuf),
    ReadFile(PathBuf),
    FileDetails(PathBuf),
    Copy(PathBuf, PathBuf),
    Move(PathBuf, PathBuf),
    Delete(PathBuf, bool),
    Find(String, u64),
    Port(u16),
    Ports,
    Identity,
    WorkingDirectory,
    NetworkConfiguration(bool),
    Editor(PathBuf),
    Shell(String, Option<PathBuf>),
}

struct Step {
    action: Action,
    cwd: PathBuf,
    text: String,
    risk: Risk,
}
struct Plan {
    root: PathBuf,
    cwd: PathBuf,
    references: References,
    steps: Vec<Step>,
    risk: Risk,
    ai: bool,
}

#[derive(Default)]
pub struct Plans {
    serial: AtomicU64,
    pending: Mutex<HashMap<u64, (Instant, Plan)>>,
}

#[derive(Serialize)]
pub struct Preview {
    id: u64,
    risk: Risk,
    steps: Vec<String>,
    commands: Vec<String>,
    review: bool,
}

#[derive(Serialize)]
pub struct ResultView {
    cwd: PathBuf,
    references: References,
    lines: Vec<String>,
    shell: Option<ShellLaunch>,
}

#[derive(Serialize)]
struct ShellLaunch {
    cwd: PathBuf,
    command: String,
}

fn error(reason: impl std::fmt::Display) -> String {
    reason.to_string()
}

fn canonical(path: &Path) -> Result<PathBuf, String> {
    let resolved = fs::canonicalize(path).map_err(error)?;
    #[cfg(windows)]
    if let Some(value) = resolved
        .to_str()
        .and_then(|value| value.strip_prefix(r"\\?\"))
    {
        if value.starts_with("UNC\\") {
            return Err("Choose a local working folder.".into());
        }
        if value.as_bytes().get(1) == Some(&b':') {
            return Ok(PathBuf::from(value));
        }
    }
    Ok(resolved)
}

fn is_link(metadata: &fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        if metadata.file_attributes() & 0x400 != 0 {
            return true;
        }
    }
    metadata.file_type().is_symlink()
}

fn checked(root: &Path, path: &Path, create: bool) -> Result<PathBuf, String> {
    let relative = path
        .strip_prefix(root)
        .map_err(|_| "Path is outside the working folder.")?;
    let mut current = root.to_path_buf();
    if canonical(root)? != root {
        return Err("The working folder changed. Open a new plan.".into());
    }
    let mut parts = relative.components().peekable();
    while let Some(component) = parts.next() {
        let Component::Normal(name) = component else {
            return Err("Path traversal is unavailable.".into());
        };
        current.push(name);
        let last = parts.peek().is_none();
        match fs::symlink_metadata(&current) {
            Ok(metadata) => {
                if is_link(&metadata) {
                    return Err(
                        "Symbolic links and junctions are unavailable in Natural mode.".into(),
                    );
                }
                if !last && !metadata.is_dir() {
                    return Err("A parent path is not a directory.".into());
                }
                if last && create {
                    return Err("The destination already exists.".into());
                }
            }
            Err(reason) if last && create && reason.kind() == std::io::ErrorKind::NotFound => {}
            Err(reason) => return Err(error(reason)),
        }
    }
    if create && current == root {
        return Err("Choose a name inside the working folder.".into());
    }
    Ok(current)
}

fn relative_name(input: &str) -> Result<PathBuf, String> {
    let cleaned = input.trim().trim_matches('"').trim_matches('\'').trim();
    if cleaned == "." || cleaned.eq_ignore_ascii_case("here") {
        return Ok(PathBuf::new());
    }
    if cleaned.is_empty() || cleaned.len() > 260 {
        return Err("Enter a specific relative file or folder name.".into());
    }
    let mut path = PathBuf::new();
    for piece in cleaned.split(['/', '\\']) {
        if piece.is_empty()
            || piece == "."
            || piece == ".."
            || piece.ends_with(['.', ' '])
            || piece
                .chars()
                .any(|ch| ch.is_control() || matches!(ch, ':' | '<' | '>' | '"' | '|' | '?' | '*'))
        {
            return Err(
                "Use a relative path inside the working folder without traversal or wildcards."
                    .into(),
            );
        }
        let stem = piece
            .split('.')
            .next()
            .unwrap_or("")
            .trim_end()
            .to_ascii_uppercase();
        if matches!(
            stem.as_str(),
            "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$"
        ) || (stem.starts_with("COM") || stem.starts_with("LPT")) && stem.chars().count() == 4
        {
            return Err("Windows reserves that file name.".into());
        }
        path.push(piece);
    }
    Ok(path)
}

struct Scope {
    root: PathBuf,
    cwd: PathBuf,
    references: References,
}
impl Scope {
    fn new(context: Context) -> Result<Self, String> {
        if !context.root.is_absolute() || !context.cwd.is_absolute() {
            return Err("Select a local working folder first.".into());
        }
        let root = canonical(&context.root)?;
        let cwd = canonical(&context.cwd)?;
        if root.parent().is_none() || !root.is_dir() || !cwd.is_dir() || !cwd.starts_with(&root) {
            return Err("Select a working folder inside the project.".into());
        }
        Ok(Self {
            root,
            cwd,
            references: context.references,
        })
    }

    fn path(&self, input: &str, folder: bool) -> Result<PathBuf, String> {
        let lower = input.trim().to_ascii_lowercase();
        if let Some(index) = [
            "the first folder",
            "the second folder",
            "the third folder",
            "the fourth folder",
        ]
        .iter()
        .position(|name| *name == lower)
        {
            return self
                .references
                .folder_history
                .get(index)
                .filter(|path| path.starts_with(&self.root))
                .cloned()
                .ok_or_else(|| "That folder has not been named in this session.".into());
        }
        let reference = if matches!(
            lower.as_str(),
            "it" | "that"
                | "that folder"
                | "that file"
                | "previous file"
                | "previous folder"
                | "the previous file"
                | "the previous folder"
        ) {
            if folder || lower.contains("folder") {
                self.references.folder.as_ref()
            } else if lower.contains("file") {
                self.references.file.as_ref()
            } else {
                self.references
                    .file
                    .as_ref()
                    .or(self.references.folder.as_ref())
            }
        } else {
            return Ok(self.cwd.join(relative_name(input)?));
        };
        reference
            .filter(|path| path.starts_with(&self.root))
            .cloned()
            .ok_or_else(|| "Name the file or folder you mean first.".into())
    }
}

fn quoted(path: &Path) -> String {
    format!("'{}'", path.to_string_lossy().replace('\'', "''"))
}

static RULES: std::sync::LazyLock<Vec<regex::Regex>> = std::sync::LazyLock::new(|| {
    [
    r"(?i)^(?:create|make)\s+(?:a\s+)?(?:new\s+)?(?:folder|directory)\s+(?:(?:called|named)\s+)?(.+)$",
    r"(?i)^(?:(?:create|make)\s+(?:a\s+)?|i want\s+(?:a\s+)?)(.+?)\s+(?:folder|directory)$",
    r"(?i)^touch\s+(.+)$",
    r"(?i)^(?:go to|go inside|enter|change directory to|cd)\s+(.+)$",
    r"(?i)^(?:list|show)\s+(?:all\s+)?(?:files|folders|directory contents)(?:\s+in\s+(.+))?$",
    r"(?i)^(copy|rename|move)\s+(?:the\s+)?(.+?)\s+to\s+(.+)$",
    r"(?i)^(?:delete|remove)\s+(?:the\s+)?(file|folder|directory)\s+(.+)$",
    r"(?i)^find\s+(?:all\s+)?([a-z0-9]+)\s+files?(?:\s+(?:larger|bigger)\s+than\s+(\d+)\s*(kb|mb|gb|bytes?))?$",
    r"(?i)^(?:what is using|find (?:the )?process (?:using|on)|inspect)\s+port\s+(\d+)$",
    r"(?i)^open\s+(.+)\s+in\s+vs\s*code$",
    r"(?i)^(?:create|make|set up)\s+(?:a\s+)?(?:python\s+)?virtual environment(?:\s+(?:called|named)\s+([a-z0-9_-]+))?$",
    r"(?i)^(?:pip\s+)?install\s+(?:the\s+package\s+)?([a-z0-9][a-z0-9_.-]{0,79})$",
    r"(?i)^(?:run|execute)\s+(?:python\s+)?(.+\.py)$",
    r"(?i)^(?:create|make|set up)\s+(?:a\s+)?react\s+(?:project|app)\s+(?:(?:called|named)\s+)?([a-z0-9][a-z0-9_-]{0,79})$",
    r"(?i)^(?:run|start)\s+(?:the\s+|this\s+|my\s+)?project$",
    r"(?i)^run\s+(?:my\s+|the\s+)?python file$",
    r"(?i)^run\s+uvicorn\s+([a-z_][a-z0-9_.]*:[a-z_][a-z0-9_]*)(?:\s+(--reload))?$",
    r"(?i)^(?:create|make)\s+(?:an?\s+)?(?:empty\s+)?file\s+(?:(?:called|named)\s+)?(.+)$",
    r"(?i)^(?:create|make)\s+(?:an?\s+)?(.+?)\s+file$",
].into_iter().map(|pattern| regex::Regex::new(pattern).expect("valid intent pattern")).collect()
});

fn python_file(cwd: &Path) -> Result<PathBuf, String> {
    let files: Vec<_> = fs::read_dir(cwd)
        .map_err(error)?
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file()))
        .map(|entry| entry.path())
        .filter(|path| {
            path.extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("py"))
        })
        .take(2)
        .collect();
    match files.as_slice() {
        [file] => Ok(file.clone()),
        _ => Err("Name the Python file to run, such as run app.py.".into()),
    }
}

fn project_command(scope: &Scope) -> Result<String, String> {
    let package = scope.cwd.join("package.json");
    if checked(&scope.root, &package, false).is_ok()
        && package.metadata().is_ok_and(|file| file.len() < 256 * 1024)
    {
        let json: serde_json::Value =
            serde_json::from_str(&fs::read_to_string(package).map_err(error)?).map_err(error)?;
        for script in ["dev", "start"] {
            if json["scripts"][script].is_string() {
                return Ok(format!("npm.cmd run {script}"));
            }
        }
        return Err("package.json has no dev or start script.".into());
    }
    if checked(&scope.root, &scope.cwd.join("Cargo.toml"), false).is_ok() {
        return Ok("cargo run".into());
    }
    let file = python_file(&scope.cwd)?;
    Ok(format!("python {}", quoted(&file)))
}

fn delete_path(scope: &Scope, input: &str, directory: bool) -> Result<(Action, Risk), String> {
    let target = scope.path(input, directory)?;
    if scope.cwd.starts_with(&target) {
        return Err("Choose a specific file or empty folder below the working directory.".into());
    }
    Ok((Action::Delete(target, directory), Risk::Dangerous))
}

static PATH_PAIR: std::sync::LazyLock<regex::Regex> = std::sync::LazyLock::new(|| {
    regex::Regex::new(r#"^("[^"]+"|'[^']+'|[^\s"']+)\s+("[^"]+"|'[^']+'|[^\s"']+)$"#)
        .expect("valid path-pair pattern")
});

fn inspect_port(value: &str) -> Result<(Action, Risk), String> {
    value
        .parse::<u16>()
        .ok()
        .filter(|port| *port != 0)
        .map(|port| (Action::Port(port), Risk::Safe))
        .ok_or_else(|| "Enter a port between 1 and 65535.".into())
}

fn parse_shortcut(text: &str, scope: &Scope) -> Option<Result<(Action, Risk), String>> {
    let (verb, tail) = text.split_once(char::is_whitespace).unwrap_or((text, ""));
    let verb = verb.to_ascii_lowercase();
    let argument = tail.trim();
    let parent = || {
        scope
            .cwd
            .parent()
            .filter(|path| path.starts_with(&scope.root))
            .map(|path| (Action::Navigate(path.to_path_buf()), Risk::Safe))
            .ok_or_else(|| "Already at the Natural mode root.".into())
    };
    let folder = |input| scope.path(input, true);
    let here = || if argument.is_empty() { "." } else { argument };
    Some(match (verb.as_str(), argument) {
        ("back" | "up" | "cd..", "") | ("cd", "..") => parent(),
        ("home" | "root", "") => Ok((Action::Navigate(scope.root.clone()), Risk::Safe)),
        ("cd" | "pwd", "") => Ok((Action::WorkingDirectory, Risk::Safe)),
        ("whoami", "") => Ok((Action::Identity, Risk::Safe)),
        ("ports", "") => Ok((Action::Ports, Risk::Safe)),
        ("port", value) => inspect_port(value),
        ("ip" | "ipconfig", "") => Ok((Action::NetworkConfiguration(false), Risk::Safe)),
        ("ip" | "ipconfig", flag) if flag.eq_ignore_ascii_case("/all") => {
            Ok((Action::NetworkConfiguration(true), Risk::Safe))
        }
        ("mkdir" | "md", value) => {
            folder(value).map(|path| (Action::MakeFolder(path), Risk::Moderate))
        }
        ("list", "") | ("ls" | "dir", _) => {
            folder(here()).map(|path| (Action::List(path), Risk::Safe))
        }
        ("tree", _) => folder(here()).map(|path| (Action::Tree(path), Risk::Safe)),
        ("read" | "cat" | "type", value) => scope
            .path(value, false)
            .map(|path| (Action::ReadFile(path), Risk::Safe)),
        ("info" | "stat", _) => scope
            .path(here(), false)
            .map(|path| (Action::FileDetails(path), Risk::Safe)),
        ("code", _) => scope
            .path(here(), false)
            .map(|path| (Action::Editor(path), Risk::Moderate)),
        ("find", value) if value.starts_with('.') => {
            let extension = &value[1..];
            if extension.is_empty()
                || extension.len() > 32
                || !extension.bytes().all(|byte| byte.is_ascii_alphanumeric())
            {
                Err("Enter a file extension, such as find .pdf.".into())
            } else {
                Ok((Action::Find(extension.to_ascii_lowercase(), 0), Risk::Safe))
            }
        }
        ("del" | "rm", value) => delete_path(scope, value, false),
        ("rmdir" | "rd", value) => delete_path(scope, value, true),
        ("cp" | "mv" | "ren", value) => (|| {
            let paths = PATH_PAIR
                .captures(value)
                .ok_or("Enter a source and destination. Quote paths containing spaces.")?;
            let source = scope.path(&paths[1], false)?;
            let destination = scope.path(&paths[2], false)?;
            let action = if verb == "cp" {
                Action::Copy(source, destination)
            } else {
                Action::Move(source, destination)
            };
            Ok((action, Risk::Moderate))
        })(),
        _ => return None,
    })
}

fn parse(request: &str, scope: &Scope) -> Result<(Action, Risk), String> {
    let text = request.trim();
    let text = if !text.ends_with("..") && !text.ends_with(" .") {
        text.strip_suffix('.').unwrap_or(text)
    } else {
        text
    };
    if let Some(parsed) = parse_shortcut(text, scope) {
        return parsed;
    }
    let invalid =
        "Describe a supported task with a specific name, for example create backend or list.";
    for (index, rule) in RULES.iter().enumerate() {
        let Some(capture) = rule.captures(text) else {
            continue;
        };
        let field = |i| capture.get(i).map(|value| value.as_str()).unwrap_or("");
        let folder = |value| scope.path(value, true);
        let file = |value| scope.path(value, false);
        let launch = |command| Ok((Action::Shell(command, None), Risk::Review));
        return match index {
            0 | 1 => Ok((Action::MakeFolder(folder(field(1))?), Risk::Moderate)),
            2 | 17 | 18 => Ok((Action::MakeFile(file(field(1))?), Risk::Moderate)),
            3 => {
                let value = field(1);
                let name = if value.to_ascii_lowercase().ends_with(" folder")
                    && !value.to_ascii_lowercase().starts_with("the ")
                {
                    &value[..value.len() - 7]
                } else {
                    value
                };
                Ok((Action::Navigate(folder(name)?), Risk::Safe))
            }
            4 => Ok((
                Action::List(folder(if field(1).is_empty() { "." } else { field(1) })?),
                Risk::Safe,
            )),
            5 => {
                let source = if field(2).eq_ignore_ascii_case("the previous file") {
                    file(field(2))?
                } else {
                    file(field(2).strip_prefix("file ").unwrap_or(field(2)))?
                };
                let target = file(field(3))?;
                let action = if field(1).eq_ignore_ascii_case("copy") {
                    Action::Copy(source, target)
                } else {
                    Action::Move(source, target)
                };
                Ok((action, Risk::Moderate))
            }
            6 => {
                let dir = !field(1).eq_ignore_ascii_case("file");
                delete_path(scope, field(2), dir)
            }
            7 => {
                let ext = match field(1).to_ascii_lowercase().as_str() {
                    "python" => "py".into(),
                    other => other.into(),
                };
                let scale = match field(3).to_ascii_lowercase().as_str() {
                    "gb" => 1_000_000_000,
                    "mb" => 1_000_000,
                    "kb" => 1000,
                    _ => 1,
                };
                Ok((
                    Action::Find(
                        ext,
                        field(2).parse::<u64>().unwrap_or(0).saturating_mul(scale),
                    ),
                    Risk::Safe,
                ))
            }
            8 => inspect_port(field(1)),
            9 => {
                let name = field(1);
                Ok((
                    Action::Editor(
                        if matches!(
                            name.to_ascii_lowercase().as_str(),
                            "this folder" | "here" | "this directory"
                        ) {
                            scope.cwd.clone()
                        } else {
                            file(name)?
                        },
                    ),
                    Risk::Moderate,
                ))
            }
            10 => {
                let path = scope.cwd.join(relative_name(if field(1).is_empty() {
                    "venv"
                } else {
                    field(1)
                })?);
                Ok((
                    Action::Shell(format!("python -m venv {}", quoted(&path)), Some(path)),
                    Risk::Review,
                ))
            }
            11 => launch(format!("python -m pip install {}", field(1))),
            12 => {
                let path = file(field(1))?;
                checked(&scope.root, &path, false)?;
                if !path.is_file() {
                    return Err("The Python file does not exist.".into());
                }
                launch(format!("python {}", quoted(&path)))
            }
            13 => {
                let name = relative_name(field(1))?;
                let path = scope.cwd.join(&name);
                let arg = quoted(&name);
                Ok((Action::Shell(format!("npm.cmd create vite@latest {arg} -- --template react --no-interactive; if ($LASTEXITCODE -eq 0) {{ Set-Location -LiteralPath {arg} -ErrorAction Stop; npm.cmd install }}"), Some(path)), Risk::Review))
            }
            14 => launch(project_command(scope)?),
            15 => launch(format!("python {}", quoted(&python_file(&scope.cwd)?))),
            16 => {
                let venv = scope.cwd.join("venv/Scripts/python.exe");
                let python = if checked(&scope.root, &venv, false).is_ok() && venv.is_file() {
                    format!("& {}", quoted(&venv))
                } else {
                    "python".into()
                };
                launch(
                    format!("{python} -m uvicorn {} {}", field(1), field(2))
                        .trim()
                        .to_owned(),
                )
            }
            _ => Err(invalid.into()),
        };
    }
    let (verb, value) = text.split_once(char::is_whitespace).unwrap_or((text, ""));
    if verb.eq_ignore_ascii_case("create") {
        return Ok((Action::MakeFolder(scope.path(value, true)?), Risk::Moderate));
    }
    if verb.eq_ignore_ascii_case("open") {
        if value.trim().is_empty() {
            return Err("Name the folder to open, such as open backend.".into());
        }
        return Ok((Action::Navigate(scope.path(value, true)?), Risk::Safe));
    }
    if verb.eq_ignore_ascii_case("list") {
        return Ok((Action::List(scope.path(value, true)?), Risk::Safe));
    }
    Err(invalid.into())
}

fn name(path: &Path) -> String {
    path.display().to_string()
}

fn build_plan(context: Context, requests: Vec<String>, ai: bool) -> Result<Plan, String> {
    if requests.is_empty()
        || requests.len() > 6
        || requests
            .iter()
            .any(|item| item.is_empty() || item.len() > 350 || item.contains(['\r', '\n']))
    {
        return Err("Enter one to six short steps, one per line.".into());
    }
    let mut scope = Scope::new(context)?;
    let cwd = scope.cwd.clone();
    let references = scope.references.clone();
    let mut steps = Vec::new();
    let mut max_risk = Risk::Safe;
    let count = requests.len();
    for (index, request) in requests.into_iter().enumerate() {
        let (action, risk) = parse(&request, &scope)?;
        let step_cwd = scope.cwd.clone();
        let text = match &action {
            Action::MakeFolder(path) => {
                scope.references.created_folder(path);
                format!("Create folder {}", name(path))
            }
            Action::MakeFile(path) => {
                scope.references.file = Some(path.clone());
                format!("Create empty file {}", name(path))
            }
            Action::Navigate(path) => {
                scope.references.folder = Some(path.clone());
                scope.cwd = path.clone();
                format!("Change Natural mode folder to {}", name(path))
            }
            Action::List(path) => format!("List files and folders in {}", name(path)),
            Action::Tree(path) => format!("Show up to three levels under {}", name(path)),
            Action::ReadFile(path) => {
                scope.references.file = Some(path.clone());
                format!("Preview text from {}", name(path))
            }
            Action::FileDetails(path) => format!("Show details for {}", name(path)),
            Action::Copy(from, to) => {
                scope.references.file = Some(to.clone());
                format!("Copy {} to {}", name(from), name(to))
            }
            Action::Move(from, to) => {
                scope.references.file = Some(to.clone());
                format!("Move or rename {} to {}", name(from), name(to))
            }
            Action::Delete(path, dir) => format!(
                "Delete {} {}",
                if *dir { "empty folder" } else { "file" },
                name(path)
            ),
            Action::Find(ext, min) => format!(
                "Find .{ext} files{} in {}",
                if *min > 0 {
                    format!(" larger than {min} bytes")
                } else {
                    String::new()
                },
                name(&scope.cwd)
            ),
            Action::Port(port) => format!("Inspect local port {port}"),
            Action::Ports => "Show local TCP listeners and UDP endpoints".into(),
            Action::Identity => "Show the current Windows account".into(),
            Action::WorkingDirectory => "Show the current Natural mode folder".into(),
            Action::NetworkConfiguration(_) => "Show local IP configuration".into(),
            Action::Editor(path) => format!("Open {} in VS Code", name(path)),
            Action::Shell(command, scaffold) => {
                if index != count - 1 {
                    return Err("A PowerShell launch must be the last step in a workflow.".into());
                }
                if let Some(path) = scaffold
                    .as_ref()
                    .filter(|_| command.starts_with("npm.cmd create "))
                {
                    format!("Scaffold React in {} and install dependencies", name(path))
                } else if let Some(path) = scaffold {
                    format!("Create a Python virtual environment in {}", name(path))
                } else {
                    format!(
                        "Run the reviewed command in a new PowerShell tab at {}",
                        name(&scope.cwd)
                    )
                }
            }
        };
        max_risk = max_risk.max(risk);
        steps.push(Step {
            action,
            cwd: step_cwd,
            text,
            risk,
        });
    }
    Ok(Plan {
        root: scope.root,
        cwd,
        references,
        steps,
        risk: max_risk,
        ai,
    })
}

fn store(plans: &Plans, plan: Plan) -> Result<Preview, String> {
    let mut registry = plans.pending.lock().map_err(error)?;
    registry.retain(|_, (created, _)| created.elapsed() < Duration::from_secs(300));
    if registry.len() >= 64 {
        if let Some(id) = registry.keys().min().copied() {
            registry.remove(&id);
        }
    }
    let id = plans.serial.fetch_add(1, Ordering::Relaxed) + 1;
    let preview = Preview {
        id,
        risk: plan.risk,
        steps: plan.steps.iter().map(|step| step.text.clone()).collect(),
        commands: plan
            .steps
            .iter()
            .filter_map(|step| match &step.action {
                Action::Shell(command, _) => Some(command.clone()),
                _ => None,
            })
            .collect(),
        review: plan.ai
            || plan.steps.len() > 1
            || plan
                .steps
                .iter()
                .any(|step| matches!(step.risk, Risk::Dangerous | Risk::Review)),
    };
    registry.insert(id, (Instant::now(), plan));
    Ok(preview)
}

#[tauri::command]
pub async fn plan_intent(
    context: Context,
    requests: Vec<String>,
    plans: State<'_, Plans>,
) -> Result<Preview, String> {
    let plan = tauri::async_runtime::spawn_blocking(move || build_plan(context, requests, false))
        .await
        .map_err(error)??;
    store(&plans, plan)
}

#[tauri::command]
pub async fn plan_ai_intent(
    context: Context,
    prompt: String,
    model: String,
    plans: State<'_, Plans>,
) -> Result<Preview, String> {
    if prompt.trim().is_empty() || prompt.len() > 3000 {
        return Err("Enter a request of up to 3,000 characters.".into());
    }
    let instructions = format!("Translate the user's task below into a JSON array of 1 to 6 short supported intents. Respond with JSON only. Allowed: create a folder called name, create file name, go to folder, list all files, rename name to name, copy name to name, move name to name, delete file name, delete folder name (empty only), find all Python files larger than 10 MB, inspect port 3000, open this folder in VS Code, create a Python virtual environment, install a package by name, run app.py, create a React project called name, run the project, run uvicorn main:app --reload. Return [] if unsupported. Never emit commands, scripts, absolute paths, hidden steps, or shell operators. User request: {prompt}");
    let reply = crate::assistant::assistant_chat(
        model,
        vec![crate::assistant::Message::user(instructions)],
    )
    .await?;
    let text = reply
        .trim()
        .strip_prefix("```json")
        .and_then(|part| part.strip_suffix("```"))
        .unwrap_or(reply.trim())
        .trim();
    let requests: Vec<String> =
        serde_json::from_str(text).map_err(|_| "The model did not return a supported plan.")?;
    let plan = tauri::async_runtime::spawn_blocking(move || build_plan(context, requests, true))
        .await
        .map_err(error)??;
    store(&plans, plan)
}

#[derive(Clone, Copy)]
enum FileListing<'a> {
    Flat,
    Tree,
    Search(&'a str, u64),
}

fn files(root: &Path, cwd: &Path, listing: FileListing<'_>) -> Result<Vec<String>, String> {
    let mut dirs = vec![(checked(root, cwd, false)?, 0)];
    let mut lines = Vec::new();
    let mut seen = 0;
    while let Some((dir, depth)) = dirs.pop() {
        let dir = checked(root, &dir, false)?;
        let entries = fs::read_dir(&dir).map_err(error)?;
        for entry in entries.flatten() {
            seen += 1;
            if seen > 20_000 || lines.len() >= 400 {
                lines.push("Showing the first results within the search limit.".into());
                return Ok(lines);
            }
            let path = entry.path();
            let Ok(metadata) = fs::symlink_metadata(&path) else {
                continue;
            };
            if is_link(&metadata) {
                continue;
            }
            if let FileListing::Search(ext, min) = listing {
                if metadata.is_dir() {
                    dirs.push((path, depth + 1));
                } else if metadata.is_file()
                    && path
                        .extension()
                        .is_some_and(|value| value.eq_ignore_ascii_case(ext))
                    && (min == 0 || metadata.len() > min)
                {
                    lines.push(format!(
                        "{}  ({} bytes)",
                        name(path.strip_prefix(cwd).unwrap_or(&path)),
                        metadata.len()
                    ));
                }
            } else {
                let label = if matches!(listing, FileListing::Tree) {
                    if metadata.is_dir() && depth < 2 {
                        dirs.push((path.clone(), depth + 1));
                    }
                    name(path.strip_prefix(cwd).unwrap_or(&path))
                } else {
                    entry.file_name().to_string_lossy().into_owned()
                };
                lines.push(format!(
                    "{}{}",
                    label,
                    if metadata.is_dir() { "/" } else { "" }
                ));
            }
        }
    }
    lines.sort_unstable();
    if lines.is_empty() {
        lines.push(
            if matches!(listing, FileListing::Search(..)) {
                "No matching files."
            } else {
                "This folder is empty."
            }
            .into(),
        );
    }
    Ok(lines)
}

fn preview_text(path: &Path) -> Result<String, String> {
    const LIMIT: usize = 16 * 1024;
    let file = fs::File::open(path).map_err(error)?;
    if !file.metadata().map_err(error)?.is_file() {
        return Err("Choose a text file to read.".into());
    }
    let mut bytes = Vec::new();
    file.take(LIMIT as u64 + 1)
        .read_to_end(&mut bytes)
        .map_err(error)?;
    let truncated = bytes.len() > LIMIT;
    bytes.truncate(LIMIT);
    if bytes.contains(&0) {
        return Err("Read supports UTF-8 text files.".into());
    }
    let text = match std::str::from_utf8(&bytes) {
        Ok(text) => text,
        Err(reason) if truncated && reason.error_len().is_none() => {
            std::str::from_utf8(&bytes[..reason.valid_up_to()]).map_err(error)?
        }
        Err(_) => return Err("Read supports UTF-8 text files.".into()),
    };
    let text = text.trim_start_matches('\u{feff}');
    Ok(if truncated {
        format!("{text}\n\nShowing the first 16 KiB.")
    } else if text.is_empty() {
        "This file is empty.".into()
    } else {
        text.into()
    })
}

fn execute(plan: Plan) -> Result<ResultView, String> {
    let mut output = ResultView {
        cwd: plan.cwd,
        references: plan.references,
        lines: Vec::new(),
        shell: None,
    };
    for step in plan.steps {
        let operation = (|| -> Result<(), String> {
            checked(&plan.root, &step.cwd, false)?;
            match step.action {
                Action::MakeFolder(path) => {
                    fs::create_dir(checked(&plan.root, &path, true)?).map_err(error)?;
                    output.references.created_folder(&path);
                }
                Action::MakeFile(path) => {
                    OpenOptions::new()
                        .write(true)
                        .create_new(true)
                        .open(checked(&plan.root, &path, true)?)
                        .map_err(error)?;
                    output.references.file = Some(path);
                }
                Action::Navigate(path) => {
                    if !checked(&plan.root, &path, false)?.is_dir() {
                        return Err("The destination is not a folder.".into());
                    }
                    output.cwd = path.clone();
                    output.references.folder = Some(path);
                }
                Action::List(path) => {
                    output
                        .lines
                        .extend(files(&plan.root, &path, FileListing::Flat)?)
                }
                Action::Tree(path) => {
                    output
                        .lines
                        .extend(files(&plan.root, &path, FileListing::Tree)?)
                }
                Action::ReadFile(path) => {
                    let path = checked(&plan.root, &path, false)?;
                    output.lines.push(preview_text(&path)?);
                    output.references.file = Some(path);
                }
                Action::FileDetails(path) => {
                    let path = checked(&plan.root, &path, false)?;
                    let details = fs::metadata(&path).map_err(error)?;
                    if details.is_dir() {
                        output.lines.push(format!("Folder · {}", name(&path)));
                    } else {
                        output.lines.push(format!(
                            "File · {} · {} bytes",
                            name(&path),
                            details.len()
                        ));
                    }
                }
                Action::Copy(from, to) => {
                    let from = checked(&plan.root, &from, false)?;
                    let to = checked(&plan.root, &to, true)?;
                    let mut input = fs::File::open(&from).map_err(error)?;
                    if !input.metadata().map_err(error)?.is_file() {
                        return Err("Copy supports individual files.".into());
                    }
                    let mut destination = OpenOptions::new()
                        .write(true)
                        .create_new(true)
                        .open(&to)
                        .map_err(error)?;
                    if let Err(reason) = std::io::copy(&mut input, &mut destination) {
                        drop(destination);
                        let _ = fs::remove_file(&to);
                        return Err(error(reason));
                    }
                    output.references.file = Some(to);
                }
                Action::Move(from, to) => {
                    let from = checked(&plan.root, &from, false)?;
                    let to = checked(&plan.root, &to, true)?;
                    if output.cwd.starts_with(&from) {
                        return Err("Move a named item below the working folder.".into());
                    }
                    let dir = from.is_dir();
                    move_without_overwrite(&from, &to)?;
                    if dir {
                        output.references.folder = Some(to);
                    } else {
                        output.references.file = Some(to);
                    }
                }
                Action::Delete(path, dir) => {
                    let path = checked(&plan.root, &path, false)?;
                    if dir {
                        fs::remove_dir(&path).map_err(error)?;
                    } else {
                        fs::remove_file(&path).map_err(error)?;
                    }
                    if output
                        .references
                        .folder
                        .as_ref()
                        .is_some_and(|item| item.starts_with(&path))
                    {
                        output.references.folder = None;
                    }
                    if output
                        .references
                        .file
                        .as_ref()
                        .is_some_and(|item| item.starts_with(&path))
                    {
                        output.references.file = None;
                    }
                }
                Action::Find(ext, min) => output.lines.extend(files(
                    &plan.root,
                    &step.cwd,
                    FileListing::Search(&ext, min),
                )?),
                Action::WorkingDirectory => output.lines.push(name(&step.cwd)),
                Action::NetworkConfiguration(full) => output.lines.extend(
                    crate::network::read_configuration(full)?
                        .trim()
                        .lines()
                        .map(str::to_owned),
                ),
                Action::Identity => {
                    let executable = crate::operations::windows_executable("System32/whoami.exe")?;
                    let result = crate::process::background_command(executable)
                        .output()
                        .map_err(error)?;
                    if !result.status.success() {
                        return Err("Could not read the current Windows account.".into());
                    }
                    output
                        .lines
                        .push(String::from_utf8_lossy(&result.stdout).trim().into());
                }
                Action::Ports => {
                    let ports = crate::operations::local_listeners()?;
                    if ports.is_empty() {
                        output
                            .lines
                            .push("No listening TCP sockets or bound UDP endpoints.".into());
                    }
                    output.lines.extend(ports.iter().take(400).map(|entry| {
                        let address = if entry.address.contains(':') {
                            format!("[{}]", entry.address)
                        } else {
                            entry.address.clone()
                        };
                        format!(
                            "{} {address}:{} · PID {}",
                            entry.protocol, entry.port, entry.pid
                        )
                    }));
                    if ports.len() > 400 {
                        output.lines.push("Showing the first 400 endpoints.".into());
                    }
                }
                Action::Port(port) => {
                    let sockets = crate::operations::netstat_output()?;
                    let matching: Vec<_> = sockets
                        .lines()
                        .filter(|line| {
                            line.split_whitespace()
                                .nth(1)
                                .and_then(|field| field.rsplit_once(':'))
                                .is_some_and(|(_, value)| value.parse::<u16>() == Ok(port))
                        })
                        .collect();
                    if matching.is_empty() {
                        output
                            .lines
                            .push(format!("No local sockets on port {port}."));
                    } else {
                        let mut system = sysinfo::System::new();
                        let ids: Vec<_> = matching
                            .iter()
                            .filter_map(|line| line.split_whitespace().last()?.parse::<u32>().ok())
                            .map(sysinfo::Pid::from_u32)
                            .collect();
                        system.refresh_processes(sysinfo::ProcessesToUpdate::Some(&ids), true);
                        output.lines.extend(matching.into_iter().map(|line| {
                            let process = line
                                .split_whitespace()
                                .last()
                                .and_then(|pid| pid.parse::<u32>().ok())
                                .and_then(|pid| system.process(sysinfo::Pid::from_u32(pid)))
                                .map(|process| process.name().to_string_lossy().into_owned());
                            format!(
                                "{}{}",
                                line.trim(),
                                process
                                    .map(|process| format!(" · {process}"))
                                    .unwrap_or_default()
                            )
                        }));
                    }
                }
                Action::Editor(path) => {
                    crate::development::open_editor_item(&checked(&plan.root, &path, false)?)?
                }
                Action::Shell(command, scaffold) => {
                    if let Some(path) = scaffold {
                        checked(&plan.root, &path, true)?;
                    }
                    output.shell = Some(ShellLaunch {
                        cwd: step.cwd,
                        command,
                    });
                }
            }
            Ok(())
        })();
        if let Err(reason) = operation {
            output
                .lines
                .push(format!("Stopped at {}. {reason}", step.text));
            return Ok(output);
        }
        if output.lines.last().is_none_or(|line| line != &step.text) {
            output.lines.push(step.text);
        }
    }
    Ok(output)
}

#[cfg(windows)]
fn move_without_overwrite(from: &Path, to: &Path) -> Result<(), String> {
    use std::os::windows::ffi::OsStrExt;
    let wide = |path: &Path| {
        path.as_os_str()
            .encode_wide()
            .chain(Some(0))
            .collect::<Vec<_>>()
    };
    let (from, to) = (wide(from), wide(to));
    if unsafe { windows_sys::Win32::Storage::FileSystem::MoveFileW(from.as_ptr(), to.as_ptr()) }
        == 0
    {
        return Err(error(std::io::Error::last_os_error()));
    }
    Ok(())
}

#[cfg(not(windows))]
fn move_without_overwrite(_from: &Path, _to: &Path) -> Result<(), String> {
    Err("Native move is available in the Windows build.".into())
}

#[tauri::command]
pub async fn execute_intent(
    id: u64,
    confirmed: bool,
    plans: State<'_, Plans>,
) -> Result<ResultView, String> {
    let plan = {
        let mut registry = plans.pending.lock().map_err(error)?;
        let (created, plan) = registry
            .get(&id)
            .ok_or("This plan expired or was already submitted.")?;
        if created.elapsed() >= Duration::from_secs(300) {
            registry.remove(&id);
            return Err("This plan expired. Review it again.".into());
        }
        if !confirmed
            && (plan.ai
                || plan.steps.len() > 1
                || matches!(plan.risk, Risk::Dangerous | Risk::Review))
        {
            return Err("Review and confirm this plan before execution.".into());
        }
        registry
            .remove(&id)
            .ok_or("The plan is no longer available.")?
            .1
    };
    tauri::async_runtime::spawn_blocking(move || execute(plan))
        .await
        .map_err(error)?
}

#[cfg(test)]
mod shortcut_tests {
    use super::*;

    fn scope() -> Scope {
        let root = PathBuf::from("project");
        Scope {
            cwd: root.join("src"),
            root,
            references: References::default(),
        }
    }

    #[test]
    fn short_commands_preserve_long_phrases() {
        let scope = scope();
        for request in [
            "create backend",
            "mkdir backend",
            "create a folder called backend",
        ] {
            assert!(
                matches!(parse(request, &scope), Ok((Action::MakeFolder(path), Risk::Moderate)) if path == scope.cwd.join("backend"))
            );
        }
        for request in ["open backend", "cd backend"] {
            assert!(
                matches!(parse(request, &scope), Ok((Action::Navigate(path), Risk::Safe)) if path == scope.cwd.join("backend"))
            );
        }
        for request in ["list", "ls", "dir", "list all files"] {
            assert!(
                matches!(parse(request, &scope), Ok((Action::List(path), Risk::Safe)) if path == scope.cwd)
            );
        }
        assert!(
            matches!(parse("open this folder in VS Code", &scope), Ok((Action::Editor(path), Risk::Moderate)) if path == scope.cwd)
        );
    }

    #[test]
    fn shortcuts_keep_the_workspace_and_risk_boundaries() {
        let mut scope = scope();
        for request in ["back", "cd ..", "cd.."] {
            assert!(
                matches!(parse(request, &scope), Ok((Action::Navigate(path), Risk::Safe)) if path == scope.root)
            );
        }
        assert!(matches!(
            parse("ip", &scope),
            Ok((Action::NetworkConfiguration(false), Risk::Safe))
        ));
        assert!(matches!(
            parse("IPCONFIG /all", &scope),
            Ok((Action::NetworkConfiguration(true), Risk::Safe))
        ));
        assert!(parse("open ../outside", &scope).is_err());
        assert!(matches!(
            parse("rm notes.txt", &scope),
            Ok((Action::Delete(_, false), Risk::Dangerous))
        ));
        assert!(matches!(
            parse("rd old", &scope),
            Ok((Action::Delete(_, true), Risk::Dangerous))
        ));
        assert!(
            matches!(parse(r#"cp "file one.txt" "file two.txt""#, &scope), Ok((Action::Copy(from, to), Risk::Moderate)) if from == scope.cwd.join("file one.txt") && to == scope.cwd.join("file two.txt"))
        );
        scope.cwd = scope.root.clone();
        assert!(parse("back", &scope).is_err());
    }

    #[test]
    fn inspection_shortcuts_reuse_the_intent_actions() {
        let scope = scope();
        for request in ["read README.md", "cat README.md", "type README.md"] {
            assert!(
                matches!(parse(request, &scope), Ok((Action::ReadFile(path), Risk::Safe)) if path == scope.cwd.join("README.md"))
            );
        }
        assert!(
            matches!(parse("tree", &scope), Ok((Action::Tree(path), Risk::Safe)) if path == scope.cwd)
        );
        assert!(
            matches!(parse("stat README.md", &scope), Ok((Action::FileDetails(path), Risk::Safe)) if path == scope.cwd.join("README.md"))
        );
        assert!(
            matches!(parse("find .PDF", &scope), Ok((Action::Find(ext, 0), Risk::Safe)) if ext == "pdf")
        );
        assert!(
            matches!(parse("find all PDF files", &scope), Ok((Action::Find(ext, 0), Risk::Safe)) if ext == "pdf")
        );
        assert!(matches!(
            parse("ports", &scope),
            Ok((Action::Ports, Risk::Safe))
        ));
        for request in ["port 3000", "what is using port 3000"] {
            assert!(matches!(
                parse(request, &scope),
                Ok((Action::Port(3000), Risk::Safe))
            ));
        }
        assert!(
            matches!(parse("code", &scope), Ok((Action::Editor(path), Risk::Moderate)) if path == scope.cwd)
        );
        assert!(
            matches!(parse("home", &scope), Ok((Action::Navigate(path), Risk::Safe)) if path == scope.root)
        );
        assert!(parse("read ../outside.txt", &scope).is_err());
        assert!(parse("port 65536", &scope).is_err());
    }

    #[test]
    fn previews_cap_text_and_tree_output() -> Result<(), String> {
        let label = format!("terminal-2077-shortcuts-{}", std::process::id());
        let root = std::env::temp_dir().join(label);
        let leaf = root.join("one/two/three");
        fs::create_dir(&root).map_err(error)?;
        let file = root.join("note.txt");
        let result = (|| {
            fs::create_dir_all(&leaf).map_err(error)?;
            fs::write(leaf.join("hidden-by-depth.txt"), "fixture").map_err(error)?;
            fs::write(&file, format!("{}é", "a".repeat(16 * 1024 - 1))).map_err(error)?;
            let text = preview_text(&file)?;
            assert!(text.ends_with("Showing the first 16 KiB."));
            assert!(!text.contains('é'));
            let canonical_root = canonical(&root)?;
            let entries = files(&canonical_root, &canonical_root, FileListing::Tree)?;
            assert!(entries.iter().any(|line| line.ends_with("three/")));
            assert!(!entries.iter().any(|line| line.contains("hidden-by-depth")));
            fs::write(&file, [0u8, 1]).map_err(error)?;
            assert!(preview_text(&file).is_err());
            Ok(())
        })();
        let _ = fs::remove_file(leaf.join("hidden-by-depth.txt"));
        let _ = fs::remove_file(file);
        for dir in [leaf, root.join("one/two"), root.join("one"), root] {
            let _ = fs::remove_dir(dir);
        }
        result
    }
}
