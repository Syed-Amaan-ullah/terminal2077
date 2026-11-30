import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import type { SshAccount, TerminalTarget } from './terminal';
import { native } from './terminal';

type Connection = SshAccount & { id: string; name: string };
const storage = 'terminal-2077.ssh';
const empty = { name: '', host: '', user: '', port: '22', key: '' };

export function RemoteView({ onTerminal }: { onTerminal: (name: string, target: TerminalTarget) => void }) {
  const [connections, setConnections] = useState<Connection[]>(() => {
    try {
      const value = JSON.parse(localStorage.getItem(storage) ?? '[]');
      return Array.isArray(value) ? value.filter((item) => item && typeof item.name === 'string' && typeof item.host === 'string' && typeof item.id === 'string') : [];
    } catch { return []; }
  });
  const [form, setForm] = useState(empty);
  const [editing, setEditing] = useState<string>();
  const [error, setError] = useState<string>();
  const [browse, setBrowse] = useState<Connection>();
  const [path, setPath] = useState('.');
  const [listing, setListing] = useState('');
  const [reading, setReading] = useState(false);
  async function list(connection: Connection, directory: string) {
    setReading(true); setListing(''); setError(undefined);
    try { setListing(await invoke<string>('sftp_directory', { target: { ...connection, kind: 'sftp' }, path: directory })); }
    catch (failure) { setListing(String(failure)); } finally { setReading(false); }
  }
  function save(next: Connection[]) {
    try { localStorage.setItem(storage, JSON.stringify(next)); setConnections(next); setError(undefined); return true; }
    catch { setError('Could not save SSH profiles on this device.'); return false; }
  }
  return <div className="snippets-layout">
    <form className="data-card snippet-form" onSubmit={(event) => {
      event.preventDefault();
      const { name, host, user, port, key } = form;
      const number = Number(port);
      if (!name.trim() || !host.trim() || !user.trim() || !Number.isInteger(number) || number < 1 || number > 65535) {
        setError('Enter a name, host, username, and valid port.'); return;
      }
      const item = { id: editing ?? crypto.randomUUID(), name: name.trim(), host: host.trim(), user: user.trim(), port: number, key: key.trim() || undefined };
      if (save(editing ? connections.map((entry) => entry.id === editing ? item : entry) : [...connections, item])) {
        setForm(empty); setEditing(undefined);
      }
    }}>
      <h2>{editing ? 'Edit connection' : 'Add SSH connection'}</h2>
      {([['name', 'Profile name'], ['host', 'Host'], ['user', 'Username'], ['port', 'Port'], ['key', 'Private-key path (optional)']] as const).map(([id, label]) =>
        <label key={id}>{label}<input className="history-search" required={id !== 'key'} value={form[id]} onChange={(event) => setForm({ ...form, [id]: event.target.value })} /></label>)}
      <p className="muted">Windows OpenSSH handles authentication and host-key prompts in the terminal.</p>
      <button className="primary-button" type="submit">Save profile</button>
      {error && <p className="data-error" role="alert">{error}</p>}
    </form>
    <div className="snippet-list">
      {!connections.length && <div className="data-empty">No SSH profiles saved.</div>}
      {connections.map(({ id, name, host, user, port, key }) => <article className="data-card" key={id}>
        <h2>{name}</h2><code>{user}@{host}:{port}</code>
        <div className="snippet-actions">
          <button className="secondary-button" disabled={!native} onClick={() => onTerminal(name, { kind: 'ssh', host, user, port, key })}>Connect SSH</button>
          <button className="secondary-button" disabled={!native} onClick={() => onTerminal(name, { kind: 'sftp', host, user, port, key })}>Open SFTP</button>
          <button className="secondary-button" disabled={!native || reading} onClick={() => {
            const connection = { id, name, host, user, port, key };
            setBrowse(connection); setPath('.'); void list(connection, '.');
          }}>Browse files</button>
          <button className="secondary-button" onClick={() => { setEditing(id); setForm({ name, host, user, port: String(port), key: key ?? '' }); }}>Edit</button>
          <button className="secondary-button" onClick={() => save(connections.filter((entry) => entry.id !== id))}>Remove profile</button>
        </div>
      </article>)}
      {browse && <section className="data-card">
        <h2>SFTP directory · {browse.name}</h2>
        <p className="muted">Directory browsing uses a trusted host key and key or agent authentication. The SFTP terminal supports interactive sign-in and transfers.</p>
        <form className="operations-controls" onSubmit={(event) => { event.preventDefault(); void list(browse, path); }}>
          <input className="history-search" aria-label="Remote directory" value={path} onChange={(event) => setPath(event.target.value)} />
          <button className="secondary-button" disabled={reading || !path}>List directory</button>
          <button className="secondary-button" type="button" disabled={reading} onClick={() => { const parent = path.replace(/\/$/, '') + '/..'; setPath(parent); void list(browse, parent); }}>Parent</button>
        </form>
        <pre className="diff-output">{reading ? 'Reading directory…' : listing}</pre>
      </section>}
    </div>
  </div>;
}
