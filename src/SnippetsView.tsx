import { useState } from 'react';
import { Clipboard, Code2, Plus, Trash2 } from 'lucide-react';

type Snippet = { id: string; name: string; command: string };
const snippetsKey = 'terminal-2077.snippets';

function readSnippets(): Snippet[] {
  try {
    const items = JSON.parse(localStorage.getItem(snippetsKey) ?? '[]');
    return Array.isArray(items) ? items.filter((item) => item && typeof item.id === 'string'
      && typeof item.name === 'string' && typeof item.command === 'string') : [];
  } catch {
    return [];
  }
}

export function SnippetsView({ onCopied }: { onCopied: (value: string) => void }) {
  const [snippets, setSnippets] = useState(readSnippets);
  const [name, setName] = useState('');
  const [command, setCommand] = useState('');
  const [editing, setEditing] = useState<string>();
  const [error, setError] = useState<string>();

  function save(items: Snippet[]) {
    try {
      localStorage.setItem(snippetsKey, JSON.stringify(items));
      setSnippets(items);
      setError(undefined);
      return true;
    } catch {
      setError('Could not save snippets to this device.');
      return false;
    }
  }

  function clearEditor() {
    setName('');
    setCommand('');
    setEditing(undefined);
  }

  return (
    <div className="snippets-layout">
      <form className="data-card snippet-form" onSubmit={(event) => {
        event.preventDefault();
        if (!name.trim() || !command.trim()) return;
        const snippet = { id: editing ?? crypto.randomUUID(), name: name.trim(), command };
        const next = editing ? snippets.map((item) => item.id === editing ? snippet : item) : [...snippets, snippet];
        if (save(next)) clearEditor();
      }}>
        <h2><Code2 size={17} /> {editing ? 'Edit snippet' : 'Add snippet'}</h2>
        <label>Snippet name<input className="history-search" maxLength={80} value={name} onChange={(event) => setName(event.target.value)} /></label>
        <label>Command<textarea className="history-search" rows={3} maxLength={12000} value={command} onChange={(event) => setCommand(event.target.value)} /></label>
        <div className="snippet-actions">
          {editing && <button className="secondary-button" type="button" onClick={clearEditor}>Cancel</button>}
          <button className="primary-button" type="submit" disabled={!name.trim() || !command.trim()}><Plus size={15} /> Save snippet</button>
        </div>
        {error && <p className="data-error" role="alert">{error}</p>}
      </form>
      <div className="snippet-list">
        {!snippets.length && <div className="data-empty">No saved snippets.</div>}
        {snippets.map((snippet) => (
          <article className="data-card" key={snippet.id}>
            <h2><Code2 size={17} /> {snippet.name}</h2>
            <pre className="diff-output">{snippet.command}</pre>
            <div className="snippet-actions">
              <button className="secondary-button" onClick={() => {
                void navigator.clipboard.writeText(snippet.command).then(() => onCopied(snippet.command))
                  .catch(() => setError('Could not copy the snippet to the clipboard.'));
              }}><Clipboard size={14} /> Copy</button>
              <button className="secondary-button" onClick={() => {
                setName(snippet.name); setCommand(snippet.command); setEditing(snippet.id);
              }}>Edit</button>
              <button className="icon-button" aria-label={`Delete ${snippet.name}`} onClick={() => {
                if (save(snippets.filter(({ id }) => id !== snippet.id)) && editing === snippet.id) clearEditor();
              }}><Trash2 size={15} /></button>
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}
