import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Boxes, Code2, Cpu, Folder, Gauge, GitBranch, HardDrive, MemoryStick, Network, Play, Plus, TerminalSquare } from 'lucide-react';
import { bytes } from './SystemView';
import type { Snapshot } from './SystemView';
import type { Listener, ProcessInfo } from './OperationsView';
import type { Project } from './ProjectsView';
import { native } from './terminal';
import type { Profile } from './terminal';

type RecentCommit = { hash: string; subject: string; author: string };
type Props = {
  active: boolean;
  tabs: number;
  panes: number;
  projects: Project[];
  onNewTerminal: (profile?: Profile) => void;
  onProjects: () => void;
  onTerminal: () => void;
  onSystem: () => void;
  onGit: () => void;
  onProjectTerminal: (project: Project, profile: Profile) => void;
  listeners: Listener[];
  processes: ProcessInfo[];
  onPorts: () => void;
  onDocker: () => void;
  onDevServer: (project: Project, command: string) => void;
};

export function HomeView({ active, tabs, panes, projects, onNewTerminal, onProjects, onTerminal, onSystem, onGit, onProjectTerminal, listeners, processes, onPorts, onDocker, onDevServer }: Props) {
  const [snapshot, setSnapshot] = useState<Snapshot>();
  const [commits, setCommits] = useState<RecentCommit[]>([]);
  const [error, setError] = useState(false);
  const [actionError, setActionError] = useState<string>();
  const [serverForm, setServerForm] = useState(false);
  const [localhostForm, setLocalhostForm] = useState(false);
  const [localPort, setLocalPort] = useState('');
  const [projectPath, setProjectPath] = useState('');
  const [devCommand, setDevCommand] = useState('npm run dev');
  const [containerCount, setContainerCount] = useState<number>();
  const selectedProject = projects.find(({ path }) => path === projectPath) ?? projects[0];

  useEffect(() => {
    if (!active || !native) return;
    let activeRequest = true;
    let timer: number;
    const sample = async () => {
      try {
        const value = await invoke<Snapshot>('system_snapshot');
        if (activeRequest) {
          setSnapshot(value);
          setError(false);
        }
      } catch {
        if (activeRequest) setError(true);
      } finally {
        if (activeRequest) timer = window.setTimeout(sample, 1800);
      }
    };
    void sample();
    void invoke<{ State: string }[]>('docker_inventory', { kind: 'containers' })
      .then((items) => { if (activeRequest) setContainerCount(items.filter(({ State }) => State === 'running').length); })
      .catch(() => { if (activeRequest) setContainerCount(undefined); });
    void invoke<{ commits: RecentCommit[] }>('git_snapshot', { path: projects[0]?.path })
      .then((repository) => { if (activeRequest) setCommits(repository.commits.slice(0, 4)); })
      .catch(() => { if (activeRequest) setCommits([]); });
    return () => {
      activeRequest = false;
      clearTimeout(timer);
    };
  }, [active, projects]);

  const memory = snapshot?.memoryTotal ? 100 * snapshot.memoryUsed / snapshot.memoryTotal : null;
  const gpu = snapshot?.gpus[0];
  const volume = snapshot?.volumes[0];
  const received = snapshot?.interfaces.flatMap(({ received }) => received === null ? [] : [received]);
  const sent = snapshot?.interfaces.flatMap(({ sent }) => sent === null ? [] : [sent]);
  const percent = (value?: number | null) => value == null ? '—' : `${Math.round(value)}%`;
  const rate = (values?: number[]) => values?.length ? `${bytes(values.reduce((sum, value) => sum + value, 0))}/s` : '—';
  const metrics = [
    { title: 'CPU load', value: percent(snapshot?.cpu), detail: `${snapshot?.cores.length ?? '—'} logical CPUs`, icon: Cpu },
    { title: 'Memory in use', value: percent(memory), detail: snapshot ? `${bytes(snapshot.memoryUsed)} of ${bytes(snapshot.memoryTotal)}` : '—', icon: MemoryStick },
    { title: 'GPU load', value: percent(gpu?.load), detail: gpu ? `${gpu.name}${gpu.temperature == null ? '' : ` · ${gpu.temperature} °C`}` : 'GPU readings unavailable', icon: Gauge },
    { title: 'Storage used', value: percent(volume ? 100 * (1 - volume.available / volume.total) : null), detail: volume ? `${volume.mount} · ${bytes(volume.available)} free` : '—', icon: HardDrive },
    { title: 'Network download', value: rate(received), detail: `↑ ${rate(sent)} upload`, icon: Network },
  ];
  const processNames = new Map(processes.map(({ pid, name }) => [pid, name]));
  const devListeners = Array.from(new Map(listeners.filter(({ protocol, pid }) =>
    protocol === 'TCP' && /^(node|python|python3|bun|deno|dotnet|ruby|php|java|uvicorn)\.exe$/i.test(processNames.get(pid) ?? '')
  ).map((listener) => [listener.port, listener])).values()).slice(0, 5);

  return (
    <div className="home-layout">
      <div className="home-actions">
        <button className="primary-button" onClick={() => onNewTerminal()}><Plus size={16} /> New terminal</button>
        <button className="secondary-button" onClick={() => onNewTerminal('powerShell')}><TerminalSquare size={16} /> Open PowerShell</button>
        <button className="secondary-button" onClick={onProjects}><Folder size={16} /> Open projects</button>
        <button className="secondary-button" disabled={!native} onClick={() => {
          setActionError(undefined);
          void invoke('open_editor', { path: selectedProject?.path }).catch((failure) => setActionError(String(failure)));
        }}><Code2 size={16} /> Launch VS Code</button>
        <button className="secondary-button" disabled={!native} onClick={() => setLocalhostForm(!localhostForm)}><Network size={16} /> Open localhost</button>
        <button className="secondary-button" disabled={!native || !projects.length} onClick={() => setServerForm(!serverForm)}><Play size={16} /> Start development server</button>
        <button className="secondary-button" onClick={onDocker}><Boxes size={16} /> Docker</button>
      </div>
      {actionError && <p className="data-error" role="alert">{actionError}</p>}
      {localhostForm && <form className="data-card operations-controls" onSubmit={(event) => {
        event.preventDefault();
        const port = Number(localPort);
        if (!Number.isInteger(port) || port < 1 || port > 65535) return;
        setActionError(undefined);
        void invoke('open_localhost', { port }).then(() => setLocalhostForm(false)).catch((failure) => setActionError(String(failure)));
      }}>
        <input className="history-search" type="number" min={1} max={65535} required aria-label="Home localhost port" placeholder="Localhost port" value={localPort} onChange={(event) => setLocalPort(event.target.value)} />
        <button className="primary-button" type="submit">Open in browser</button>
      </form>}
      {serverForm && selectedProject && <form className="data-card snippet-form" onSubmit={(event) => {
        event.preventDefault();
        if (!devCommand.trim() || /[\r\n]/.test(devCommand)) return;
        onDevServer(selectedProject, devCommand.trim()); setServerForm(false);
      }}>
        <h2>Start development server in PowerShell</h2>
        <label>Project<select className="history-search" value={selectedProject.path} onChange={(event) => setProjectPath(event.target.value)}>
          {projects.map(({ path, name }) => <option key={path} value={path}>{name}</option>)}
        </select></label>
        <label>Command<input className="history-search" value={devCommand} onChange={(event) => setDevCommand(event.target.value)} maxLength={500} /></label>
        <button className="primary-button" disabled={!devCommand.trim()}>Run in project terminal</button>
      </form>}
      <section aria-labelledby="home-system" className="home-section">
        <div className="home-section-heading"><h2 id="home-system">System overview</h2><button className="secondary-button" onClick={onSystem}>System details</button></div>
        {error && <p className="muted" role="status">System readings are temporarily unavailable.</p>}
        <div className="home-metrics">{metrics.map(({ title, value, detail, icon: Icon }) => (
          <article className="data-card home-metric" key={title}>
            <h3><Icon size={16} /> {title}</h3><strong>{value}</strong><span>{detail}</span>
          </article>
        ))}</div>
      </section>
      <div className="home-dev-grid">
        <section className="data-card">
          <h2><TerminalSquare size={17} /> Open terminals</h2>
          <div className="metric-value">{tabs} <span>{tabs === 1 ? 'tab' : 'tabs'} · {panes} {panes === 1 ? 'pane' : 'panes'}</span></div>
          <button className="secondary-button" onClick={onTerminal}>View terminal workspace</button>
        </section>
        <section className="data-card">
          <h2><Folder size={17} /> Projects</h2>
          {projects.length === 0 && <p className="muted">Save a project folder to open it from Home.</p>}
          <ul className="home-projects">{projects.slice(0, 5).map((project) => (
            <li key={project.path}><span title={project.path}>{project.name}</span><div>
              <button className="secondary-button" onClick={() => onProjectTerminal(project, 'commandPrompt')}>CMD</button>
              <button className="secondary-button" onClick={() => onProjectTerminal(project, 'powerShell')}>PowerShell</button>
            </div></li>
          ))}</ul>
        </section>
        <section className="data-card">
          <h2><GitBranch size={17} /> Recent commits</h2>
          {commits.length === 0 && <p className="muted">No recent commits in the selected project or launch directory.</p>}
          <ol className="commits">{commits.map((commit) => (
            <li key={commit.hash}><code>{commit.hash}</code><strong>{commit.subject}</strong></li>
          ))}</ol>
          <button className="secondary-button home-git-action" onClick={onGit}>View Git</button>
        </section>
        <section className="data-card">
          <h2><Boxes size={17} /> Docker</h2>
          <p className="muted">{containerCount === undefined ? 'Local engine unavailable' : `${containerCount} running containers`}</p>
          <button className="secondary-button home-git-action" onClick={onDocker}>Open Docker Manager</button>
        </section>
        <section className="data-card">
          <h2><Network size={17} /> Development listeners</h2>
          {devListeners.length === 0 && <p className="muted">No listening ports from common development runtimes.</p>}
          <ol className="commits">{devListeners.map((listener) => (
            <li key={listener.port}><code>{listener.port}</code><strong>{processNames.get(listener.pid)}</strong></li>
          ))}</ol>
          <button className="secondary-button home-git-action" onClick={onPorts}>Open Port Manager</button>
        </section>
      </div>
    </div>
  );
}
