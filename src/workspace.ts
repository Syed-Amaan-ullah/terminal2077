import { profiles } from './terminal';
import type { Pane } from './terminal';

export type SplitDirection = 'side-by-side' | 'stacked';
export type Tab = { id: string; panes: Pane[]; active: string; split?: SplitDirection; ratio?: number; name?: string };
export type Workspace = { tabs: Tab[]; selected: string };
export const workspaceKey = 'terminal-2077.workspace';

export function readWorkspace(): Workspace | undefined {
  try {
    const workspace = JSON.parse(localStorage.getItem(workspaceKey) ?? 'null') as Workspace | null;
    if (!workspace || !Array.isArray(workspace.tabs)) return;
    const tabIds = new Set<string>();
    const paneIds = new Set<string>();
    const tabs: Tab[] = [];
    for (const tab of workspace.tabs) {
      if (!tab || typeof tab.id !== 'string' || !tab.id || tabIds.has(tab.id) || !Array.isArray(tab.panes)
        || !tab.panes.length || tab.panes.length > 2) return;
      for (const pane of tab.panes) {
        if (!pane || typeof pane.id !== 'string' || !pane.id || paneIds.has(pane.id)
          || typeof pane.profile !== 'string' || !Object.hasOwn(profiles, pane.profile)
          || [pane.cwd, pane.projectPath, pane.projectName].some((value) => value !== undefined && typeof value !== 'string')) return;
        paneIds.add(pane.id);
      }
      tabIds.add(tab.id);
      tabs.push({
        ...tab,
        active: tab.panes.some(({ id }) => id === tab.active) ? tab.active : tab.panes[0].id,
        split: tab.panes.length === 2 ? (tab.split === 'stacked' ? 'stacked' : 'side-by-side') : undefined,
        ratio: typeof tab.ratio === 'number' && tab.ratio >= 20 && tab.ratio <= 80 ? tab.ratio : undefined,
        name: typeof tab.name === 'string' ? tab.name.trim().slice(0, 80) || undefined : undefined,
      });
    }
    return { tabs, selected: tabIds.has(workspace.selected) ? workspace.selected : tabs[0]?.id ?? '' };
  } catch {
    return;
  }
}
