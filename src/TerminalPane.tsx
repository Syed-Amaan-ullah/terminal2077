import { useEffect, useRef, useState } from 'react';
import { FitAddon } from '@xterm/addon-fit';
import { Terminal } from '@xterm/xterm';
import { RotateCcw } from 'lucide-react';
import { terminalFonts } from './preferences';
import type { Preferences } from './preferences';
import { recordCommand, recordOutput } from './history';
import { native, paneProfile, terminal } from './terminal';
import type { Geometry, Pane, PaneStatus } from './terminal';
import { terminalTheme } from './themes';
import type { ThemeId } from './themes';

type Props = {
  pane: Pane;
  active: boolean;
  visible: boolean;
  theme: ThemeId;
  preferences: Preferences;
  onActivate: () => void;
  onStatus: (id: string, status: PaneStatus) => void;
  onRestart: () => void;
  onWorkingDirectory: (id: string, path: string) => void;
  onCopied: (text: string) => void;
};

function windowsDirectory(value: string): string | undefined {
  if (value.startsWith('winpath:')) {
    const path = value.slice(8);
    return /^(?:[a-z]:\\|\\\\)[^\x00-\x1f]*$/i.test(path) ? path : undefined;
  }
  try {
    const url = new URL(value);
    if (url.protocol !== 'file:') return;
    const path = decodeURIComponent(url.pathname).replaceAll('/', '\\');
    if (url.hostname && url.hostname !== 'localhost') return `\\\\${url.hostname}${path}`;
    if (/^\\[a-z]:\\/i.test(path)) return path.slice(1);
  } catch {
    return;
  }
}

export function TerminalPane({ pane, active, visible, theme, preferences, onActivate, onStatus, onRestart, onWorkingDirectory, onCopied }: Props) {
  const host = useRef<HTMLDivElement>(null);
  const emulator = useRef<Terminal | null>(null);
  const fit = useRef<FitAddon | null>(null);
  const currentTheme = useRef(theme);
  const currentPreferences = useRef(preferences);
  const startupSent = useRef(false);
  const [status, setStatus] = useState<PaneStatus>(native ? 'connecting' : 'preview');
  const [error, setError] = useState<string>();
  const [geometry, setGeometry] = useState<Geometry>();
  const profile = paneProfile(pane);

  useEffect(() => {
    const element = host.current!;
    const settings = currentPreferences.current;
    const instance = new Terminal({
      theme: terminalTheme(currentTheme.current),
      fontFamily: terminalFonts[settings.font].family,
      fontSize: settings.fontSize,
      lineHeight: 1.22,
      cursorStyle: settings.cursor,
      cursorWidth: 2,
      cursorBlink: settings.cursorBlink,
      scrollback: 6000,
      disableStdin: true,
      macOptionIsMeta: true,
    });
    const fitAddon = new FitAddon();
    instance.loadAddon(fitAddon);
    instance.open(element);
    emulator.current = instance;
    fit.current = fitAddon;

    let alive = true;
    let connected = false;
    let ended = false;
    const startupOutput: Uint8Array[] = [];
    let startupTimer: number | undefined;
    let inputQueue = Promise.resolve();
    let inputFailed = false;
    let historyFailed = false;
    let cmdPrompt: { line: number; column: number } | undefined;
    const decoder = new TextDecoder();
    const size = () => ({ cols: instance.cols, rows: instance.rows });
    const updateStatus = (value: PaneStatus) => {
      setStatus(value);
      onStatus(pane.id, value);
    };
    const enableInput = () => {
      if (!connected || !instance.options.disableStdin) return;
      clearTimeout(startupTimer);
      instance.options.disableStdin = false;
      updateStatus('online');
    };
    const fitToContainer = () => {
      if (element.clientWidth && element.clientHeight) fitAddon.fit();
    };
    const resize = instance.onResize((dimensions) => {
      setGeometry(dimensions);
      if (connected) void terminal.resize(pane.id, dimensions).catch(() => {});
    });
    const input = instance.onData((data) => {
      if (!connected) return;
      const buffer = instance.buffer.active;
      const last = buffer.baseY + buffer.cursorY;
      const prompt = data === '\r' ? cmdPrompt : undefined;
      const submitted = prompt && last >= prompt.line && last - prompt.line <= 20
        ? Array.from({ length: last - prompt.line + 1 }, (_, index) =>
          buffer.getLine(prompt.line + index)?.translateToString(true, index === 0 ? prompt.column : 0) ?? '').join('')
        : '';
      if (data.includes('\r') || data.includes('\x03')) cmdPrompt = undefined;
      inputQueue = inputQueue.then(async () => {
        if (!connected) return;
        try {
          await terminal.write(pane.id, data);
          if (submitted) void recordCommand(pane.id, submitted).catch(() => {});
          inputFailed = false;
        } catch (failure) {
          if (connected && !inputFailed) {
            setError(String(failure));
            inputFailed = true;
          }
        }
      });
    });
    const location = instance.parser.registerOscHandler(7, (value) => {
      const path = windowsDirectory(value);
      if (path) onWorkingDirectory(pane.id, path);
      if (path && pane.startup && !startupSent.current) {
        startupSent.current = true;
        void terminal.write(pane.id, `${pane.startup}\r`).catch((failure) => setError(String(failure)));
      }
      return true;
    });
    const commandMarker = instance.parser.registerOscHandler(777, (data) => {
      if (pane.target) return true;
      if (pane.profile === 'commandPrompt' && data === 'cmd-ready') {
        const buffer = instance.buffer.active;
        cmdPrompt = { line: buffer.baseY + buffer.cursorY, column: buffer.cursorX };
      } else if (pane.profile === 'powerShell' && data.startsWith('command:') && data.length < 72000) {
        try {
          const text = new TextDecoder().decode(Uint8Array.from(atob(data.slice(8)), (character) => character.charCodeAt(0)));
          void recordCommand(pane.id, text).catch(() => {});
        } catch { /* Ignore malformed shell markers. */ }
      }
      return true;
    });
    const selection = instance.onSelectionChange(() => {
      if (!currentPreferences.current.copySelection) return;
      const text = instance.getSelection();
      if (!text) return;
      void navigator.clipboard.writeText(text).then(() => {
        if (alive) onCopied(text);
      }).catch(() => {
        if (alive) setError('Could not copy the selection to the clipboard.');
      });
    });
    function saveHistory(text: string) {
      if (historyFailed) return;
      void recordOutput(pane, text).catch(() => {
        if (alive && !historyFailed) setError('Terminal output could not be saved to history.');
        historyFailed = true;
      });
    }
    instance.attachCustomKeyEventHandler((event) => {
      if (event.type !== 'keydown' || !event.ctrlKey || !event.shiftKey) return true;
      if (event.code === 'KeyC') {
        if (instance.hasSelection()) {
          void navigator.clipboard.writeText(instance.getSelection()).catch((failure) => setError(String(failure)));
        }
        return false;
      }
      if (event.code === 'KeyV') {
        if (connected) {
          void navigator.clipboard.readText().then((text) => {
            if (connected) instance.paste(text);
          }).catch((failure) => setError(String(failure)));
        }
        return false;
      }
      return true;
    });
    const observer = new ResizeObserver(fitToContainer);
    observer.observe(element);
    fitToContainer();
    setGeometry(size());

    let shell: ReturnType<typeof terminal.open> | undefined;
    if (native) {
      setError(undefined);
      updateStatus('connecting');
      const initialSize = size();
      shell = terminal.open(pane, initialSize, (event) => {
        if (!alive) return;
        if (event.type === 'output') {
          const bytes = Uint8Array.from(atob(event.data), (byte) => byte.charCodeAt(0));
          if (connected) {
            enableInput();
            instance.write(bytes);
          } else {
            startupOutput.push(bytes);
          }
          saveHistory(decoder.decode(bytes, { stream: true }));
        } else {
          ended = true;
          connected = false;
          clearTimeout(startupTimer);
          saveHistory(decoder.decode());
          for (const bytes of startupOutput.splice(0)) instance.write(bytes);
          instance.options.disableStdin = true;
          updateStatus('closed');
          instance.writeln('\r\n\x1b[90m[Session ended]\x1b[0m');
        }
      });
      void shell.opened.then(() => {
        if (!alive || ended) return;
        connected = true;
        if (startupOutput.length) {
          // ConPTY can request the cursor position before the open call returns.
          enableInput();
          for (const bytes of startupOutput.splice(0)) instance.write(bytes);
        } else {
          // A quiet shell must still accept input even if it prints no startup prompt.
          startupTimer = window.setTimeout(enableInput, 3000);
        }
        const currentSize = size();
        if (currentSize.cols !== initialSize.cols || currentSize.rows !== initialSize.rows) {
          void terminal.resize(pane.id, currentSize).catch(() => {});
        }
      }).catch((failure) => {
        if (!alive) return;
        setError(String(failure));
        updateStatus('error');
      });
    } else {
      updateStatus('preview');
    }

    return () => {
      alive = false;
      connected = false;
      clearTimeout(startupTimer);
      void shell?.close().catch(() => {});
      observer.disconnect();
      resize.dispose();
      input.dispose();
      selection.dispose();
      location.dispose();
      commandMarker.dispose();
      instance.dispose();
      emulator.current = null;
      fit.current = null;
    };
  }, [pane, onStatus, onWorkingDirectory, onCopied]);

  useEffect(() => {
    currentTheme.current = theme;
    if (emulator.current) emulator.current.options.theme = terminalTheme(theme);
  }, [theme]);

  useEffect(() => {
    currentPreferences.current = preferences;
    if (!emulator.current || !host.current) return;
    const instance = emulator.current;
    instance.options.fontFamily = terminalFonts[preferences.font].family;
    instance.options.fontSize = preferences.fontSize;
    instance.options.cursorStyle = preferences.cursor;
    instance.options.cursorBlink = preferences.cursorBlink;
    if (host.current.clientWidth && host.current.clientHeight) fit.current?.fit();
  }, [preferences]);

  useEffect(() => {
    if (!visible) return;
    const frame = requestAnimationFrame(() => {
      fit.current?.fit();
      if (active) emulator.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [active, visible]);

  return (
    <section className="pane" data-active={active} aria-label={`${profile.name} terminal pane`} onFocus={onActivate} onPointerDown={onActivate}>
      <header className="pane-header">
        <span className="pane-name"><span className="profile-symbol">{profile.symbol}</span>{profile.name}</span>
        <span className="pane-meta">
          {geometry && <span>{geometry.cols} × {geometry.rows}</span>}
          <span className={`indicator ${status}`} title={status} />
        </span>
      </header>
      <div className="terminal-body">
        <div className="terminal-host" ref={host} />
        {status === 'connecting' && <div className="terminal-message">Opening {profile.name}…</div>}
        {status === 'preview' && (
          <div className="terminal-message preview-message">
            <span className="prompt-mark">›_</span>
            <strong>Desktop shell required</strong>
            <span>Open Terminal 2077 as a desktop app to start {profile.name}.</span>
            <code>npm run tauri dev</code>
          </div>
        )}
        {error && <div className="terminal-error" role="alert">{error}</div>}
        {(status === 'closed' || status === 'error') && (
          <button className="restart-button" onClick={onRestart}><RotateCcw size={14} /> Restart shell</button>
        )}
      </div>
    </section>
  );
}
