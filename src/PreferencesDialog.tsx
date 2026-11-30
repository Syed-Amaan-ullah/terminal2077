import { X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { Modal } from './Modal';
import { cursorStyles, defaultPreferences, fontSizes, terminalFonts } from './preferences';
import type { Preferences } from './preferences';
import { native, profiles } from './terminal';

export function PreferencesDialog({ value, storageError, onChange, onDismiss }: {
  value: Preferences;
  storageError: boolean;
  onChange: (value: Preferences) => void;
  onDismiss: () => void;
}) {
  const [shortcut, setShortcut] = useState<string>();
  useEffect(() => {
    if (native) void invoke<string>('global_palette_shortcut').then(setShortcut).catch(() => {});
  }, []);
  function update<Key extends keyof Preferences>(key: Key, next: Preferences[Key]) {
    onChange({ ...value, [key]: next });
  }

  return (
    <Modal className="settings-dialog" labelId="settings-title" onDismiss={onDismiss}>
      <header className="dialog-heading">
        <h2 id="settings-title">Terminal preferences</h2>
        <button type="button" className="icon-button" aria-label="Close preferences" onClick={onDismiss}><X size={17} /></button>
      </header>
      <div className="settings-fields">
        <label>
          <span>Default shell<small>Used for new tabs and app startup.</small></span>
          <select data-initial-focus value={value.profile} onChange={(event) => update('profile', event.target.value as Preferences['profile'])}>
            {Object.entries(profiles).map(([id, profile]) => <option key={id} value={id}>{profile.name}</option>)}
          </select>
        </label>
        <label>
          <span>Font family</span>
          <select value={value.font} onChange={(event) => update('font', event.target.value as Preferences['font'])}>
            {Object.entries(terminalFonts).map(([id, font]) => <option key={id} value={id}>{font.name}</option>)}
          </select>
        </label>
        <label>
          <span>Font size</span>
          <span className="font-size-control">
            <input type="range" min={fontSizes.min} max={fontSizes.max} value={value.fontSize}
              aria-label="Font size" onChange={(event) => update('fontSize', event.target.valueAsNumber)} />
            <output>{value.fontSize} px</output>
          </span>
        </label>
        <label>
          <span>Cursor shape</span>
          <select value={value.cursor} onChange={(event) => update('cursor', event.target.value as Preferences['cursor'])}>
            {cursorStyles.map((style) => <option key={style} value={style}>{style}</option>)}
          </select>
        </label>
        <label>
          <span>Blinking cursor</span>
          <input type="checkbox" checked={value.cursorBlink} onChange={(event) => update('cursorBlink', event.target.checked)} />
        </label>
        <label>
          <span>Restore terminal sessions<small>Reopen previous tabs, splits, and working folders on startup.</small></span>
          <input type="checkbox" checked={value.restoreSessions} onChange={(event) => update('restoreSessions', event.target.checked)} />
        </label>
        <label>
          <span>Copy on select<small>Automatically copy selected prompts, commands, and output, and show a preview.</small></span>
          <input type="checkbox" checked={value.copySelection} onChange={(event) => update('copySelection', event.target.checked)} />
        </label>
      </div>
      {storageError && <p className="settings-error" role="alert">Preferences could not be saved across app restarts.</p>}
      {shortcut !== undefined && <p className="shell-change-note">{shortcut ? `${shortcut} opens the command palette system-wide.` : 'The system-wide shortcut is unavailable. Use Ctrl+Shift+P inside the app.'}</p>}
      <footer className="dialog-footer settings-footer">
        <button className="secondary-button" onClick={() => onChange(defaultPreferences())}>Reset defaults</button>
        <button className="primary-button" onClick={onDismiss}>Done</button>
      </footer>
    </Modal>
  );
}
