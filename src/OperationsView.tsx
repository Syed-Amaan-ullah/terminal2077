import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Activity, ArrowDown, ArrowUpRight, MemoryStick, RefreshCw, Star } from 'lucide-react';
import { bytes } from './SystemView';
import { native } from './terminal';

export type ProcessInfo = {
  pid: number;
  name: string;
  cpu: number;
  memory: number;
  status: string;
  startedAt: number;
  executable: string | null;
  parent: number | null;
};
export type Listener = { protocol: 'TCP' | 'UDP'; address: string; port: number; pid: number };

export function useLocalOperations(active: boolean) {
  const [processes, setProcesses] = useState<ProcessInfo[]>([]);
  const [listeners, setListeners] = useState<Listener[]>([]);
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!active || !native) return;
    let current = true;
    let timer: number;
    async function update() {
      const [processResult, portResult] = await Promise.allSettled([
        invoke<ProcessInfo[]>('process_snapshot'), invoke<Listener[]>('port_snapshot'),
      ]);
      if (!current) return;
      if (processResult.status === 'fulfilled') setProcesses(processResult.value);
      if (portResult.status === 'fulfilled') setListeners(portResult.value);
      const failures = [processResult, portResult].flatMap((item) => item.status === 'rejected' ? [String(item.reason)] : []);
      setError(failures.length ? failures.join(' ') : undefined);
      timer = window.setTimeout(update, 4000);
    }
    void update();
    return () => { current = false; clearTimeout(timer); };
  }, [active, revision]);

  return { processes, listeners, error, refresh: () => setRevision((previous) => previous + 1) };
}

type Props = ReturnType<typeof useLocalOperations>;
const favoritesKey = 'terminal-2077.favoritePorts';

function initialFavorites(): number[] {
  try {
    const saved = JSON.parse(localStorage.getItem(favoritesKey) ?? '[]');
    return Array.isArray(saved) ? saved.filter((value) => Number.isInteger(value) && value > 0 && value <= 65535) : [];
  } catch {
    return [];
  }
}

export function OperationsView({ mode, processes, listeners, error, refresh }: Props & { mode: 'processes' | 'ports' }) {
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<'cpu' | 'memory' | 'name'>('cpu');
  const [selection, setSelection] = useState<number>();
  const [pending, setPending] = useState<ProcessInfo>();
  const [terminating, setTerminating] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [favorites, setFavorites] = useState(initialFavorites);
  const [portInput, setPortInput] = useState('');
  const processesByPid = new Map(processes.map((process) => [process.pid, process]));
  const portsByPid = new Map<number, number[]>();
  for (const listener of listeners) {
    const previous = portsByPid.get(listener.pid) ?? [];
    if (!previous.includes(listener.port)) portsByPid.set(listener.pid, [...previous, listener.port]);
  }
  const text = query.toLowerCase().trim();
  const selected = selection === undefined ? undefined : processesByPid.get(selection);
  const processRows = processes.filter((process) => [
    process.name, process.pid, process.status, ...(portsByPid.get(process.pid) ?? []),
  ].some((value) => String(value).toLowerCase().includes(text))).sort((a, b) => (
    sort === 'name' ? a.name.localeCompare(b.name) : b[sort] - a[sort] || a.name.localeCompare(b.name)
  ));
  const listenerRows = listeners.filter(({ port, address, protocol, pid }) => [
    port, address, protocol, pid, processesByPid.get(pid)?.name ?? '',
  ].some((value) => String(value).toLowerCase().includes(text)));
  const portNumber = /^\d+$/.test(portInput.trim()) ? Number(portInput) : 0;

  async function openPort(port: number) {
    setFailure(undefined);
    try { await invoke('open_localhost', { port }); } catch (reason) { setFailure(String(reason)); }
  }

  function toggleFavorite(port: number) {
    const next = favorites.includes(port) ? favorites.filter((item) => item !== port) : [...favorites, port].sort((a, b) => a - b);
    try {
      localStorage.setItem(favoritesKey, JSON.stringify(next));
      setFavorites(next);
      setFailure(undefined);
    } catch {
      setFailure('Could not save favorite ports on this device.');
    }
  }

  async function terminate() {
    if (!pending || terminating) return;
    setTerminating(true);
    setFailure(undefined);
    try {
      await invoke('terminate_process', { pid: pending.pid, startedAt: pending.startedAt, name: pending.name });
      setPending(undefined);
      setSelection(undefined);
      refresh();
    } catch (reason) {
      setFailure(String(reason));
      setPending(undefined);
    } finally {
      setTerminating(false);
    }
  }

  if (!native) return <div className="data-empty">Open the desktop app to inspect local {mode}.</div>;
  return (
    <div className="operations-view">
      <section className="data-card">
        <h2><Activity size={17} /> {mode === 'processes' ? 'Running processes' : 'Listening sockets'}</h2>
        <div className="operations-controls">
          <input className="history-search" placeholder={mode === 'processes' ? 'Search by process, PID, or port…' : 'Search by port, address, or process…'}
            aria-label={`Search ${mode}`} value={query} onChange={(event) => setQuery(event.target.value)} />
          {mode === 'processes' && <>
            <label className="operations-sort">Sort <select value={sort} onChange={(event) => setSort(event.target.value as typeof sort)}>
              <option value="cpu">CPU</option><option value="memory">Memory</option><option value="name">Name</option>
            </select></label>
            <button className="secondary-button" onClick={() => { setSort('memory'); setQuery(''); }}><MemoryStick size={15} /> Find memory hogs</button>
          </>}
          <button className="secondary-button" onClick={refresh}><RefreshCw size={15} /> Refresh</button>
        </div>
        {mode === 'processes' ? (
          <div className="operations-table">
            <table>
              <thead><tr><th>Process</th><th>PID</th><th>CPU {sort === 'cpu' && <ArrowDown size={12} />}</th><th>RAM {sort === 'memory' && <ArrowDown size={12} />}</th><th>Status</th><th>Ports</th></tr></thead>
              <tbody>{processRows.map((process) => (
                <tr key={process.pid} data-selected={selection === process.pid}>
                  <th><button className="process-link" onClick={() => { setSelection(process.pid); setPending(undefined); }}>{process.name || 'Unnamed process'}</button></th>
                  <td>{process.pid}</td><td>{process.cpu.toFixed(1)}%</td><td>{bytes(process.memory)}</td><td>{process.status}</td>
                  <td>{portsByPid.get(process.pid)?.join(', ') || '—'}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        ) : <>
          <form className="operations-controls" onSubmit={(event) => { event.preventDefault(); void openPort(portNumber); }}>
            <input className="history-search" placeholder="Localhost port" aria-label="Localhost port" inputMode="numeric" value={portInput} onChange={(event) => setPortInput(event.target.value)} />
            <button className="secondary-button" type="submit" disabled={portNumber < 1 || portNumber > 65535}><ArrowUpRight size={15} /> Open localhost</button>
            <button className="secondary-button" type="button" disabled={portNumber < 1 || portNumber > 65535} onClick={() => toggleFavorite(portNumber)}><Star size={14} /> {favorites.includes(portNumber) ? 'Unsave port' : 'Save port'}</button>
          </form>
          {favorites.length > 0 && <div className="favorite-ports" aria-label="Favorite ports">
            {favorites.map((port) => <button className="secondary-button" key={port} onClick={() => setPortInput(String(port))}><Star size={12} /> {port}</button>)}
          </div>}
          <div className="operations-table">
            <table>
              <thead><tr><th>Port</th><th>Address</th><th>Protocol</th><th>Owner</th><th>Actions</th></tr></thead>
              <tbody>{listenerRows.map(({ port, protocol, address, pid }) => (
                <tr key={`${protocol}:${address}:${port}:${pid}`}>
                  <th>{port}</th><td>{address}</td><td>{protocol}</td>
                  <td><button className="process-link" disabled={!processesByPid.has(pid)} onClick={() => { setSelection(pid); setPending(undefined); }}>{processesByPid.get(pid)?.name ?? 'PID'} · {pid}</button></td>
                  <td><div className="port-row-actions">
                    {protocol === 'TCP' && <button className="secondary-button" onClick={() => void openPort(port)}>Open</button>}
                    <button className="icon-button" aria-label={favorites.includes(port) ? `Unsave port ${port}` : `Save port ${port}`} onClick={() => toggleFavorite(port)}><Star size={15} fill={favorites.includes(port) ? 'currentColor' : 'none'} /></button>
                  </div></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        </>}
        {(mode === 'processes' ? !processRows.length : !listenerRows.length) && <p className="muted">No matching entries.</p>}
      </section>
      {selected && <section className="data-card process-details">
        <h2><Activity size={17} /> {selected.name}</h2>
        <dl><div><dt>PID</dt><dd>{selected.pid}</dd></div><div><dt>Parent PID</dt><dd>{selected.parent ?? '—'}</dd></div>
          <div><dt>Executable</dt><dd>{selected.executable ?? 'Unavailable'}</dd></div><div><dt>Started</dt><dd>{selected.startedAt ? new Date(selected.startedAt * 1000).toLocaleString() : 'Unavailable'}</dd></div></dl>
        {pending ? <div className="operations-controls">
          <span>Terminate {pending.name} (PID {pending.pid})?</span>
          <button className="secondary-button" disabled={terminating} onClick={() => setPending(undefined)}>Cancel</button>
          <button className="secondary-button delete-history" disabled={terminating} onClick={() => void terminate()}>Confirm termination</button>
        </div> : <button className="secondary-button delete-history" onClick={() => setPending(selected)}>Terminate process</button>}
      </section>}
      {(error || failure) && <p className="data-error" role="alert">{failure ?? error}</p>}
    </div>
  );
}
