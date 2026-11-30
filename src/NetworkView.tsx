import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Activity, Network, RefreshCw } from 'lucide-react';
import type { Snapshot } from './SystemView';
import { bytes } from './SystemView';
import { native } from './terminal';

type Connection = { local: string; remote: string; state: string; pid: number };
type Samples = Record<string, { down: number; up: number }[]>;

export function NetworkView({ active }: { active: boolean }) {
  const [interfaces, setInterfaces] = useState<Snapshot['interfaces']>([]);
  const [samples, setSamples] = useState<Samples>({});
  const [connections, setConnections] = useState<Connection[]>([]);
  const [config, setConfig] = useState('');
  const [search, setSearch] = useState('');
  const [port, setPort] = useState('');
  const [latency, setLatency] = useState('');
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (!active || !native) return;
    let alive = true;
    let timer: number;
    async function sample() {
      const results = await Promise.allSettled([invoke<Snapshot>('system_snapshot'), invoke<Connection[]>('network_connections')]);
      if (!alive) return;
      const [system, sockets] = results;
      if (system.status === 'fulfilled') {
        setInterfaces(system.value.interfaces);
        setSamples((previous) => Object.fromEntries(system.value.interfaces.map(({ name, received, sent }) =>
          [name, [...(previous[name] ?? []).slice(-29), { down: received ?? 0, up: sent ?? 0 }]])));
      }
      if (sockets.status === 'fulfilled') setConnections(sockets.value);
      setError(results.some((result) => result.status === 'rejected') ? 'Some local network readings are unavailable.' : undefined);
      timer = window.setTimeout(sample, 3000);
    }
    void sample();
    return () => { alive = false; clearTimeout(timer); };
  }, [active]);

  if (!native) return <div className="data-empty">Open the Windows app to inspect local networking.</div>;
  return <div className="operations-view">
    <div className="home-dev-grid">{interfaces.map(({ name, received, sent, addresses }) => {
      const data = samples[name] ?? [];
      const scale = Math.max(1, ...data.flatMap(({ down, up }) => [down, up]));
      return <section className="data-card" key={name}>
        <h2><Network size={17} /> {name}</h2>
        <p className="muted">{addresses.join(' · ') || 'No IP address reported'}</p>
        <p className="muted">↓ {bytes(received ?? 0)}/s · ↑ {bytes(sent ?? 0)}/s</p>
        <div className="history-chart network-chart" aria-label="Recent download and upload rates">
          {data.map(({ down, up }, index) => <div key={index} title={`↓ ${bytes(down)}/s · ↑ ${bytes(up)}/s`}>
            <span style={{ height: `${Math.max(1, down / scale * 100)}%` }} />
            <span style={{ height: `${Math.max(1, up / scale * 100)}%` }} />
          </div>)}
        </div>
      </section>;
    })}</div>
    <section className="data-card">
      <h2><Activity size={17} /> Active TCP connections</h2>
      <input className="history-search" aria-label="Filter TCP connections" placeholder="Filter by address, state, or PID" value={search} onChange={(event) => setSearch(event.target.value)} />
      <div className="operations-table"><table><thead><tr><th>Local</th><th>Remote</th><th>State</th><th>PID</th></tr></thead>
        <tbody>{connections.filter((row) => Object.values(row).join(' ').toLowerCase().includes(search.toLowerCase().trim())).map((row, index) =>
          <tr key={`${row.local}-${row.remote}-${row.pid}-${index}`}><td>{row.local}</td><td>{row.remote}</td><td>{row.state}</td><td>{row.pid}</td></tr>)}</tbody>
      </table></div>
    </section>
    <section className="data-card">
      <h2>Localhost latency and DNS configuration</h2>
      <form className="operations-controls" onSubmit={(event) => {
        event.preventDefault();
        void invoke<number>('measure_local_port', { port: Number(port) }).then((ms) => setLatency(`${ms.toFixed(2)} ms to 127.0.0.1:${port}`)).catch((failure) => setLatency(String(failure)));
      }}>
        <input className="history-search" aria-label="TCP latency port" type="number" min={1} max={65535} value={port} onChange={(event) => setPort(event.target.value)} />
        <button className="secondary-button" disabled={!port}>Measure TCP connect time</button>
      </form>
      {latency && <p className="muted" role="status">{latency}</p>}
      <button className="secondary-button" onClick={() => void invoke<string>('network_configuration').then(setConfig).catch((failure) => setConfig(String(failure)))}><RefreshCw size={14} /> Show DNS and adapter details</button>
      {config && <pre className="diff-output">{config}</pre>}
    </section>
    {error && <p className="data-error" role="alert">{error}</p>}
  </div>;
}
