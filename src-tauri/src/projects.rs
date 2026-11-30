use serde::Serialize;
use std::path::{Path, PathBuf};

#[derive(Serialize)]
pub struct ProjectFolder {
    path: String,
    name: String,
}

pub fn validate_directory(path: &Path) -> Result<PathBuf, String> {
    if !path.is_absolute() {
        return Err("Enter an absolute folder path.".into());
    }
    if !path.is_dir() {
        return Err("The folder does not exist or cannot be accessed.".into());
    }
    std::path::absolute(path).map_err(|error| error.to_string())
}

#[tauri::command]
pub async fn project_folder(path: String) -> Result<ProjectFolder, String> {
    tauri::async_runtime::spawn_blocking(move || {
        let directory = validate_directory(Path::new(&path))?;
        let path = directory.to_string_lossy().into_owned();
        let name = directory
            .file_name()
            .map_or_else(|| path.clone(), |name| name.to_string_lossy().into_owned());
        Ok(ProjectFolder { path, name })
    })
    .await
    .map_err(|error| error.to_string())?
}
