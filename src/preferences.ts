import { profiles } from './terminal';
import type { Profile } from './terminal';

export const terminalFonts = {
  cascadia: { name: 'Cascadia Code', family: '"Cascadia Code", "Cascadia Mono", Consolas, monospace' },
  consolas: { name: 'Consolas', family: 'Consolas, monospace' },
  courier: { name: 'Courier New', family: '"Courier New", monospace' },
};

export const cursorStyles = ['bar', 'block', 'underline'] as const;
export const fontSizes = { min: 10, max: 26 };
export const preferencesKey = 'terminal-2077.preferences';

export type Preferences = {
  font: keyof typeof terminalFonts;
  fontSize: number;
  cursor: typeof cursorStyles[number];
  cursorBlink: boolean;
  profile: Profile;
  restoreSessions: boolean;
  copySelection: boolean;
};

export function defaultPreferences(): Preferences {
  return {
    font: 'cascadia',
    fontSize: 14,
    cursor: 'bar',
    cursorBlink: !window.matchMedia('(prefers-reduced-motion: reduce)').matches,
    profile: 'powerShell',
    restoreSessions: false,
    copySelection: true,
  };
}

export function readPreferences(): Preferences {
  const defaults = defaultPreferences();
  try {
    const saved = JSON.parse(localStorage.getItem(preferencesKey) ?? '{}') as
      (Partial<Preferences> & { copyCmdSelection?: boolean }) | null;
    if (!saved) return defaults;
    const { font, fontSize, cursor, cursorBlink, profile, restoreSessions } = saved;
    const copySelection = saved.copySelection ?? saved.copyCmdSelection;
    return {
      font: typeof font === 'string' && Object.hasOwn(terminalFonts, font) ? font : defaults.font,
      fontSize: typeof fontSize === 'number' && Number.isInteger(fontSize)
        && fontSize >= fontSizes.min && fontSize <= fontSizes.max ? fontSize : defaults.fontSize,
      cursor: cursor && cursorStyles.includes(cursor) ? cursor : defaults.cursor,
      cursorBlink: typeof cursorBlink === 'boolean' ? cursorBlink : defaults.cursorBlink,
      profile: typeof profile === 'string' && Object.hasOwn(profiles, profile) ? profile : defaults.profile,
      restoreSessions: typeof restoreSessions === 'boolean' ? restoreSessions : defaults.restoreSessions,
      copySelection: typeof copySelection === 'boolean' ? copySelection : defaults.copySelection,
    };
  } catch {
    return defaults;
  }
}
