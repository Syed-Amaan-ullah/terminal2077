import { useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { galleryThemes, installTheme, parseTheme, themes } from './themes';
import { native } from './terminal';

const destinations = ['system', 'network', 'docker', 'ssh', 'ports', 'git', 'history', 'snippets', 'processes'] as const;
export type PluginDestination = typeof destinations[number];
export type Plugin = { id: string; name: string; description: string; view: PluginDestination; permissions: ['openView'] };
const key = 'terminal-2077.plugins';
const catalog: Plugin[] = [
  { id: 'docker-monitor', name: 'Docker Monitor', description: 'Open container inventory, resource usage, and logs.', view: 'docker', permissions: ['openView'] },
  { id: 'port-finder', name: 'Port Finder', description: 'Open localhost ports and process ownership.', view: 'ports', permissions: ['openView'] },
  { id: 'network-monitor', name: 'Network Monitor', description: 'Open interface graphs and active TCP connections.', view: 'network', permissions: ['openView'] },
];

function validatePlugin(value: unknown): Plugin {
  if (!value || typeof value !== 'object') throw new Error('Choose a plugin JSON object.');
  const item = value as Partial<Plugin>;
  if (typeof item.id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(item.id)
    || typeof item.name !== 'string' || !item.name.trim() || item.name.length > 80
    || typeof item.description !== 'string' || item.description.length > 500
    || !item.view || !destinations.includes(item.view)
    || !Array.isArray(item.permissions) || item.permissions.length !== 1 || item.permissions[0] !== 'openView') {
    throw new Error('A plugin needs an ID, name, description, supported view, and the openView permission.');
  }
  return { id: item.id, name: item.name, description: item.description, view: item.view, permissions: ['openView'] };
}

export function loadPlugins(): Plugin[] {
  try { return JSON.parse(localStorage.getItem(key) ?? '[]').map(validatePlugin); }
  catch { return []; }
}

export function MarketplaceView({ mode, plugins, setPlugins, theme, onTheme, onCopied, onOpen }: {
  mode: 'plugins' | 'themes';
  plugins: Plugin[];
  setPlugins: (items: Plugin[]) => void;
  theme: string;
  onTheme: (id: string) => void;
  onCopied: (text: string) => void;
  onOpen: (view: PluginDestination) => void;
}) {
  const [message, setMessage] = useState('');
  const [draft, setDraft] = useState('');
  const [candidate, setCandidate] = useState<Plugin>();
  const [catalogUrl, setCatalogUrl] = useState('');
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [remotePlugins, setRemotePlugins] = useState<Plugin[]>([]);
  const [remoteThemes, setRemoteThemes] = useState<ReturnType<typeof parseTheme>[]>([]);
  function save(items: Plugin[]) {
    try { localStorage.setItem(key, JSON.stringify(items)); setPlugins(items); setMessage(''); return true; }
    catch { setMessage('Could not save plugins on this device.'); return false; }
  }
  function applyTheme(value: unknown, id?: string) {
    try { onTheme(installTheme(value, id)); setMessage('Theme installed and applied.'); }
    catch (failure) { setMessage(String(failure)); }
  }
  async function loadCatalog() {
    setCatalogLoading(true); setMessage('');
    try {
      const data = await invoke<{ plugins?: unknown[]; themes?: unknown[] }>('marketplace_catalog', { url: catalogUrl.trim() });
      const items = mode === 'plugins' ? data?.plugins : data?.themes;
      if (!Array.isArray(items)) throw new Error(`The catalog needs a ${mode} array.`);
      if (mode === 'plugins') setRemotePlugins(items.slice(0, 100).map(validatePlugin));
      else setRemoteThemes(items.slice(0, 100).map(parseTheme));
      setMessage(`Loaded ${Math.min(items.length, 100)} catalog entries.`);
    } catch (failure) { setMessage(String(failure)); }
    finally { setCatalogLoading(false); }
  }
  return <div className="operations-view">
    <form className="data-card operations-controls" onSubmit={(event) => { event.preventDefault(); void loadCatalog(); }}>
      <input className="history-search" type="url" aria-label="HTTPS catalog URL" placeholder="HTTPS catalog JSON URL" value={catalogUrl} onChange={(event) => setCatalogUrl(event.target.value)} />
      <button className="secondary-button" type="submit" disabled={!native || !catalogUrl.trim() || catalogLoading}>{catalogLoading ? 'Loading…' : 'Load catalog'}</button>
    </form>
    {mode === 'themes' ? <>
      <div className="home-dev-grid">{[...Object.entries(galleryThemes).filter(([id]) => !Object.hasOwn(themes, `custom-${id}`)), ...Object.entries(themes)].map(([id, item]) => (
        <section className="data-card theme-card" key={id}>
          <h2>{item.name}</h2><div className="theme-swatch" style={{ background: item.background, color: item.text }}>
            <code style={{ color: item.accent }}>›_</code> Terminal 2077
          </div>
          <button className="secondary-button" aria-pressed={theme === id} onClick={() => Object.hasOwn(themes, id) ? onTheme(id) : applyTheme(item, `custom-${id}`)}>
            {theme === id ? 'Applied' : Object.hasOwn(themes, id) ? 'Apply theme' : 'Install theme'}
          </button>
        </section>
      ))}</div>
      {remoteThemes.length > 0 && <div className="home-dev-grid">{remoteThemes.map((item, index) => (
        <section className="data-card" key={index}><h2>{item.name}</h2>
          <div className="theme-swatch" style={{ background: item.background, color: item.text }}><code style={{ color: item.accent }}>›_</code> Terminal 2077</div>
          <button className="secondary-button" onClick={() => applyTheme(item)}>Install theme</button>
        </section>
      ))}</div>}
      <section className="data-card snippet-form"><h2>Import or share a theme</h2>
        <label>Theme JSON<textarea className="history-search" rows={4} maxLength={12000} value={draft} onChange={(event) => setDraft(event.target.value)} /></label>
        <div className="snippet-actions">
          <button className="secondary-button" onClick={() => { try { applyTheme(JSON.parse(draft)); } catch { setMessage('Theme JSON could not be parsed.'); } }} disabled={!draft.trim()}>Import theme</button>
          <button className="secondary-button" onClick={() => {
            const { name, accent, background, text, violet } = themes[theme] ?? themes.ion;
            const json = JSON.stringify({ name, accent, background, text, violet }, null, 2);
            void navigator.clipboard.writeText(json).then(() => onCopied(json)).catch(() => setMessage('Could not copy the theme.'));
          }}>Copy active theme JSON</button>
        </div>
      </section>
    </> : <>
      <div className="home-dev-grid">{Array.from(new Map([...catalog, ...remotePlugins, ...plugins].map((item) => [item.id, item])).values()).map((item) => {
        const installed = plugins.some(({ id }) => id === item.id);
        return <section className="data-card" key={item.id}><h2>{item.name}</h2><p className="muted">{item.description}</p>
          <div className="snippet-actions">
            {installed ? <><button className="secondary-button" onClick={() => onOpen(item.view)}>Open</button>
              <button className="secondary-button" onClick={() => save(plugins.filter(({ id }) => id !== item.id))}>Uninstall</button></>
              : <button className="secondary-button" onClick={() => setCandidate(item)}>Review permissions</button>}
          </div>
        </section>;
      })}</div>
      <section className="data-card snippet-form"><h2>Import a plugin manifest</h2>
        <label>Plugin JSON<textarea className="history-search" rows={4} maxLength={12000} value={draft} onChange={(event) => setDraft(event.target.value)} /></label>
        <button className="secondary-button" disabled={!draft.trim()} onClick={() => {
          try { setCandidate(validatePlugin(JSON.parse(draft))); setMessage(''); }
          catch (failure) { setMessage(String(failure)); }
        }}>Review manifest</button>
        <p className="muted">This catalog supports declarative shortcuts to built-in views. The openView permission grants navigation only.</p>
      </section>
      {candidate && <section className="data-card"><h2>{candidate.name}</h2>
        <p className="muted">This plugin requests permission to open the {candidate.view} view.</p>
        <div className="snippet-actions">
          <button className="secondary-button" onClick={() => setCandidate(undefined)}>Cancel</button>
          <button className="primary-button" onClick={() => {
            if (save([...plugins.filter(({ id }) => id !== candidate.id), candidate])) setCandidate(undefined);
          }}>Install plugin</button>
        </div>
      </section>}
    </>}
    {message && <p className="muted" role="status">{message}</p>}
  </div>;
}
