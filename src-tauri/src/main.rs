#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{webview::PageLoadEvent, Manager};

mod assistant;
mod catalog;
mod development;
mod docker;
mod git;
mod intent;
mod network;
mod operations;
mod process;
mod projects;
mod remote;
mod shortcut;
mod system;
mod terminal;

#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
struct LaunchContext {
    cwd: Option<String>,
    command_prompt: bool,
}

impl LaunchContext {
    fn from_executable() -> Option<Self> {
        let executable = std::env::current_exe().ok()?;
        let name = executable.file_stem()?;
        let command_prompt = name.eq_ignore_ascii_case("cmd2077");
        if !command_prompt && !name.eq_ignore_ascii_case("terminal2077") {
            return None;
        }
        Some(Self {
            cwd: std::env::current_dir()
                .ok()
                .map(|path| path.to_string_lossy().into_owned()),
            command_prompt,
        })
    }
}

#[tauri::command]
fn take_launch_context(
    context: tauri::State<'_, std::sync::Mutex<Option<LaunchContext>>>,
) -> Option<LaunchContext> {
    context.lock().expect("launch context poisoned").take()
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            shortcut::register(app.handle().clone());
            Ok(())
        })
        .manage(std::sync::Mutex::new(LaunchContext::from_executable()))
        .manage(terminal::Sessions::default())
        .manage(system::Monitor::default())
        .manage(operations::ProcessMonitor::default())
        .manage(intent::Plans::default())
        .on_page_load(|webview, payload| {
            if webview.label() == "main" && matches!(payload.event(), PageLoadEvent::Started) {
                webview.state::<terminal::Sessions>().close_all();
            }
        })
        .invoke_handler(tauri::generate_handler![
            take_launch_context,
            terminal::open_terminal,
            terminal::write_terminal,
            terminal::resize_terminal,
            terminal::close_terminal,
            system::system_snapshot,
            git::git_snapshot,
            git::git_diff,
            projects::project_folder,
            operations::process_snapshot,
            operations::terminate_process,
            operations::port_snapshot,
            operations::open_localhost,
            assistant::assistant_models,
            assistant::assistant_chat,
            assistant::assistant_cloud_chat,
            development::open_editor,
            docker::docker_inventory,
            docker::docker_control,
            docker::docker_logs,
            network::network_connections,
            network::network_configuration,
            network::measure_local_port,
            remote::sftp_directory,
            catalog::marketplace_catalog,
            shortcut::global_palette_shortcut,
            intent::plan_intent,
            intent::plan_ai_intent,
            intent::execute_intent,
        ])
        .build(tauri::generate_context!())
        .expect("could not initialize Terminal 2077")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                app.state::<terminal::Sessions>().close_all();
            }
        });
}
