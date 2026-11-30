import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Activity, Cpu, Gauge, HardDrive, MemoryStick, Network } from 'lucide-react';
import { native } from './terminal';

export type Snapshot = {
  cpu: number | null;
  cores: number[];
  memoryUsed: number;
  memoryTotal: number;
  uptime: number;
  volumes: { mount: string; available: number; total: number }[];
  interfaces: { name: string; addresses: string[]; received: number | null; sent: number | null }[];
  gpus: { name: string; load: number | null; usedMib: number | null; totalMib: number | null; temperature: number | null }[];
};

export function bytes(value: number): string {
  if (value < 1024) return `${Math.round(value)} B`;
  if (value < 1024 ** 2) return `${(value / 1024).toFixed(1)} KiB`;
  if (value < 1024 ** 3) return `${(value / 1024 ** 2).toFixed(1)} MiB`;
  return `${(value / 1024 ** 3).toFixed(1)} GiB`;
}

function uptime(seconds: number): string {
  const days = Math.floor(seconds / 86400);
  const hours = Math.floor(seconds / 3600) % 24;
  const minutes = Math.floor(seconds / 60) % 60;
  return `${days ? `${days}d ` : ''}${hours}h ${minutes}m`;
}

function percent(value: number | null): string {
  return value === null ? '—' : `${Math.round(value)}%`;
}

function Meter({ value, label }: { value: number; label: string }) {
  return <div className="meter" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(value)}>
    <span style={{ width: `${Math.min(100, Math.max(0, value))}%` }} />
  </div>;
}

export function SystemView({ active }: { active: boolean }) {
  const [data, setData] = useState<Snapshot>();
  const [history, setHistory] = useState<number[]>([]);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!active || !native) return;
    let current = true;
    let timer: number;
    async function poll() {
      try {
        const sample = await invoke<Snapshot>('system_snapshot');
        if (!current) return;
        setData(sample);
        setError(undefined);
        if (sample.cpu !== null) setHistory((previous) => [...previous.slice(-39), sample.cpu!]);
      } catch (failure) {
        if (current) setError(String(failure));
      } finally {
        if (current) timer = window.setTimeout(poll, 1500);
      }
    }
    void poll();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [active]);

  if (!native) return <div className="data-empty">Open the desktop app to read local hardware metrics.</div>;
  if (!data) return <div className="data-empty" role="status">{error ?? 'Collecting system metrics…'}</div>;
  const memory = data.memoryTotal ? (data.memoryUsed / data.memoryTotal) * 100 : null;
  return (
    <div className="metrics-layout">
      {error && <div className="data-error" role="alert">{error}</div>}
      <section className="data-card cpu-card">
        <h2><Cpu size={17} /> Processor</h2>
        <div className="metric-value">{percent(data.cpu)} <span>utilization</span></div>
        <div className="history-chart" aria-label="Recent CPU utilization">
          {history.map((value, index) => <span key={index} title={percent(value)} style={{ height: `${Math.max(2, value)}%` }} />)}
        </div>
        <div className="core-list">
          {data.cores.map((value, index) => (
            <div className="core" key={index}>
              <span>CPU {index + 1}</span>
              <Meter value={value} label={`CPU ${index + 1} utilization`} />
              <code>{data.cpu === null ? '—' : percent(value)}</code>
            </div>
          ))}
        </div>
      </section>
      <div className="metric-stack">
        <section className="data-card">
          <h2><MemoryStick size={17} /> Memory</h2>
          <div className="metric-value">{percent(memory)} <span>in use</span></div>
          {memory === null ? <p className="muted">Memory counters unavailable.</p> : <>
            <Meter value={memory} label="Memory utilization" />
            <p className="muted">{bytes(data.memoryUsed)} used of {bytes(data.memoryTotal)}</p>
          </>}
        </section>
        <section className="data-card">
          <h2><Activity size={17} /> Uptime</h2>
          <div className="metric-value">{uptime(data.uptime)}</div>
        </section>
      </div>
      <section className="data-card">
        <h2><HardDrive size={17} /> Storage</h2>
        {data.volumes.length === 0 && <p className="muted">No mounted volumes reported.</p>}
        <ul className="metric-list">
          {data.volumes.map((volume) => (
            <li key={volume.mount}>
              <div><strong>{volume.mount}</strong><span>{bytes(volume.available)} free of {bytes(volume.total)}</span></div>
              <Meter value={100 * (1 - volume.available / volume.total)} label={`Storage used on ${volume.mount}`} />
            </li>
          ))}
        </ul>
      </section>
      <section className="data-card">
        <h2><Network size={17} /> Network</h2>
        {data.interfaces.length === 0 && <p className="muted">No network interfaces reported.</p>}
        <ul className="metric-list network-list">
          {data.interfaces.map(({ name, received, sent }) => (
            <li key={name}><div><strong>{name}</strong><span>↓ {received === null ? '—' : `${bytes(received)}/s`} · ↑ {sent === null ? '—' : `${bytes(sent)}/s`}</span></div></li>
          ))}
        </ul>
      </section>
      <section className="data-card gpu-card">
        <h2><Gauge size={17} /> Graphics</h2>
        {data.gpus.length === 0 && <p className="muted">GPU metrics unavailable. This build reads supported NVIDIA drivers through nvidia-smi.</p>}
        <ul className="metric-list">
          {data.gpus.map((gpu, index) => (
            <li key={index}>
              <div><strong>{gpu.name}</strong><span>{gpu.temperature === null ? '—' : `${gpu.temperature} °C`} · {percent(gpu.load)} load</span></div>
              {gpu.load !== null && <Meter value={gpu.load} label={`${gpu.name} utilization`} />}
              {gpu.usedMib !== null && gpu.totalMib !== null && <span className="muted">{gpu.usedMib} of {gpu.totalMib} MiB VRAM used</span>}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
