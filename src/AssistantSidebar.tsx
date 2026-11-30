import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Activity, Gauge, RefreshCw, Send, Sparkles, X } from 'lucide-react';
import type { ProcessInfo } from './OperationsView';
import { bytes } from './SystemView';
import type { Snapshot } from './SystemView';
import { native } from './terminal';

type Message = { role: 'user' | 'assistant'; content: string };
type Entry = Message & { display?: string; context?: string };
const modelKey = 'terminal-2077.assistantModel';
const cloudProviders = {
  openai: 'https://api.openai.com/v1/chat/completions',
  groq: 'https://api.groq.com/openai/v1/chat/completions',
  custom: '',
};

function savedModel(): string {
  try { return localStorage.getItem(modelKey) ?? ''; } catch { return ''; }
}

async function systemContext(): Promise<string> {
  const [system, processes] = await Promise.allSettled([
    invoke<Snapshot>('system_snapshot'),
    invoke<ProcessInfo[]>('process_snapshot'),
  ]);
  const lines: string[] = [];
  if (system.status === 'fulfilled') {
    const { cpu, memoryUsed, memoryTotal, gpus } = system.value;
    lines.push(`CPU use: ${cpu === null ? 'unavailable' : `${Math.round(cpu)}%`}`);
    if (memoryTotal) lines.push(`Memory: ${bytes(memoryUsed)} used of ${bytes(memoryTotal)} (${Math.round(memoryUsed / memoryTotal * 100)}%)`);
    if (gpus.length) lines.push(...gpus.map(({ name, load }) => `GPU ${name}: ${load === null ? 'unavailable' : `${Math.round(load)}%`}`));
  }
  if (processes.status === 'fulfilled') {
    const top = processes.value.sort((a, b) => b.memory - a.memory).slice(0, 5);
    if (top.length) lines.push(...top.map(({ name, memory, cpu }) => `Process ${name}: ${bytes(memory)} RAM, ${cpu.toFixed(1)}% CPU`));
  }
  if (!lines.length) throw new Error('Could not read a system snapshot. Try again or turn off system context.');
  return lines.join('\n');
}

function requestMessages(previous: Entry[], latest: Entry): Message[] {
  const encoder = new TextEncoder();
  let size = encoder.encode(latest.content).length;
  const messages: Message[] = [{ role: 'user', content: latest.content }];
  for (let index = previous.length - 2; index >= 0 && messages.length < 13; index -= 2) {
    const [question, answer] = previous.slice(index, index + 2);
    size += encoder.encode(question.content).length + encoder.encode(answer.content).length;
    if (size > 96 * 1024) break;
    messages.unshift({ role: question.role, content: question.content }, { role: answer.role, content: answer.content });
  }
  return messages;
}

export function AssistantSidebar({ open, onClose, onSystem, onProcesses }: {
  open: boolean;
  onClose: () => void;
  onSystem: () => void;
  onProcesses: () => void;
}) {
  const [models, setModels] = useState<string[]>([]);
  const [model, setModel] = useState(savedModel);
  const [provider, setProvider] = useState<'local' | keyof typeof cloudProviders>('local');
  const [cloudModel, setCloudModel] = useState('');
  const [customEndpoint, setCustomEndpoint] = useState('');
  const [key, setKey] = useState('');
  const [turns, setTurns] = useState<Entry[]>([]);
  const [pending, setPending] = useState<Entry>();
  const [question, setQuestion] = useState('');
  const [diagnostics, setDiagnostics] = useState('');
  const [includeSystem, setIncludeSystem] = useState(false);
  const [checking, setChecking] = useState(false);
  const [modelError, setModelError] = useState<string>();
  const [error, setError] = useState<string>();
  const [revision, setRevision] = useState(0);
  const thread = useRef<HTMLDivElement>(null);
  const questionInput = useRef<HTMLTextAreaElement>(null);
  const local = provider === 'local';
  const endpoint = provider === 'local' ? '' : (cloudProviders[provider] || customEndpoint.trim());
  const selectedModel = local ? model : cloudModel.trim();
  const ready = local ? !checking && models.includes(model) : !!(endpoint && cloudModel.trim() && key.trim());

  useEffect(() => {
    if (!open || !native || !local) return;
    let active = true;
    setChecking(true);
    setModelError(undefined);
    void invoke<string[]>('assistant_models').then((names) => {
      if (!active) return;
      setModels(names);
      setModel((current) => names.includes(current) ? current : names[0] ?? '');
    }).catch((failure) => {
      if (active) {
        setModels([]);
        setModelError(String(failure));
      }
    }).finally(() => { if (active) setChecking(false); });
    return () => { active = false; };
  }, [open, revision, local]);

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement;
    questionInput.current?.focus();
    return () => {
      if (previous instanceof HTMLElement && previous.getClientRects().length) previous.focus();
    };
  }, [open]);

  useEffect(() => {
    if (open && thread.current) thread.current.scrollTop = thread.current.scrollHeight;
  }, [turns, pending, open]);

  async function ask() {
    const prompt = question.trim();
    if (!prompt || !ready || pending) return;
    setError(undefined);
    setPending({ role: 'user', content: prompt });
    try {
      const snapshot = includeSystem ? await systemContext() : '';
      const attached = diagnostics.trim();
      const context = [snapshot && 'System snapshot', attached && 'Pasted diagnostics'].filter(Boolean).join(' · ');
      const content = [prompt, snapshot && `System snapshot:\n${snapshot}`, attached && `Pasted diagnostics:\n${attached}`].filter(Boolean).join('\n\n');
      const entry: Entry = { role: 'user', content, display: prompt, context };
      setPending(entry);
      const payload = { model: selectedModel, messages: requestMessages(turns, entry) };
      const answer = await invoke<string>(local ? 'assistant_chat' : 'assistant_cloud_chat', local ? payload : { ...payload, endpoint, key });
      setTurns((previous) => [...previous, entry, { role: 'assistant', content: answer }]);
      setQuestion('');
      setDiagnostics('');
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure));
    } finally {
      setPending(undefined);
    }
  }

  return (
    <aside className="assistant-panel" id="assistant-panel" aria-labelledby="assistant-heading" hidden={!open}
      onKeyDown={(event) => { if (event.key === 'Escape' && !event.defaultPrevented) onClose(); }}>
      <header>
        <h2 id="assistant-heading"><Sparkles size={19} /> AI Assistant</h2>
        <button className="icon-button" aria-label="Close AI assistant" onClick={onClose}><X size={17} /></button>
      </header>
      {!native ? <p className="assistant-state">Open Terminal 2077 as a desktop app to connect to Ollama.</p> : <>
        <div className="assistant-model"><label htmlFor="assistant-provider">Provider</label>
          <select id="assistant-provider" value={provider} disabled={!!pending} onChange={(event) => {
            setProvider(event.target.value as typeof provider);
            setTurns([]);
            setKey('');
            setCloudModel('');
            setError(undefined);
            setIncludeSystem(false);
            setDiagnostics('');
          }}>
            <option value="local">Local Ollama</option><option value="openai">OpenAI</option>
            <option value="groq">Groq</option><option value="custom">Custom compatible provider</option>
          </select>
        </div>
        {local ? <><div className="assistant-model">
          <label htmlFor="assistant-model">Ollama model</label>
          <select id="assistant-model" value={models.includes(model) ? model : ''} disabled={checking || !models.length || !!pending}
            onChange={(event) => {
              setModel(event.target.value);
              try { localStorage.setItem(modelKey, event.target.value); } catch { /* Use the selection for this window. */ }
            }}>
            {!models.length && <option value="">{checking ? 'Checking Ollama…' : 'No local models'}</option>}
            {models.map((name) => <option value={name} key={name}>{name}</option>)}
          </select>
          <button className="icon-button" aria-label="Refresh Ollama models" disabled={checking || !!pending} onClick={() => setRevision((value) => value + 1)}><RefreshCw size={15} /></button>
        </div>
        {modelError ? <p className="assistant-state" role="status">Ollama is unavailable. Start it on this computer and refresh the model list.</p>
          : !checking && !models.length && <p className="assistant-state" role="status">Install a local model in Ollama, then refresh the model list.</p>}
        </> : <div className="provider-fields">
          {provider === 'custom' && <label>HTTPS chat endpoint<input className="history-search" type="url" value={customEndpoint} disabled={!!pending} onChange={(event) => { setCustomEndpoint(event.target.value); setKey(''); setTurns([]); }} /></label>}
          <label>Cloud model<input className="history-search" value={cloudModel} disabled={!!pending} onChange={(event) => setCloudModel(event.target.value)} /></label>
          <label>API key<input className="history-search" type="password" autoComplete="off" value={key} disabled={!!pending} onChange={(event) => setKey(event.target.value)} /></label>
          <p className="muted">Send shares this conversation and any included diagnostics with the selected provider. The key stays in this window.</p>
        </div>}
        <div className="assistant-links">
          <button className="secondary-button" onClick={onProcesses}><Activity size={14} /> Processes</button>
          <button className="secondary-button" onClick={onSystem}><Gauge size={14} /> System</button>
          {turns.length > 0 && <button className="secondary-button" disabled={!!pending} onClick={() => { setTurns([]); setError(undefined); }}>Clear chat</button>}
        </div>
        <div className="assistant-thread" ref={thread} role="log" aria-label="Assistant conversation">
          {!turns.length && !pending && <p className="muted">Ask about memory use, a terminal error, or a Git problem.</p>}
          {[...turns, ...(pending ? [pending] : [])].map((entry, index) => (
            <article key={index} data-role={entry.role}>
              <strong>{entry.role === 'user' ? 'You' : 'Assistant'}</strong>
              <p>{entry.display ?? entry.content}</p>
              {entry.context && <small>{entry.context}</small>}
            </article>
          ))}
          {pending && <p className="muted" role="status">Waiting for {selectedModel}…</p>}
        </div>
        <form className="assistant-compose" onSubmit={(event) => { event.preventDefault(); void ask(); }}>
          {error && <p className="data-error" role="alert">{error}</p>}
          <label className="assistant-context"><input type="checkbox" checked={includeSystem} disabled={!!pending} onChange={(event) => setIncludeSystem(event.target.checked)} />
            <span>Include CPU, GPU, RAM, and top memory consumers</span></label>
          <details>
            <summary>Paste diagnostic text</summary>
            <textarea aria-label="Diagnostic text" rows={3} maxLength={10000} disabled={!!pending} value={diagnostics} onChange={(event) => setDiagnostics(event.target.value)} />
          </details>
          <label htmlFor="assistant-question">Ask the assistant</label>
          <textarea id="assistant-question" ref={questionInput} rows={3} maxLength={4000} disabled={!!pending} value={question}
            placeholder="Why is my RAM usage high?" onChange={(event) => setQuestion(event.target.value)} />
          <button className="primary-button" type="submit" disabled={!ready || !question.trim() || !!pending}><Send size={15} /> Send</button>
        </form>
      </>}
    </aside>
  );
}
