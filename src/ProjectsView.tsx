import { useEffect, useState } from 'react';
import type { Dispatch, SetStateAction } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Folder, FolderPlus, GitBranch, History, TerminalSquare, X } from 'lucide-react';
import { native } from './terminal';
import type { Profile } from './terminal';

export type Project = { path: string; name: string };
const storageKey = 'terminal-2077.projects';

export function storedProjects(): Project[] {
  try {
    const items: unknown = JSON.parse(localStorage.getItem(storageKey) ?? '[]');
    if (Array.isArray(items)) {
      return items.filter((item): item is Project =>
        item && typeof item.path === 'string' && typeof item.name === 'string');
    }
  } catch {
    // A fresh workspace is usable when storage is unavailable.
  }
  return [];
}

export function ProjectsView({ projects, setProjects, onTerminal, onGit, onHistory }: {
  projects: Project[];
  setProjects: Dispatch<SetStateAction<Project[]>>;
  onTerminal: (project: Project, profile: Profile) => void;
  onGit: (project: Project) => void;
  onHistory: (project: Project) => void;
}) {
  const [path, setPath] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify(projects));
    } catch {
      setError('Project shortcuts could not be saved across app restarts.');
    }
  }, [projects]);

  async function addProject() {
    setBusy(true);
    setError(undefined);
    try {
      const project = await invoke<Project>('project_folder', { path: path.trim() });
      if (projects.some((existing) => existing.path.toLowerCase() === project.path.toLowerCase())) {
        setError('This project folder is already saved.');
        return;
      }
      setProjects((previous) => [...previous, { ...project, name: name.trim() || project.name }]);
      setPath('');
      setName('');
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  }

  if (!native) return <div className="data-empty">Open the desktop app to save local project folders.</div>;
  return (
    <div className="git-layout">
      <form className="data-card repo-picker" onSubmit={(event) => {
        event.preventDefault();
        void addProject();
      }}>
        <label htmlFor="project-folder"><FolderPlus size={17} /> Project folder</label>
        <div className="repo-form-row">
          <input aria-label="Project name" className="project-name-input" value={name} onChange={(event) => setName(event.target.value)} maxLength={80} placeholder="Project name (optional)" />
          <input id="project-folder" value={path} onChange={(event) => setPath(event.target.value)} placeholder="C:\Projects\my-project" />
          <button className="primary-button" type="submit" disabled={!path.trim() || busy}><FolderPlus size={15} /> Save folder</button>
        </div>
        {error && <div className="data-error" role="alert">{error}</div>}
      </form>
      {!projects.length && <div className="data-empty">No project folders saved.</div>}
      <ul className="project-list">
        {projects.map((project) => (
          <li className="data-card project-item" key={project.path}>
            <div><h2><Folder size={17} />{project.name}</h2><code title={project.path}>{project.path}</code></div>
            <div className="project-actions">
              <button className="secondary-button" onClick={() => onTerminal(project, 'commandPrompt')}><TerminalSquare size={15} /> Open CMD</button>
              <button className="secondary-button" onClick={() => onTerminal(project, 'powerShell')}><TerminalSquare size={15} /> Open PowerShell</button>
              <button className="secondary-button" onClick={() => onGit(project)}><GitBranch size={15} /> View Git</button>
              <button className="secondary-button" onClick={() => onHistory(project)}><History size={15} /> History</button>
              <button className="icon-button" aria-label={`Remove ${project.name} shortcut`} onClick={() =>
                setProjects((previous) => previous.filter((item) => item.path !== project.path))}><X size={16} /></button>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
