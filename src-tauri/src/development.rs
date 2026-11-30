use crate::{process::background_command, projects::validate_directory};
use std::{
    env,
    path::{Path, PathBuf},
};

#[tauri::command]
pub fn open_editor(path: Option<String>) -> Result<(), String> {
    let directory = path
        .as_deref()
        .map(Path::new)
        .map(validate_directory)
        .transpose()?;
    launch_editor(directory.as_deref())
}

pub(crate) fn open_editor_item(path: &Path) -> Result<(), String> {
    launch_editor(Some(path))
}

fn launch_editor(path: Option<&Path>) -> Result<(), String> {
    let executable = ["LOCALAPPDATA", "ProgramFiles", "ProgramFiles(x86)"]
        .into_iter()
        .filter_map(env::var_os)
        .map(PathBuf::from)
        .flat_map(|root| {
            [
                root.join("Programs/Microsoft VS Code/Code.exe"),
                root.join("Microsoft VS Code/Code.exe"),
            ]
        })
        .find(|path| path.is_file())
        .or_else(|| crate::process::find_program("Code.exe"))
        .or_else(|| {
            crate::process::find_program("code.cmd")?
                .parent()?
                .parent()
                .map(|directory| directory.join("Code.exe"))
                .filter(|path| path.is_file())
        })
        .ok_or("Visual Studio Code could not be found.")?;
    let mut command = background_command(executable);
    if let Some(path) = path {
        command.arg(path);
    }
    command
        .spawn()
        .map(|_| ())
        .map_err(|error| error.to_string())
}
