import { invoke } from '@tauri-apps/api/core';
import { createRoot } from 'react-dom/client';
import '@xterm/xterm/css/xterm.css';
import { App } from './App';
import { native } from './terminal';
import type { LaunchContext } from './terminal';
import './styles.css';

async function start() {
  const launchContext = native
    ? await invoke<LaunchContext | null>('take_launch_context').catch(() => null)
    : null;
  createRoot(document.getElementById('root')!).render(<App launchContext={launchContext ?? undefined} />);
}

void start();
