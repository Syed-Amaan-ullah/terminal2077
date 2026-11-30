import { Channel, invoke, isTauri } from '@tauri-apps/api/core';

export const profiles = {
  powerShell: { name: 'PowerShell', executable: 'powershell.exe', symbol: '›_' },
  commandPrompt: { name: 'Command Prompt', executable: 'cmd.exe', symbol: 'C:' },
  wsl: { name: 'WSL', executable: 'wsl.exe', symbol: '$' },
};

export type Profile = keyof typeof profiles;
export type LaunchContext = { cwd: string | null; commandPrompt: boolean };
export type SshAccount = { host: string; user: string; port: number; key?: string };
export type ContainerShell = 'sh' | 'bash' | 'cmd' | 'powershell';
export type TerminalTarget = (SshAccount & { kind: 'ssh' | 'sftp' }) | { kind: 'docker'; id: string; shell: ContainerShell };
export type Pane = { id: string; profile: Profile; cwd?: string; projectName?: string; projectPath?: string; target?: TerminalTarget; startup?: string };
export function paneProfile(pane: Pane) {
  if (!pane.target) return profiles[pane.profile];
  if (pane.target.kind === 'docker') return { name: 'Docker', executable: 'docker.exe', symbol: '›_' };
  return { name: pane.target.kind === 'ssh' ? 'SSH' : 'SFTP', executable: `${pane.target.kind}.exe`, symbol: '›_' };
}
export type PaneStatus = 'connecting' | 'online' | 'closed' | 'error' | 'preview';
export type Geometry = { cols: number; rows: number };
export type TerminalEvent = { type: 'output'; data: string } | { type: 'closed' };

export const native = isTauri();

// React can remount a pane before the native shell has finished closing.
let shellLifecycle = Promise.resolve();
function queueShellChange(change: () => Promise<void>) {
  const result = shellLifecycle.then(change);
  shellLifecycle = result.catch(() => {});
  return result;
}

export const terminal = {
  open(pane: Pane, size: Geometry, onEvent: (event: TerminalEvent) => void) {
    const events = new Channel<TerminalEvent>(onEvent);
    const opened = queueShellChange(() => invoke<void>('open_terminal', {
      id: pane.id, profile: pane.profile, cwd: pane.cwd, target: pane.target, ...size, events,
    }));
    return {
      opened,
      close: () => queueShellChange(async () => {
        if (await opened.then(() => true, () => false)) {
          await invoke<void>('close_terminal', { id: pane.id });
        }
      }),
    };
  },
  write(id: string, data: string) {
    return invoke<void>('write_terminal', { id, data });
  },
  resize(id: string, size: Geometry) {
    return invoke<void>('resize_terminal', { id, ...size });
  },
};
