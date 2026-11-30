import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Sparkles, X } from 'lucide-react';
import { Modal } from './Modal';
import type { Project } from './ProjectsView';
import { native } from './terminal';

type References = { folder?: string; file?: string; folderHistory?: string[] };
type Context = { root: string; cwd: string; references: References };
type Preview = { id: number; risk: 'safe' | 'moderate' | 'dangerous' | 'review'; steps: string[]; commands: string[]; review: boolean };
type Result = { cwd: string; references: References; lines: string[]; shell?: { cwd: string; command: string } };
type Workflow = { name: string; requests: string[] };
const workflowKey = 'terminal-2077.naturalWorkflows';
const confirmationKey = 'terminal-2077.naturalConfirmChanges';
const shortcutExamples = ['create backend', 'open backend', 'back', 'home', 'list', 'read README.md',
  'tree', 'info package.json', 'find .pdf', 'ip', 'ports', 'port 3000', 'whoami', 'code'];
const windowsPath = (path: string) => path.replaceAll('/', '\\').replace(/\\+$/, '').toLowerCase();

function savedWorkflows(): Workflow[] {
  try {
    const items: unknown = JSON.parse(localStorage.getItem(workflowKey) ?? '[]');
    if (Array.isArray(items)) return items.filter((item) => typeof item?.name === 'string'
      && Array.isArray(item.requests) && item.requests.every((request: unknown) => typeof request === 'string'));
  } catch { /* Keep the engine usable when storage is unavailable. */ }
  return [];
}

export function IntentPanel({ open, embedded, seed, launchId, activeDirectory, projectDirectory, projects, sessionId, onClose, onShell }: {
  open: boolean;
  embedded: boolean;
  seed: string;
  launchId: number;
  activeDirectory?: string;
  projectDirectory?: string;
  projects: Project[];
  sessionId?: string;
  onClose: () => void;
  onShell: (cwd: string, command?: string) => void;
}) {
  const [input, setInput] = useState('');
  const [mode, setMode] = useState<'natural' | 'ai'>('natural');
  const [model, setModel] = useState('');
  const [models, setModels] = useState<string[]>([]);
  const [modelError, setModelError] = useState('');
  const [folder, setFolder] = useState('');
  const [sessions, setSessions] = useState<Record<string, Context>>({});
  const [preview, setPreview] = useState<{ plan: Preview; key: string; context: Context }>();
  const [output, setOutput] = useState<string[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [workflows, setWorkflows] = useState(savedWorkflows);
  const [alias, setAlias] = useState('');
  const [workflowText, setWorkflowText] = useState('');
  const [confirmChanges, setConfirmChanges] = useState(() => {
    try { return localStorage.getItem(confirmationKey) !== 'false'; } catch { return true; }
  });
  const composer = useRef<HTMLTextAreaElement>(null);

  const root = folder.trim() || projectDirectory || activeDirectory || projects[0]?.path || '';
  const key = `${sessionId ?? 'workspace'}:${windowsPath(root)}`;
  const normalizedRoot = windowsPath(root);
  const normalizedCurrent = windowsPath(activeDirectory ?? '');
  const currentInRoot = normalizedCurrent === normalizedRoot || normalizedCurrent.startsWith(normalizedRoot + '\\');
  const context = sessions[key] ?? { root, cwd: currentInRoot ? activeDirectory ?? root : root, references: {} };

  useEffect(() => {
    if (!open) return;
    setInput(seed);
    setPreview(undefined);
    setOutput([]);
    setError('');
    if (embedded) composer.current?.focus();
    // A new palette launch can prefill the composer while leaving session references intact.
  }, [open, embedded, seed, launchId]);

  useEffect(() => {
    if (!open || mode !== 'ai' || !native) return;
    let current = true;
    setModelError('');
    void invoke<string[]>('assistant_models').then((items) => {
      if (!current) return;
      setModels(items);
      setModel((existing) => items.includes(existing) ? existing : items[0] ?? '');
    }).catch((failure) => { if (current) setModelError(String(failure)); });
    return () => { current = false; };
  }, [mode, open]);

  async function execute(plan: Preview, planKey: string, planContext: Context, confirmed: boolean) {
    setBusy(true);
    setError('');
    try {
      const result = await invoke<Result>('execute_intent', { id: plan.id, confirmed });
      setSessions((previous) => ({ ...previous, [planKey]: { ...planContext, cwd: result.cwd, references: result.references } }));
      setOutput(result.lines);
      setPreview(undefined);
      if (result.shell) {
        onShell(result.shell.cwd, result.shell.command);
        onClose();
      }
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  }

  async function plan(value: string) {
    if (!context.root || !value.trim() || busy) return;
    setError('');
    setOutput([]);
    setPreview(undefined);
    setBusy(true);
    const workflow = workflows.find((item) => item.name.toLowerCase() === value.trim().toLowerCase());
    try {
      const result = await invoke<Preview>(mode === 'ai' ? 'plan_ai_intent' : 'plan_intent', mode === 'ai'
        ? { context, prompt: value, model }
        : { context, requests: workflow?.requests ?? value.split(/\r?\n/).map((item) => item.trim()).filter(Boolean) });
      if (!result.review && (result.risk === 'safe' || (result.risk === 'moderate' && !confirmChanges))) {
        await execute(result, key, context, false);
      } else {
        setPreview({ plan: result, key, context });
      }
    } catch (failure) {
      setError(String(failure));
    } finally {
      setBusy(false);
    }
  }

  function saveWorkflows(items: Workflow[]) {
    try {
      localStorage.setItem(workflowKey, JSON.stringify(items));
      setWorkflows(items);
      return true;
    } catch {
      setError('Could not save workflows on this device.');
      return false;
    }
  }

  if (!open) return null;
  const content = <>
    <header className="dialog-heading">
      <h2 id="intent-title"><Sparkles size={18} /> 2077 Intent Engine</h2>
      <button className="icon-button" type="button" aria-label="Close Intent Engine" onClick={onClose} disabled={busy}><X size={17} /></button>
    </header>
    {!native ? <p className="intent-content muted">Open the Windows app to run Natural mode tasks.</p> :
      <div className="intent-content">
        <div className="intent-mode">
          <button className="secondary-button" aria-pressed={mode === 'natural'} disabled={busy} onClick={() => { setMode('natural'); setPreview(undefined); }}>Natural</button>
          <button className="secondary-button" aria-pressed={mode === 'ai'} disabled={busy} onClick={() => { setMode('ai'); setPreview(undefined); }}>AI plan</button>
          <button className="secondary-button" disabled={busy || !context.cwd} onClick={() => {
            onShell(context.cwd);
            onClose();
          }}>Open classic shell here</button>
        </div>
        <label className="intent-field">Project or working folder
          <input className="history-search" aria-label="Intent working folder" list="intent-folders" value={folder} placeholder={root || 'Enter an absolute folder path'}
            disabled={busy} onChange={(event) => { setFolder(event.target.value); setPreview(undefined); setOutput([]); }} />
        </label>
        <datalist id="intent-folders">{projects.map(({ path, name }) => <option key={path} value={path}>{name}</option>)}</datalist>
        {context.cwd && <p className="intent-directory"><code>{context.cwd}</code></p>}
        {mode === 'ai' && <label className="intent-field">Local Ollama model
          <select className="history-search" value={model} disabled={busy} onChange={(event) => { setModel(event.target.value); setPreview(undefined); }}>
            {!models.length && <option value="">No local model available</option>}
            {models.map((name) => <option key={name}>{name}</option>)}
          </select>
        </label>}
        {mode === 'ai' && modelError && <p className="muted" role="status">Start Ollama with a local model to plan complex requests.</p>}
        <form className="snippet-form" onSubmit={(event) => { event.preventDefault(); void plan(input); }}>
          <label htmlFor="intent-request">What do you want to do?</label>
          <textarea id="intent-request" className="history-search" rows={3} maxLength={3000} ref={composer} data-initial-focus
            placeholder="Try create backend, open backend, list, or ip" value={input} disabled={busy}
            onChange={(event) => { setInput(event.target.value); setPreview(undefined); }}
            onKeyDown={(event) => {
              if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                event.preventDefault(); if (mode !== 'ai' || model) void plan(input);
              }
            }} />
          <div className="intent-mode">
            <button className="primary-button" type="submit" disabled={!context.root || !input.trim() || busy || (mode === 'ai' && !model)}>{busy ? 'Working…' : mode === 'ai' ? 'Generate plan' : 'Submit request'}</button>
            <label className="intent-check"><input type="checkbox" checked={confirmChanges} disabled={busy} onChange={(event) => {
              setConfirmChanges(event.target.checked);
              try { localStorage.setItem(confirmationKey, String(event.target.checked)); } catch { /* Use the choice for this window. */ }
            }} /> Confirm file changes</label>
          </div>
        </form>
        <details className="intent-workflows">
          <summary>Command shortcuts</summary>
          <div className="intent-mode">
            {shortcutExamples.map((example) => <button className="secondary-button" key={example} disabled={busy} onClick={() => {
              setMode('natural');
              setInput(example);
              setPreview(undefined);
              composer.current?.focus();
            }}><code>{example}</code></button>)}
          </div>
        </details>
        {preview && <section className="data-card intent-review" aria-label="Reviewed plan">
          <h3>{preview.plan.risk === 'dangerous' ? 'Confirm deletion' : 'Review plan'}</h3>
          <ol>{preview.plan.steps.map((step, index) => <li key={index}>{step}</li>)}</ol>
          {preview.plan.commands.map((command) => <pre className="diff-output" key={command}>{command}</pre>)}
          <div className="intent-mode">
            <button type="button" className="primary-button" disabled={busy}
              onClick={() => void execute(preview.plan, preview.key, preview.context, true)}>{preview.plan.risk === 'dangerous' ? 'Confirm and delete' : 'Execute reviewed plan'}</button>
            <button type="button" className="secondary-button" disabled={busy} onClick={() => setPreview(undefined)}>Cancel plan</button>
          </div>
        </section>}
        {error && <p className="data-error" role="alert">{error}</p>}
        {output.length > 0 && <pre className="diff-output intent-output" role="status">{output.join('\n')}</pre>}
        <details className="intent-workflows">
          <summary>Teach a shortcut</summary>
          <form className="snippet-form" onSubmit={(event) => {
            event.preventDefault();
            const name = alias.trim();
            const requests = workflowText.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
            if (!name || requests.length === 0 || requests.length > 6 || requests.some((value) => value.length > 350)) {
              setError('Enter a shortcut phrase and one to six short tasks.'); return;
            }
            const next = workflows.filter((item) => item.name.toLowerCase() !== name.toLowerCase());
            if (next.length >= 30) { setError('Remove an existing shortcut before adding another.'); return; }
            if (saveWorkflows([...next, { name, requests }])) { setAlias(''); setWorkflowText(''); setError(''); }
          }}>
            <label>When I say <input className="history-search" value={alias} maxLength={80} onChange={(event) => setAlias(event.target.value)} /></label>
            <label>Tasks, one per line<textarea className="history-search" value={workflowText} maxLength={2200} onChange={(event) => setWorkflowText(event.target.value)} /></label>
            <button className="secondary-button" type="submit" disabled={busy}>Save shortcut</button>
          </form>
          {workflows.map((item) => <div className="intent-mode" key={item.name}>
            <button className="secondary-button" disabled={busy} onClick={() => { setMode('natural'); setInput(item.name); setPreview(undefined); }}>{item.name}</button>
            <button className="icon-button" aria-label={'Remove shortcut ' + item.name} disabled={busy} onClick={() => saveWorkflows(workflows.filter(({ name }) => name !== item.name))}><X size={14} /></button>
          </div>)}
        </details>
      </div>}
  </>;
  return embedded ? <aside className="workspace-dialog intent-inline" aria-labelledby="intent-title">{content}</aside> :
    <Modal className="intent-dialog" labelId="intent-title" onDismiss={() => { if (!busy) onClose(); }}>{content}</Modal>;
}
