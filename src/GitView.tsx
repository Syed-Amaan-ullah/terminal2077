import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { FileText, FolderGit2, GitBranch, GitCommitHorizontal, RefreshCw } from 'lucide-react';
import { native } from './terminal';

type FileChange = { path: string; originalPath: string | null; index: string; workingTree: string; conflict: boolean };
type Repository = {
  root: string;
  branch: string;
  upstream: string | null;
  ahead: number;
  behind: number;
  files: FileChange[];
  commits: { hash: string; subject: string; author: string; date: string }[];
};
type Diff = { content: string; truncated: boolean };
type FileMode = 'working' | 'staged';

function diffLine(line: string): string {
  if (line.startsWith('@@')) return 'hunk';
  if (line.startsWith('+++') || line.startsWith('---')) return 'file';
  if (line.startsWith('+')) return 'added';
  if (line.startsWith('-')) return 'removed';
  return '';
}

export function GitView({ active, initialPath }: { active: boolean; initialPath?: string }) {
  const [input, setInput] = useState(initialPath ?? '');
  const [request, setRequest] = useState<{ path?: string }>({ path: initialPath });
  const [repository, setRepository] = useState<Repository>();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [filePath, setFilePath] = useState<string>();
  const [preferredMode, setPreferredMode] = useState<FileMode>('working');
  const [diff, setDiff] = useState<Diff>();
  const [diffError, setDiffError] = useState<string>();
  const file = repository?.files.find((entry) => entry.path === filePath);
  const hasWorking = !!file && file.workingTree !== '.' && file.workingTree !== '?';
  const hasStaged = !!file && file.index !== '.' && file.index !== '?' && !file.conflict;
  const mode: FileMode = hasStaged && (!hasWorking || preferredMode === 'staged') ? 'staged' : 'working';

  useEffect(() => {
    if (!active || !native) return;
    let current = true;
    setLoading(true);
    setError(undefined);
    void invoke<Repository>('git_snapshot', { path: request.path }).then((data) => {
      if (current) {
        setRepository(data);
        setFilePath((selected) => data.files.some((entry) => entry.path === selected) ? selected : undefined);
      }
    }).catch((failure) => {
      if (current) {
        setRepository(undefined);
        setError(String(failure));
      }
    }).finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [active, request]);

  useEffect(() => {
    setDiff(undefined);
    setDiffError(undefined);
    if (!active || !repository || !file || (!hasWorking && !hasStaged)) return;
    let current = true;
    void invoke<Diff>('git_diff', {
      root: repository.root, path: file.path, originalPath: file.originalPath, staged: mode === 'staged',
    }).then((result) => { if (current) setDiff(result); })
      .catch((failure) => { if (current) setDiffError(String(failure)); });
    return () => { current = false; };
  }, [active, repository, file, hasWorking, hasStaged, mode]);

  if (!native) return <div className="data-empty">Open the desktop app to inspect a local Git repository.</div>;
  return (
    <div className="git-layout">
      <form className="data-card repo-picker" onSubmit={(event) => {
        event.preventDefault();
        setRequest({ path: input.trim() || undefined });
      }}>
        <label htmlFor="repository-folder"><FolderGit2 size={17} /> Repository folder</label>
        <div className="repo-form-row">
          <input id="repository-folder" value={input} onChange={(event) => setInput(event.target.value)} placeholder={repository?.root ?? 'Folder path or leave blank for the launch directory'} />
          <button className="primary-button" disabled={loading} type="submit"><RefreshCw size={15} /> {loading ? 'Loading…' : 'Refresh'}</button>
        </div>
        {error && <div className="data-error" role="alert">{error}</div>}
      </form>
      {repository && <>
        <section className="repo-branch" aria-label="Current branch">
          <GitBranch size={18} /><strong>{repository.branch}</strong>
          <span title={repository.root}>{repository.root}</span>
          {repository.upstream && <code title={repository.upstream}>↑ {repository.ahead} · ↓ {repository.behind}</code>}
        </section>
        <div className="git-grid">
          <section className="data-card">
            <h2><FileText size={17} /> Changes <span>{repository.files.length}</span></h2>
            {repository.files.length === 0 && <p className="muted">Working tree clean.</p>}
            <ul className="change-list">
              {repository.files.map((entry) => (
                <li key={entry.path}>
                  <button className="change-button" aria-pressed={entry.path === filePath} onClick={() => {
                    setFilePath(entry.path);
                    setPreferredMode('working');
                  }}>
                    <code className={entry.conflict ? 'conflict' : ''} title={entry.conflict ? 'Merge conflict' : 'Index and working tree status'}>{entry.conflict ? '!' : `${entry.index}${entry.workingTree}`}</code>
                    <span title={entry.path}>{entry.originalPath && `${entry.originalPath} → `}{entry.path}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
          <section className="data-card diff-card">
            <h2><FileText size={17} /> Diff</h2>
            {file ? <>
              <p className="diff-path">{file.path}</p>
              {(hasWorking || hasStaged) ? <>
                <div className="diff-modes">
                  {hasWorking && <button className="secondary-button" aria-pressed={mode === 'working'} onClick={() => setPreferredMode('working')}>Working tree</button>}
                  {hasStaged && <button className="secondary-button" aria-pressed={mode === 'staged'} onClick={() => setPreferredMode('staged')}>Staged</button>}
                </div>
                {diffError ? <p className="data-error" role="alert">{diffError}</p>
                  : diff?.content ? <pre className="diff-output">{diff.content.split('\n').map((line, index) =>
                    <span key={index} className={diffLine(line)}>{line || ' '}{'\n'}</span>)}</pre>
                  : <p className="muted">{diff ? 'Git returned an empty diff.' : 'Loading diff…'}</p>}
                {diff?.truncated && <p className="muted">Preview limited to the first 192 KiB.</p>}
              </> : <p className="muted">Untracked file. Stage it in the terminal to review its Git diff.</p>}
            </> : <p className="muted">Select a changed file to inspect it.</p>}
          </section>
          <section className="data-card commit-card">
            <h2><GitCommitHorizontal size={17} /> Recent commits</h2>
            {repository.commits.length === 0 && <p className="muted">This branch has no commits yet.</p>}
            <ol className="commits">
              {repository.commits.map(({ hash, subject, author, date }) => (
                <li key={hash}><code>{hash}</code><strong>{subject}</strong><span>{author} · {date}</span></li>
              ))}
            </ol>
          </section>
        </div>
      </>}
    </div>
  );
}
