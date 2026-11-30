use crate::process::background_command;
use serde::Serialize;
use std::{
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};
use sysinfo::{Disks, Networks, System};
use tauri::State;

#[derive(Default, Clone)]
pub struct Monitor(Arc<Mutex<Sampling>>);

#[derive(Default)]
struct Sampling {
    system: System,
    disks: Disks,
    networks: Networks,
    last: Option<Instant>,
    gpu_last: Option<Instant>,
    gpus: Vec<Gpu>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    cpu: Option<f32>,
    cores: Vec<f32>,
    memory_used: u64,
    memory_total: u64,
    uptime: u64,
    volumes: Vec<Volume>,
    interfaces: Vec<Interface>,
    gpus: Vec<Gpu>,
}

#[derive(Serialize)]
struct Volume {
    mount: String,
    total: u64,
    available: u64,
}

#[derive(Serialize)]
struct Interface {
    name: String,
    addresses: Vec<String>,
    received: Option<f64>,
    sent: Option<f64>,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct Gpu {
    name: String,
    load: Option<f32>,
    used_mib: Option<f32>,
    total_mib: Option<f32>,
    temperature: Option<f32>,
}

impl Sampling {
    fn snapshot(&mut self) -> Snapshot {
        let now = Instant::now();
        let elapsed = self.last.replace(now).map(|last| now.duration_since(last));
        self.system.refresh_cpu_usage();
        self.system.refresh_memory();
        self.disks.refresh(true);
        self.networks.refresh(true);
        if self
            .gpu_last
            .is_none_or(|last| now.duration_since(last) >= Duration::from_secs(5))
        {
            self.gpus = nvidia_gpus();
            self.gpu_last = Some(now);
        }

        let mut volumes = self
            .disks
            .list()
            .iter()
            .map(|disk| Volume {
                mount: disk.mount_point().to_string_lossy().into_owned(),
                total: disk.total_space(),
                available: disk.available_space(),
            })
            .collect::<Vec<_>>();
        volumes.retain(|volume| volume.total > 0);
        volumes.sort_by(|a, b| a.mount.cmp(&b.mount));
        let rate = |bytes: u64| {
            elapsed
                .filter(|period| !period.is_zero())
                .map(|period| bytes as f64 / period.as_secs_f64())
        };
        let mut interfaces = self
            .networks
            .iter()
            .map(|(name, data)| Interface {
                name: name.clone(),
                addresses: data
                    .ip_networks()
                    .iter()
                    .map(|network| format!("{}/{}", network.addr, network.prefix))
                    .collect(),
                received: rate(data.received()),
                sent: rate(data.transmitted()),
            })
            .collect::<Vec<_>>();
        interfaces.sort_by(|a, b| a.name.cmp(&b.name));
        Snapshot {
            cpu: elapsed.map(|_| self.system.global_cpu_usage()),
            cores: self
                .system
                .cpus()
                .iter()
                .map(|cpu| cpu.cpu_usage())
                .collect(),
            memory_used: self.system.used_memory(),
            memory_total: self.system.total_memory(),
            uptime: System::uptime(),
            volumes,
            interfaces,
            gpus: self.gpus.clone(),
        }
    }
}

fn nvidia_gpus() -> Vec<Gpu> {
    use std::path::PathBuf;
    let executable = std::env::var_os("SystemRoot")
        .map(PathBuf::from)
        .map(|path| path.join("System32/nvidia-smi.exe"))
        .filter(|path| path.is_file())
        .or_else(|| {
            std::env::var_os("ProgramW6432")
                .map(PathBuf::from)
                .map(|path| path.join("NVIDIA Corporation/NVSMI/nvidia-smi.exe"))
                .filter(|path| path.is_file())
        });
    let Some(executable) = executable else {
        return Vec::new();
    };
    let result = background_command(executable)
        .args([
            "--query-gpu=utilization.gpu,memory.used,memory.total,temperature.gpu,name",
            "--format=csv,noheader,nounits",
        ])
        .output();
    let Ok(output) = result else {
        return Vec::new();
    };
    if !output.status.success() {
        return Vec::new();
    }
    String::from_utf8_lossy(&output.stdout)
        .lines()
        .filter_map(|line| {
            let mut fields = line.splitn(5, ',').map(str::trim);
            let load = fields.next()?.parse().ok();
            let used_mib = fields.next()?.parse().ok();
            let total_mib = fields.next()?.parse().ok();
            let temperature = fields.next()?.parse().ok();
            let name = fields.next()?.trim_matches('"').to_owned();
            Some(Gpu {
                name,
                load,
                used_mib,
                total_mib,
                temperature,
            })
        })
        .collect()
}

#[tauri::command]
pub async fn system_snapshot(monitor: State<'_, Monitor>) -> Result<Snapshot, String> {
    let monitor = monitor.inner().clone();
    tauri::async_runtime::spawn_blocking(move || {
        monitor
            .0
            .lock()
            .expect("system monitor poisoned")
            .snapshot()
    })
    .await
    .map_err(|error| error.to_string())
}
