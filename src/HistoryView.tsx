import { useEffect, useState } from 'react';
import { History, RefreshCw, Search, Trash2 } from 'lucide-react';
import { deleteHistory, listHistory, readCommands, readHistory } from './history';
import type { HistorySession, IndexedCommand } from './history';
import { profiles } from './terminal';

export function HistoryView({ active, initialSearch = '' }: { active: boolean; initialSearch?: string }) {
  const [sessions, setSessions] = useState<HistorySession[]>([]);
  const [selected, setSelected] = useState('');
  const [sessionSearch, setSessionSearch] = useState(initialSearch);
  const [query, setQuery] = useState('');
  const [text, setText] = useState('');
  const [commands, setCommands] = useState<IndexedCommand[]>([]);
  const [mode, setMode] = useState<'transcript' | 'commands'>('transcript');
  const [error, setError] = useState<string>();
  const [confirm, setConfirm] = useState<string>();
  const [revision, setRevision] = useState(0);
  const matchingSessions = sessions.filter((session) => [
    session.projectName, session.projectPath, session.profileName ?? profiles[session.profile].name,
  ].some((value) => value?.toLowerCase().includes(sessionSearch.trim().toLowerCase())));

  useEffect(() => {
    if (!active) return;
    let current = true;
    void listHistory().then((items) => {
      if (!current) return;
      setSessions(items);
      setSelected((session) => items.some(({ id }) => id === session) ? session
        : (initialSearch ? items.find((item) => item.projectPath === initialSearch) : items[0])?.id ?? '');
    }).catch((failure) => { if (current) setError(String(failure)); });
    return () => { current = false; };
  }, [active, revision, initialSearch]);

  useEffect(() => {
    if (!active || !selected) return;
    let current = true;
    const timer = window.setTimeout(() => {
      const update = mode === 'transcript'
        ? readHistory(selected, query).then((output) => { if (current) setText(output); })
        : readCommands(selected, query).then((output) => { if (current) setCommands(output); });
      void update.catch((failure) => { if (current) setError(String(failure)); });
    }, 180);
    return () => { current = false; clearTimeout(timer); };
  }, [active, selected, query, revision, mode]);

  async function remove(id: string) {
    try {
      await deleteHistory(id);
      setText('');
      setConfirm(undefined);
      setRevision((previous) => previous + 1);
    } catch (failure) {
      setError(String(failure));
    }
  }

  return (
    <div className="history-view">
      <section className="data-card">
        <h2><History size={17} /> Saved sessions</h2>
        <input className="history-search history-session-search" aria-label="Filter saved sessions" placeholder="Filter by project or shell…" value={sessionSearch}
          onChange={(event) => setSessionSearch(event.target.value)} />
        <ul className="history-sessions">
          {matchingSessions.map((session) => (
            <li key={session.id}>
              <button className="change-button" aria-pressed={session.id === selected} onClick={() => {
                setSelected(session.id); setText(''); setQuery(''); setConfirm(undefined);
              }}>
                <span>{session.projectName ?? 'Terminal'} · {session.profileName ?? profiles[session.profile].name}<small>{new Date(session.updatedAt).toLocaleString()}</small></span>
              </button>
            </li>
          ))}
        </ul>
        {sessions.length === 0 && <p className="muted">No transcripts yet. Shell output appears here after using a terminal.</p>}
        {sessions.length > 0 && matchingSessions.length === 0 && <p className="muted">No matching saved sessions.</p>}
        <button className="secondary-button history-refresh" onClick={() => setRevision((previous) => previous + 1)}><RefreshCw size={14} /> Refresh</button>
      </section>
      <section className="data-card history-content">
        <h2><Search size={17} /> {mode === 'transcript' ? 'Transcript' : 'Executed commands'}</h2>
        {selected && <>
          <div className="operations-controls">
            <button className="secondary-button" aria-pressed={mode === 'transcript'} onClick={() => setMode('transcript')}>Transcript</button>
            <button className="secondary-button" aria-pressed={mode === 'commands'} onClick={() => setMode('commands')}>Commands</button>
          </div>
          <input aria-label={mode === 'transcript' ? 'Search transcript' : 'Search executed commands'} className="history-search"
            placeholder={mode === 'transcript' ? 'Search commands and output…' : 'Search executed commands…'} value={query} onChange={(event) => setQuery(event.target.value)} />
          {mode === 'transcript' ? <pre className="diff-output history-output">{text || (query ? 'No matching lines.' : 'No output to display.')}</pre>
            : commands.length ? <ol className="commits command-history">{commands.map(({ id, text, at }) => <li key={id}><code>{text}</code><span>{new Date(at).toLocaleString()}</span></li>)}</ol>
              : <p className="muted">{query ? 'No matching commands.' : 'No indexed commands for this session.'}</p>}
          <div className="history-actions">
            {confirm === selected ? <>
              <span>Delete this session’s transcript and indexed commands?</span>
              <button className="secondary-button" onClick={() => setConfirm(undefined)}>Cancel</button>
              <button className="secondary-button delete-history" onClick={() => void remove(selected)}>Delete transcript</button>
            </> : <button className="secondary-button" onClick={() => setConfirm(selected)}><Trash2 size={14} /> Delete history</button>}
          </div>
          <p className="muted">{mode === 'transcript' ? 'Search checks all recorded output. The display shows the latest matching text.' : 'PowerShell reports completed commands. Command Prompt indexes visible command lines submitted at its prompt.'}</p>
        </>}
        {error && <p className="data-error" role="alert">{error}</p>}
      </section>
    </div>
  );
}
