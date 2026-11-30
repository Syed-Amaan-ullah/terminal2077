import { Fragment, useCallback, useEffect, useState } from 'react';
import type { CSSProperties } from 'react';
import { listen } from '@tauri-apps/api/event';
import { Activity, Boxes, Check, ChevronDown, CircleHelp, Code2, Columns2, Crosshair, Folder, Gauge, GitBranch, History, House, Layers2, Maximize2, Minimize2, Network, Palette, Pencil, Plug, Plus, Rows2, Search, Server, Settings, Sparkles, TerminalSquare, X } from 'lucide-react';
import { AssistantSidebar } from './AssistantSidebar';
import { CommandPalette } from './CommandPalette';
import type { PaletteCommand } from './CommandPalette';
import { DockerView } from './DockerView';
import { GitView } from './GitView';
import { HistoryView } from './HistoryView';
import { HomeView } from './HomeView';
import { IntentPanel } from './IntentPanel';
import { Modal } from './Modal';
import { MarketplaceView, loadPlugins } from './MarketplaceView';
import { NetworkView } from './NetworkView';
import { OperationsView, useLocalOperations } from './OperationsView';
import { PreferencesDialog } from './PreferencesDialog';
import { preferencesKey, readPreferences } from './preferences';
import { ProjectsView, storedProjects } from './ProjectsView';
import type { Project } from './ProjectsView';
import { RemoteView } from './RemoteView';
import { SnippetsView } from './SnippetsView';
import { SplitHandle } from './SplitHandle';
import { SystemView } from './SystemView';
import { TerminalPane } from './TerminalPane';
import { native, paneProfile, profiles } from './terminal';
import type { LaunchContext, Pane, PaneStatus, Profile, TerminalTarget } from './terminal';
import { themes } from './themes';
import type { ThemeId } from './themes';
import { readWorkspace, workspaceKey } from './workspace';
import type { SplitDirection, Tab, Workspace } from './workspace';

type View = 'home' | 'terminal' | 'system' | 'git' | 'projects' | 'history' | 'snippets' | 'processes' | 'ports' | 'docker' | 'ssh' | 'network' | 'plugins' | 'themes';
const views = [
  { id: 'home', label: 'Home', title: 'Command centre', icon: House },
  { id: 'terminal', label: 'Terminal', title: 'Terminal workspace', icon: TerminalSquare },
  { id: 'system', label: 'System', title: 'System intelligence', icon: Gauge },
  { id: 'git', label: 'Git', title: 'Git activity', icon: GitBranch },
  { id: 'projects', label: 'Projects', title: 'Projects', icon: Folder },
  { id: 'history', label: 'History', title: 'Terminal history', icon: History },
  { id: 'snippets', label: 'Snippets', title: 'Command snippets', icon: Code2 },
  { id: 'processes', label: 'Processes', title: 'Process manager', icon: Activity },
  { id: 'ports', label: 'Ports', title: 'Port manager', icon: Network },
  { id: 'docker', label: 'Docker', title: 'Docker Intelligence', icon: Boxes },
  { id: 'ssh', label: 'SSH', title: 'SSH and SFTP', icon: Server },
  { id: 'network', label: 'Network', title: 'Network Intelligence', icon: Network },
  { id: 'plugins', label: 'Plugins', title: 'Plugin marketplace', icon: Plug },
  { id: 'themes', label: 'Themes', title: 'Theme marketplace', icon: Palette },
] as const;
const primaryViews = views.slice(0, 5);
const toolViews = views.slice(5);
const profileIds = Object.keys(profiles) as Profile[];
const shortcuts = [
  ['Command palette', 'Ctrl Space'],
  ['New tab', 'Ctrl ⇧ T'],
  ['Split side by side', 'Ctrl ⇧ D'],
  ['Split top and bottom', 'Ctrl ⇧ E'],
  ['Close pane', 'Ctrl ⇧ W'],
  ['Focus mode', 'F11'],
];
const statusText: Record<PaneStatus, string> = {
  connecting: 'Connecting',
  online: 'Shell connected',
  closed: 'Session ended',
  error: 'Shell unavailable',
  preview: 'Browser preview',
};

function createPane(profile: Profile, project?: Project): Pane {
  return { id: crypto.randomUUID(), profile, cwd: project?.path, projectPath: project?.path, projectName: project?.name };
}

function createTab(profile: Profile, project?: Project): Tab {
  const pane = createPane(profile, project);
  return { id: pane.id, panes: [pane], active: pane.id };
}

function initialTheme(): ThemeId {
  try {
    const stored = localStorage.getItem('terminal-2077.theme');
    if (stored && Object.hasOwn(themes, stored)) return stored;
  } catch {
    // Storage can be unavailable in restricted browser sessions.
  }
  return 'ion';
}

export function App({ launchContext }: { launchContext?: LaunchContext }) {
  const [preferences, setPreferences] = useState(readPreferences);
  const [workspace, setWorkspace] = useState<Workspace>(() => {
    const restored = preferences.restoreSessions ? readWorkspace() : undefined;
    if (restored && !launchContext) return restored;
    const tab = createTab(launchContext?.commandPrompt ? 'commandPrompt' : preferences.profile);
    tab.panes[0].cwd = launchContext?.cwd ?? undefined;
    return { tabs: [...(restored?.tabs ?? []), tab], selected: tab.id };
  });
  const [projects, setProjects] = useState(storedProjects);
  const [theme, setTheme] = useState(initialTheme);
  const [plugins, setPlugins] = useState(loadPlugins);
  const themeIds = Object.keys(themes);
  const [overlay, setOverlay] = useState<'palette' | 'preferences' | 'rename' | 'shell' | 'intent'>();
  const [inlineIntent, setInlineIntent] = useState(false);
  const [intentSeed, setIntentSeed] = useState({ value: '', id: 0 });
  const [tabName, setTabName] = useState('');
  const [nextProfile, setNextProfile] = useState<Profile>('powerShell');
  const [preferencesError, setPreferencesError] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  const [view, setView] = useState<View>(launchContext ? 'terminal' : 'home');
  const [toolsOpen, setToolsOpen] = useState(false);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [directories, setDirectories] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState<{ text: string }>();
  const [gitTarget, setGitTarget] = useState<{ id: string; path: string }>();
  const [historyTarget, setHistoryTarget] = useState<{ id: string; path: string }>();
  const [statuses, setStatuses] = useState<Record<string, PaneStatus>>({});
  const selectedTab = workspace.tabs.find((tab) => tab.id === workspace.selected);
  const activePane = selectedTab?.panes.find((pane) => pane.id === selectedTab.active);
  const activeStatus = activePane && (statuses[activePane.id] ?? (native ? 'connecting' : 'preview'));
  const activeProfile = activePane && paneProfile(activePane);
  const activeDirectory = activePane && (directories[activePane.id] ?? activePane.cwd);
  const themeColors = themes[theme];
  const paneCount = workspace.tabs.reduce((count, tab) => count + tab.panes.length, 0);
  const canSplit = !!selectedTab && (selectedTab.panes.length > 1 || !activePane?.target);
  const operations = useLocalOperations(view === 'home' || view === 'processes' || view === 'ports');

  useEffect(() => {
    if (!native) return;
    const registration = listen('open-command-palette', () => setOverlay('palette'));
    void registration.catch(() => {});
    return () => { void registration.then((unlisten) => unlisten()).catch(() => {}); };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem('terminal-2077.theme', theme);
    } catch {
      // Keep the chosen theme for the current session.
    }
  }, [theme]);

  useEffect(() => {
    try {
      localStorage.setItem(preferencesKey, JSON.stringify(preferences));
      setPreferencesError(false);
    } catch {
      setPreferencesError(true);
    }
  }, [preferences]);

  useEffect(() => {
    try {
      if (!preferences.restoreSessions) {
        localStorage.removeItem(workspaceKey);
        return;
      }
      const tabs = workspace.tabs.flatMap((tab) => {
        const panes = tab.panes.filter((pane) => !pane.target)
          .map((pane) => ({ ...pane, startup: undefined, cwd: directories[pane.id] ?? pane.cwd }));
        return panes.length ? [{ ...tab, panes, active: panes.some(({ id }) => id === tab.active) ? tab.active : panes[0].id }] : [];
      });
      localStorage.setItem(workspaceKey, JSON.stringify({ ...workspace, tabs }));
    } catch {
      setPreferencesError(true);
    }
  }, [workspace, directories, preferences.restoreSessions]);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(undefined), 7500);
    return () => clearTimeout(timer);
  }, [copied]);

  const updateStatus = useCallback((id: string, value: PaneStatus) => {
    setStatuses((previous) => ({ ...previous, [id]: value }));
  }, []);
  const updateDirectory = useCallback((id: string, path: string) => {
    setDirectories((previous) => previous[id] === path ? previous : { ...previous, [id]: path });
  }, []);
  const showCopied = useCallback((text: string) => setCopied({ text }), []);

  function forgetStatuses(ids: string[]) {
    setStatuses((previous) => {
      const next = { ...previous };
      for (const id of ids) delete next[id];
      return next;
    });
    setDirectories((previous) => {
      const next = { ...previous };
      for (const id of ids) delete next[id];
      return next;
    });
  }

  function newTab(profile: Profile = preferences.profile, project?: Project) {
    const tab = createTab(profile, project);
    setWorkspace((previous) => ({ tabs: [...previous.tabs, tab], selected: tab.id }));
  }

  function splitPane(direction: SplitDirection) {
    if (!selectedTab || !activePane || !canSplit) return;
    const pane = selectedTab.panes.length === 1 && !activePane.target ? { ...activePane, id: crypto.randomUUID(), cwd: activeDirectory, startup: undefined } : undefined;
    if (selectedTab.panes.length === 1 && !pane) return;
    setWorkspace((previous) => ({
      ...previous,
      tabs: previous.tabs.map((tab) => tab.id === selectedTab.id
        ? { ...tab, split: direction, active: pane?.id ?? tab.active, panes: pane ? [...tab.panes, pane] : tab.panes }
        : tab),
    }));
  }

  function selectTab(id: string) {
    setWorkspace((previous) => ({ ...previous, selected: id }));
  }

  function selectPane(tabId: string, id: string) {
    setWorkspace((previous) => ({
      ...previous,
      tabs: previous.tabs.map((tab) => tab.id === tabId && tab.active !== id ? { ...tab, active: id } : tab),
    }));
  }

  function closeTab(id: string) {
    const tab = workspace.tabs.find((item) => item.id === id);
    if (!tab) return;
    forgetStatuses(tab.panes.map((pane) => pane.id));
    setWorkspace((previous) => {
      const index = previous.tabs.findIndex((item) => item.id === id);
      const tabs = previous.tabs.filter((item) => item.id !== id);
      const neighbor = tabs[Math.max(0, index - 1)];
      return { tabs, selected: previous.selected === id ? neighbor?.id ?? '' : previous.selected };
    });
  }

  function closePane() {
    if (!selectedTab || !activePane) return;
    const remaining = selectedTab.panes.filter((pane) => pane.id !== activePane.id);
    if (!remaining.length) {
      closeTab(selectedTab.id);
      return;
    }
    forgetStatuses([activePane.id]);
    setWorkspace((previous) => ({
      ...previous,
      tabs: previous.tabs.map((tab) => tab.id === selectedTab.id
        ? { ...tab, panes: remaining, active: remaining[0].id, split: undefined, ratio: undefined }
        : tab),
    }));
  }

  function beginRename() {
    if (!selectedTab) return;
    setTabName(selectedTab.name ?? '');
    setOverlay('rename');
  }

  function renameTab() {
    setWorkspace((previous) => ({
      ...previous,
      tabs: previous.tabs.map((tab) => tab.id === previous.selected ? { ...tab, name: tabName.trim() || undefined } : tab),
    }));
    setOverlay(undefined);
  }

  function beginShellChange() {
    if (!activePane || activePane.target) return;
    setNextProfile(activePane.profile);
    setOverlay('shell');
  }

  function changeActiveShell() {
    if (!selectedTab || !activePane || activePane.profile === nextProfile) return;
    const pane = { ...activePane, id: crypto.randomUUID(), profile: nextProfile, cwd: activeDirectory, startup: undefined };
    forgetStatuses([activePane.id]);
    setWorkspace((previous) => ({
      ...previous,
      tabs: previous.tabs.map((tab) => tab.id === selectedTab.id ? {
        ...tab, active: pane.id, panes: tab.panes.map((item) => item.id === activePane.id ? pane : item),
      } : tab),
    }));
    setOverlay(undefined);
    goToView('terminal');
  }

  function resizeSplit(id: string, ratio: number) {
    setWorkspace((previous) => ({
      ...previous,
      tabs: previous.tabs.map((tab) => tab.id === id && tab.ratio !== ratio ? { ...tab, ratio } : tab),
    }));
  }

  function restartPane(tabId: string, pane: Pane) {
    const replacement = { ...pane, id: crypto.randomUUID(), cwd: directories[pane.id] ?? pane.cwd, startup: undefined };
    forgetStatuses([pane.id]);
    setWorkspace((previous) => ({
      ...previous,
      tabs: previous.tabs.map((tab) => tab.id === tabId
        ? { ...tab, active: replacement.id, panes: tab.panes.map((item) => item.id === pane.id ? replacement : item) }
        : tab),
    }));
  }

  function goToView(next: View) {
    if (next !== 'terminal') setFocusMode(false);
    setToolsOpen(false);
    setView(next);
  }

  function describeTask(request = '') {
    setInlineIntent(false);
    setIntentSeed((previous) => ({ value: request, id: previous.id + 1 }));
    setOverlay('intent');
  }

  function openIntentShell(cwd: string, command?: string) {
    const name = cwd.split(/[\\/]/).filter(Boolean).at(-1) ?? 'Natural mode';
    openSpecialTerminal(name, { project: { name, path: cwd }, startup: command });
  }

  function launchTerminal(profile?: Profile) {
    newTab(profile);
    goToView('terminal');
  }

  function openProjectTerminal(project: Project, profile: Profile) {
    newTab(profile, project);
    goToView('terminal');
  }

  function openSpecialTerminal(name: string, options: { target?: TerminalTarget; startup?: string; project?: Project }) {
    const pane = { ...createPane('powerShell', options.project), projectName: name, target: options.target, startup: options.startup };
    const tab: Tab = { id: pane.id, panes: [pane], active: pane.id };
    setWorkspace((previous) => ({ tabs: [...previous.tabs, tab], selected: tab.id }));
    goToView('terminal');
  }

  function openProjectGit(project: Project) {
    setGitTarget({ id: crypto.randomUUID(), path: project.path });
    goToView('git');
  }

  function openProjectHistory(project: Project) {
    setHistoryTarget({ id: crypto.randomUUID(), path: project.path });
    goToView('history');
  }

  useEffect(() => {
    function onShortcut(event: KeyboardEvent) {
      if (event.repeat || event.isComposing) return;
      if (event.ctrlKey && !event.altKey && !event.metaKey
        && ((!event.shiftKey && event.code === 'Space') || (event.shiftKey && event.code === 'KeyP'))) {
        event.preventDefault();
        event.stopPropagation();
        setOverlay((current) => current === 'palette' ? undefined : 'palette');
        return;
      }
      if (overlay) return;
      if (event.target instanceof Element && event.target.closest('.assistant-panel, .intent-inline')) return;
      if (event.ctrlKey && event.shiftKey && !event.altKey && event.code === 'KeyT') {
        event.preventDefault();
        event.stopPropagation();
        launchTerminal();
        return;
      }
      if (view !== 'terminal') return;
      if (event.code === 'F11') {
        event.preventDefault();
        setFocusMode((previous) => !previous);
        return;
      }
      if (!event.ctrlKey || !event.shiftKey || event.altKey) return;
      if (!['KeyD', 'KeyE', 'KeyW'].includes(event.code)) return;
      event.preventDefault();
      event.stopPropagation();
      switch (event.code) {
        case 'KeyD': splitPane('side-by-side'); break;
        case 'KeyE': splitPane('stacked'); break;
        case 'KeyW': closePane(); break;
      }
    }
    document.addEventListener('keydown', onShortcut, true);
    return () => document.removeEventListener('keydown', onShortcut, true);
  });

  const commands: PaletteCommand[] = overlay === 'palette' ? [
    { id: 'intent', label: 'Describe a task', detail: '2077 Intent Engine', keywords: 'natural language mode', icon: Sparkles, run: () => describeTask() },
    ...views.map(({ id, label, icon }) => ({
      id: `view-${id}`, label: `Go to ${label}`, detail: 'Workspace view', icon,
      keywords: id === 'system' ? 'monitor CPU GPU memory RAM storage network' : undefined,
      run: () => goToView(id),
    })),
    ...profileIds.map((id) => ({
      id: `shell-${id}`, label: `New ${profiles[id].name} tab`, detail: profiles[id].executable,
      icon: TerminalSquare, run: () => { newTab(id); goToView('terminal'); },
    })),
    ...(canSplit ? [
      { id: 'split-columns', label: 'Split side by side', detail: 'Terminal layout', keywords: 'columns vertical', shortcut: 'Ctrl ⇧ D', icon: Columns2, run: () => { splitPane('side-by-side'); goToView('terminal'); } },
      { id: 'split-rows', label: 'Split top and bottom', detail: 'Terminal layout', keywords: 'rows horizontal stacked', shortcut: 'Ctrl ⇧ E', icon: Rows2, run: () => { splitPane('stacked'); goToView('terminal'); } },
    ] : []),
    ...(selectedTab ? [{ id: 'rename-tab', label: 'Rename terminal tab', detail: 'Terminal layout', icon: Pencil, run: beginRename }] : []),
    ...(activePane && !activePane.target ? [{ id: 'change-shell', label: 'Change active pane shell', detail: 'Terminal profiles', icon: TerminalSquare, run: beginShellChange }] : []),
    { id: 'focus', label: focusMode ? 'Exit focus mode' : 'Enter focus mode', detail: 'Terminal layout', shortcut: 'F11', icon: focusMode ? Minimize2 : Maximize2,
      run: () => { goToView('terminal'); setFocusMode((previous) => !previous); } },
    { id: 'preferences', label: 'Terminal preferences', detail: 'Font, cursor, and default shell', keywords: 'settings', icon: Settings, run: () => setOverlay('preferences') },
    { id: 'assistant', label: 'Open AI Assistant', detail: 'Ask a local Ollama model', keywords: 'diagnostics explain memory error', icon: Sparkles, run: () => setAssistantOpen(true) },
    ...themeIds.map((id) => ({
      id: `theme-${id}`, label: `Use ${themes[id].name} theme`, detail: 'Color theme', icon: Palette, run: () => setTheme(id),
    })),
    ...plugins.map((plugin) => ({
      id: `plugin-${plugin.id}`, label: plugin.name, detail: plugin.description, icon: Plug, run: () => goToView(plugin.view),
    })),
    ...projects.flatMap((project, index) => [
      { id: `project-powershell-${index}`, label: `Open ${project.name} in PowerShell`, detail: project.path, icon: Folder, run: () => openProjectTerminal(project, 'powerShell') },
      { id: `project-cmd-${index}`, label: `Open ${project.name} in Command Prompt`, detail: project.path, keywords: 'cmd', icon: Folder, run: () => openProjectTerminal(project, 'commandPrompt') },
      { id: `project-git-${index}`, label: `View Git for ${project.name}`, detail: project.path, icon: GitBranch, run: () => openProjectGit(project) },
    ]),
  ] : [];

  const colors = {
    '--accent': themeColors.accent,
    '--accent-rgb': themeColors.rgb,
    '--terminal-bg': themeColors.background,
  } as CSSProperties;

  return (
    <div className="app" style={colors} data-focus={focusMode}>
      <header className="topbar">
        <div className="identity">
          <span className="brand-icon"><TerminalSquare size={23} strokeWidth={1.65} /></span>
          <span className="brand-text">TERMINAL <strong>2077</strong></span>
        </div>
        <nav className="workspace-nav" aria-label="Workspace views">
          {primaryViews.map(({ id, label, icon: Icon }) => (
            <button key={id} onClick={() => goToView(id)} aria-current={view === id ? 'page' : undefined}><Icon size={15} />{label}</button>
          ))}
        </nav>
        <div className="topbar-right">
          <div className="tools-dropdown" onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget)) setToolsOpen(false);
          }} onKeyDown={(event) => {
            if (event.key === 'Escape') {
              setToolsOpen(false);
              event.currentTarget.querySelector('button')?.focus();
            }
          }}>
            <button className="secondary-button tools-toggle" aria-expanded={toolsOpen} onClick={() => setToolsOpen(!toolsOpen)}>Tools <ChevronDown size={13} /></button>
            {toolsOpen && <nav className="tools-menu" aria-label="Additional tools">{toolViews.map(({ id, label, icon: Icon }) => (
              <button key={id} aria-current={view === id ? 'page' : undefined} onClick={() => goToView(id)}><Icon size={15} />{label}</button>
            ))}</nav>}
          </div>
          <span className="environment"><span className={`indicator ${native ? 'online' : 'preview'}`} />{native ? 'LOCAL HOST' : 'BROWSER PREVIEW'}</span>
          <label className="theme-select">
            <Palette size={16} />
            <select aria-label="Color theme" value={theme} onChange={(event) => setTheme(event.target.value as ThemeId)}>
              {themeIds.map((id) => <option key={id} value={id}>{themes[id].name}</option>)}
            </select>
            <ChevronDown size={14} className="select-arrow" />
          </label>
          <button className="icon-button" onClick={() => setOverlay('palette')} title="Command palette (Ctrl+Space)" aria-label="Open command palette"><Search size={18} /></button>
          <button className="icon-button assistant-toggle" onClick={() => setAssistantOpen(!assistantOpen)}
            title="Local AI Assistant" aria-label="AI Assistant" aria-controls="assistant-panel" aria-expanded={assistantOpen}><Sparkles size={18} /></button>
          <button className="icon-button" onClick={() => setOverlay('preferences')} title="Terminal preferences" aria-label="Open terminal preferences"><Settings size={18} /></button>
        </div>
      </header>

      <main className="workspace">
        <div className="workspace-heading">
          <div>
            {view !== 'home' && <div className="eyebrow"><Crosshair size={14} /> COMMAND CENTRE</div>}
            <h1>{views.find((item) => item.id === view)?.title}</h1>
          </div>
          {view === 'terminal' && <button className="primary-button" onClick={() => newTab()}><Plus size={17} /> New terminal</button>}
        </div>

        <div className="workspace-grid" hidden={view !== 'terminal'}>
          <section className="terminal-frame" aria-label="Terminal workspace">
            <div className="terminal-toolbar">
              <div className="tab-strip" aria-label="Open terminals">
                {workspace.tabs.map((tab) => {
                  const profile = paneProfile(tab.panes[0]);
                  const selected = tab.id === workspace.selected;
                  const title = tab.name ?? (tab.panes[0].projectName ? `${tab.panes[0].projectName} · ${profile.name}` : profile.name);
                  return (
                    <div className="tab" data-selected={selected} key={tab.id}>
                      <button className="tab-label" aria-pressed={selected} onClick={() => selectTab(tab.id)} onDoubleClick={beginRename}>
                        <span className="profile-symbol">{profile.symbol}</span>
                        <span className="tab-title" title={title}>{title}</span>
                        {tab.panes.length > 1 && <span className="tab-pane-count">2</span>}
                      </button>
                      <button className="tab-close icon-button" onClick={() => closeTab(tab.id)} aria-label={`Close ${title} tab`}><X size={14} /></button>
                    </div>
                  );
                })}
                <button className="icon-button add-tab" onClick={() => newTab()} title="New terminal tab (Ctrl+Shift+T)" aria-label="New terminal tab"><Plus size={17} /></button>
              </div>
              <div className="toolbar-actions">
                <button type="button" className="icon-button" aria-label="Natural mode" title="Natural mode" aria-pressed={inlineIntent} onClick={() => {
                  setIntentSeed((previous) => ({ value: '', id: previous.id + 1 }));
                  setInlineIntent((previous) => !previous);
                }}><Sparkles size={17} /></button>
                <button className="icon-button" onClick={beginShellChange} disabled={!activePane || !!activePane.target}
                  title="Change active pane shell" aria-label="Change active pane shell"><TerminalSquare size={17} /></button>
                <button className="icon-button" onClick={() => splitPane('side-by-side')} disabled={!canSplit} title="Split side by side (Ctrl+Shift+D)" aria-label="Split side by side" aria-pressed={selectedTab?.split === 'side-by-side'}><Columns2 size={17} /></button>
                <button className="icon-button" onClick={() => splitPane('stacked')} disabled={!canSplit} title="Split top and bottom (Ctrl+Shift+E)" aria-label="Split top and bottom" aria-pressed={selectedTab?.split === 'stacked'}><Rows2 size={17} /></button>
                <button className="icon-button" onClick={closePane} disabled={!selectedTab} title="Close active pane (Ctrl+Shift+W)" aria-label="Close active pane"><X size={16} /></button>
                <button className="icon-button" onClick={() => setFocusMode(!focusMode)} title="Toggle focus mode (F11)" aria-label="Toggle focus mode" aria-pressed={focusMode}>
                  {focusMode ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
                </button>
              </div>
            </div>
            <div className="terminal-content">
              {workspace.tabs.map((tab) => (
                <div className="pane-grid" data-split={tab.split} key={tab.id} hidden={tab.id !== workspace.selected}
                  style={{ '--pane-first': `${tab.ratio ?? 50}fr`, '--pane-second': `${100 - (tab.ratio ?? 50)}fr` } as CSSProperties}>
                  {tab.panes.map((pane, index) => (
                    <Fragment key={pane.id}>
                      {index === 1 && tab.split && <SplitHandle direction={tab.split} ratio={tab.ratio ?? 50} onChange={(ratio) => resizeSplit(tab.id, ratio)} />}
                      <TerminalPane pane={pane} active={pane.id === tab.active}
                        visible={view === 'terminal' && tab.id === workspace.selected} theme={theme} preferences={preferences}
                        onActivate={() => selectPane(tab.id, pane.id)} onStatus={updateStatus}
                        onWorkingDirectory={updateDirectory} onCopied={showCopied}
                        onRestart={() => restartPane(tab.id, pane)} />
                    </Fragment>
                  ))}
                </div>
              ))}
              {!selectedTab && (
                <div className="terminal-message empty-message">
                  <span className="prompt-mark">›_</span>
                  <strong>No terminals open</strong>
                  <button className="primary-button" onClick={() => newTab()}><Plus size={16} /> New terminal</button>
                </div>
              )}
            </div>
          </section>

          {!focusMode && (
            <aside className="sidebar" aria-label="Workspace controls">
              <section className="side-card session-card">
                <h2><Layers2 size={16} /> Active session</h2>
                <div className="session-details">
                  <span className="session-glyph">{activeProfile?.symbol ?? '–'}</span>
                  <div>
                    <strong>{activeProfile?.name ?? 'No active shell'}</strong>
                    {activeProfile && <code>{activeProfile.executable}</code>}
                  </div>
                </div>
                {activeDirectory && <p className="session-path" title={activeDirectory}>{activeDirectory}</p>}
                {activeStatus && <div className="session-status" role="status"><span className={`indicator ${activeStatus}`} />{statusText[activeStatus]}</div>}
              </section>
              <section className="side-card">
                <h2><TerminalSquare size={16} /> Shell profiles</h2>
                <div className="profile-list">
                  {profileIds.map((id) => (
                    <button className="profile-button" key={id} onClick={() => newTab(id)}>
                      <span className="profile-symbol">{profiles[id].symbol}</span><span>{profiles[id].name}</span><Plus size={15} />
                    </button>
                  ))}
                </div>
              </section>
              <section className="side-card shortcut-card">
                <h2><CircleHelp size={16} /> Shortcuts</h2>
                <dl>{shortcuts.map(([label, keys]) => <div key={label}><dt>{label}</dt><dd><kbd>{keys}</kbd></dd></div>)}</dl>
              </section>
            </aside>
          )}
        </div>
        <div className="data-frame" hidden={view !== 'home'}>
          <HomeView active={view === 'home'} tabs={workspace.tabs.length} panes={paneCount} projects={projects}
            onNewTerminal={launchTerminal} onProjects={() => goToView('projects')}
            onTerminal={() => goToView('terminal')} onSystem={() => goToView('system')}
            onGit={() => projects[0] ? openProjectGit(projects[0]) : goToView('git')}
            onProjectTerminal={openProjectTerminal} listeners={operations.listeners} processes={operations.processes}
            onPorts={() => goToView('ports')} onDocker={() => goToView('docker')}
            onDevServer={(project, startup) => openSpecialTerminal(project.name, { project, startup })} />
        </div>
        <div className="data-frame" hidden={view !== 'system'}><SystemView active={view === 'system'} /></div>
        <div className="data-frame" hidden={view !== 'git'}><GitView key={gitTarget?.id} active={view === 'git'} initialPath={gitTarget?.path} /></div>
        <div className="data-frame" hidden={view !== 'projects'}>
          <ProjectsView projects={projects} setProjects={setProjects} onTerminal={openProjectTerminal} onGit={openProjectGit} onHistory={openProjectHistory} />
        </div>
        <div className="data-frame" hidden={view !== 'history'}><HistoryView key={historyTarget?.id} active={view === 'history'} initialSearch={historyTarget?.path} /></div>
        <div className="data-frame" hidden={view !== 'snippets'}><SnippetsView onCopied={showCopied} /></div>
        <div className="data-frame" hidden={view !== 'processes'}><OperationsView mode="processes" {...operations} /></div>
        <div className="data-frame" hidden={view !== 'ports'}><OperationsView mode="ports" {...operations} /></div>
        <div className="data-frame" hidden={view !== 'docker'}><DockerView active={view === 'docker'} onTerminal={(name, target) => openSpecialTerminal(name, { target })} /></div>
        <div className="data-frame" hidden={view !== 'ssh'}><RemoteView onTerminal={(name, target) => openSpecialTerminal(name, { target })} /></div>
        <div className="data-frame" hidden={view !== 'network'}><NetworkView active={view === 'network'} /></div>
        {(['plugins', 'themes'] as const).map((mode) => <div key={mode} className="data-frame" hidden={view !== mode}>
          <MarketplaceView mode={mode} plugins={plugins} setPlugins={setPlugins} theme={theme} onTheme={setTheme} onCopied={showCopied} onOpen={goToView} />
        </div>)}
      </main>

      <footer className="statusbar">
        <div><span className={`indicator ${activeStatus ?? 'closed'}`} />{activeStatus ? statusText[activeStatus] : 'Idle'}<span className="status-divider" />{workspace.tabs.length} {workspace.tabs.length === 1 ? 'tab' : 'tabs'} · {paneCount} {paneCount === 1 ? 'pane' : 'panes'}</div>
        <div className="build-label">TERMINAL 2077 <span className="status-divider" /> v0.1.0</div>
      </footer>
      <AssistantSidebar open={assistantOpen} onClose={() => setAssistantOpen(false)}
        onSystem={() => goToView('system')} onProcesses={() => goToView('processes')} />
      {copied && <div className="clipboard-preview" role="status">
        <div><Check size={16} /><strong>Copied to clipboard</strong>
          <button className="icon-button" aria-label="Dismiss copied text" onClick={() => setCopied(undefined)}><X size={15} /></button>
        </div>
        <pre>{copied.text.slice(0, 360)}{copied.text.length > 360 ? '…' : ''}</pre>
      </div>}
      {overlay === 'palette' && <CommandPalette commands={commands} onDismiss={() => setOverlay(undefined)} onDescribe={describeTask} />}
      <IntentPanel open={overlay === 'intent' || (!overlay && inlineIntent && view === 'terminal')} embedded={overlay !== 'intent'}
        seed={intentSeed.value} launchId={intentSeed.id} activeDirectory={activePane?.target ? undefined : activeDirectory}
        projectDirectory={activePane?.projectPath} projects={projects} sessionId={activePane?.id}
        onClose={() => { setOverlay(undefined); setInlineIntent(false); }} onShell={openIntentShell} />
      {overlay === 'preferences' && <PreferencesDialog value={preferences} storageError={preferencesError}
        onChange={setPreferences} onDismiss={() => setOverlay(undefined)} />}
      {overlay === 'rename' && <Modal className="settings-dialog" labelId="rename-title" onDismiss={() => setOverlay(undefined)}>
        <form onSubmit={(event) => { event.preventDefault(); renameTab(); }}>
          <header className="dialog-heading"><h2 id="rename-title">Rename terminal tab</h2></header>
          <div className="rename-field"><input className="history-search" aria-label="Tab name" data-initial-focus maxLength={80}
            placeholder="Use shell or project name" value={tabName} onChange={(event) => setTabName(event.target.value)} /></div>
          <footer className="dialog-footer settings-footer">
            <button className="secondary-button" type="button" onClick={() => setOverlay(undefined)}>Cancel</button>
            <button className="primary-button" type="submit">Save name</button>
          </footer>
        </form>
      </Modal>}
      {overlay === 'shell' && <Modal className="settings-dialog" labelId="change-shell-title" onDismiss={() => setOverlay(undefined)}>
        <form onSubmit={(event) => { event.preventDefault(); changeActiveShell(); }}>
          <header className="dialog-heading"><h2 id="change-shell-title">Change active pane shell</h2></header>
          <div className="settings-fields">
            <label>Shell profile <select data-initial-focus value={nextProfile} onChange={(event) => setNextProfile(event.target.value as Profile)}>
              {profileIds.map((id) => <option key={id} value={id}>{profiles[id].name}</option>)}
            </select></label>
          </div>
          <p className="shell-change-note">Switching profiles ends the current shell. Its transcript stays in History.</p>
          <footer className="dialog-footer settings-footer">
            <button className="secondary-button" type="button" onClick={() => setOverlay(undefined)}>Cancel</button>
            <button className="primary-button" type="submit" disabled={nextProfile === activePane?.profile}>Switch shell</button>
          </footer>
        </form>
      </Modal>}
    </div>
  );
}
