import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Boxes, RefreshCw } from 'lucide-react';
import { native } from './terminal';
import type { ContainerShell, TerminalTarget } from './terminal';

type Row = Record<string, string>;
type Inventory = 'containers' | 'images' | 'volumes' | 'networks';
type Action = 'start' | 'stop' | 'restart';
const columns: Record<Inventory, string[]> = {
  containers: ['Names', 'Image', 'State', 'Status', 'Ports'],
  images: ['Repository', 'Tag', 'Size', 'ID'],
  volumes: ['Name', 'Driver', 'Scope'],
  networks: ['Name', 'Driver', 'Scope', 'ID'],
};

export function DockerView({ active, onTerminal }: { active: boolean; onTerminal: (name: string, target: TerminalTarget) => void }) {
  const [kind, setKind] = useState<Inventory>('containers');
  const [rows, setRows] = useState<Row[]>([]);
  const [stats, setStats] = useState<Row[]>([]);
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<Row>();
  const [logs, setLogs] = useState<string>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const [action, setAction] = useState<Action>();
  const [shell, setShell] = useState<ContainerShell>('sh');

  useEffect(() => {
    if (!active || !native) return;
    let current = true;
    setRows([]);
    setStats([]);
    setError(undefined);
    void invoke<Row[]>('docker_inventory', { kind }).then((data) => {
      if (!current) return;
      setRows(data);
      if (kind === 'containers' && data.some((row) => row.State === 'running')) {
        void invoke<Row[]>('docker_inventory', { kind: 'stats' }).then((values) => { if (current) setStats(values); }).catch(() => {});
      }
    }).catch((failure) => { if (current) setError(String(failure)); });
    return () => { current = false; };
  }, [active, kind, revision]);

  async function control() {
    if (!action || !selected) return;
    setBusy(true); setError(undefined);
    try {
      await invoke('docker_control', { id: selected.ID, action });
      setSelected(undefined);
      setRevision((value) => value + 1);
    } catch (failure) { setError(String(failure)); }
    finally { setBusy(false); setAction(undefined); }
  }

  async function readLogs() {
    if (!selected) return;
    setBusy(true); setLogs(undefined); setError(undefined);
    try { setLogs(await invoke<string>('docker_logs', { id: selected.ID })); }
    catch (failure) { setError(String(failure)); } finally { setBusy(false); }
  }

  if (!native) return <div className="data-empty">Open the Windows app to manage the local Docker engine.</div>;
  return <div className="operations-view">
    <section className="data-card">
      <h2><Boxes size={17} /> Local Docker engine</h2>
      <div className="operations-controls">
        {(Object.keys(columns) as Inventory[]).map((id) => <button className="secondary-button" key={id} aria-pressed={kind === id}
          onClick={() => { setKind(id); setSelected(undefined); setLogs(undefined); setAction(undefined); }}>{id[0].toUpperCase() + id.slice(1)}</button>)}
        <button className="secondary-button" onClick={() => setRevision((value) => value + 1)}><RefreshCw size={14} /> Refresh</button>
      </div>
      <div className="operations-table"><table>
        <thead><tr>{columns[kind].map((column) => <th key={column}>{column}</th>)}{kind === 'containers' && <><th>CPU</th><th>Memory</th></>}</tr></thead>
        <tbody>{rows.map((row, index) => {
          const resource = stats.find((item) => item.ID === row.ID || item.Name === row.Names);
          return <tr key={`${row.ID ?? row.Name ?? row.Repository}-${index}`}>
            {columns[kind].map((column) => <td key={column}>{column === 'Names' ?
              <button className="process-link" disabled={busy} onClick={() => { setSelected(row); setLogs(undefined); setAction(undefined); }}>{row[column]}</button>
              : row[column] || '—'}</td>)}
            {kind === 'containers' && <><td>{resource?.CPUPerc ?? '—'}</td><td>{resource?.MemUsage ?? '—'}</td></>}
          </tr>;
        })}</tbody>
      </table></div>
      {!rows.length && !error && <p className="muted">No {kind} to display.</p>}
    </section>
    {selected && <section className="data-card">
      <h2>{selected.Names}</h2>
      <div className="operations-controls">
        {(['start', 'stop', 'restart'] as Action[]).map((verb) => <button key={verb} className="secondary-button"
          disabled={busy || (verb === 'start' ? selected.State === 'running' : selected.State !== 'running')}
          onClick={() => setAction(verb)}>{verb}</button>)}
        <button className="secondary-button" disabled={busy} onClick={() => void readLogs()}>View logs</button>
        <label className="operations-sort">Shell <select value={shell} onChange={(event) => setShell(event.target.value as ContainerShell)}>
          <option value="sh">sh</option><option value="bash">bash</option><option value="cmd">CMD</option><option value="powershell">PowerShell</option>
        </select></label>
        <button className="secondary-button" disabled={selected.State !== 'running'} onClick={() => onTerminal(selected.Names, { kind: 'docker', id: selected.ID, shell })}>Open terminal</button>
      </div>
      {action && <div className="operations-controls"><span>{action} {selected.Names}?</span>
        <button className="secondary-button" disabled={busy} onClick={() => setAction(undefined)}>Cancel</button>
        <button className="primary-button" disabled={busy} onClick={() => void control()}>Confirm {action}</button>
      </div>}
      {logs !== undefined && <pre className="diff-output">{logs || 'No logs in the last 200 lines.'}</pre>}
    </section>}
    {error && <p className="data-error" role="alert">{error}</p>}
  </div>;
}
